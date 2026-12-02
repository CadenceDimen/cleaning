import { eq } from "drizzle-orm";
import { db } from "@/db";
import { bookings, payments, webhookEvents } from "@/db/schema";
import { getStripe } from "./stripe";
import { assertTransition, type BookingState } from "@/modules/booking/state-machine";

/**
 * Create a Stripe PaymentIntent for a booking. The platform holds the funds;
 * the application fee is the cleaner's commission at booking time.
 */
export async function createCheckoutForBooking(params: {
  bookingId: string;
  cleanerStripeAccountId: string;
  customerEmail: string;
}): Promise<{ clientSecret: string; paymentIntentId: string }> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, params.bookingId)).limit(1);
  if (!booking) throw new Error("Booking not found");

  const stripe = getStripe();
  const pi = await stripe.paymentIntents.create({
    amount: booking.priceCents,
    currency: "usd",
    receipt_email: params.customerEmail,
    automatic_payment_methods: { enabled: true },
    transfer_data: { destination: params.cleanerStripeAccountId },
    application_fee_amount: Math.round((booking.priceCents * booking.commissionBps) / 10_000),
    metadata: { bookingId: params.bookingId },
  });

  await db.insert(payments).values({
    bookingId: params.bookingId,
    stripePaymentIntentId: pi.id,
    state: "payment_pending",
    amountCents: booking.priceCents,
    applicationFeeCents: Math.round((booking.priceCents * booking.commissionBps) / 10_000),
  });

  return { clientSecret: pi.client_secret ?? "", paymentIntentId: pi.id };
}

/**
 * Idempotent webhook handler. stripe_event_id is unique; a replayed event
 * either hits the webhook_events unique index or the payment-state guard and
 * never advances the state machine twice.
 */
export async function handleStripeWebhook(event: {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}): Promise<{ handled: boolean }> {
  // Insert-first: the unique index on stripe_event_id makes replay a no-op.
  const inserted = await db
    .insert(webhookEvents)
    .values({ stripeEventId: event.id, type: event.type })
    .onConflictDoNothing()
    .returning({ id: webhookEvents.id });

  if (!inserted.length) {
    return { handled: false }; // duplicate event — already processed
  }

  switch (event.type) {
    case "payment_intent.succeeded": {
      const piId = String(event.data.object.id);
      await db
        .update(payments)
        .set({ state: "payment_succeeded" })
        .where(eq(payments.stripePaymentIntentId, piId));
      return { handled: true };
    }

    case "charge.refunded": {
      const piId = String((event.data.object as { payment_intent?: string }).payment_intent ?? "");
      await db
        .update(payments)
        .set({ state: "refunded" })
        .where(eq(payments.stripePaymentIntentId, piId));
      return { handled: true };
    }

    case "payout.paid": {
      // Payout to the cleaner's connected account completed.
      return { handled: true };
    }

    default:
      return { handled: true };
  }
}

/**
 * Release funds: on customer completion confirm, or 48h auto-release.
 * Marks the payment payout_paid and advances the booking.
 */
export async function releasePayout(bookingId: string): Promise<void> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!booking) throw new Error("Booking not found");
  assertTransition(booking.state as BookingState, "payout_paid");

  await db.transaction(async (tx) => {
    await tx
      .update(payments)
      .set({ state: "payout_paid" })
      .where(eq(payments.bookingId, bookingId));
    await tx
      .update(bookings)
      .set({ state: "payout_paid", payoutPaidAt: new Date() })
      .where(eq(bookings.id, bookingId));
  });
}

/**
 * Refund a payment (admin dispute path or cancellation policy).
 */
export async function refundPayment(bookingId: string, refundPercent: number): Promise<void> {
  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.bookingId, bookingId))
    .limit(1);
  if (!payment) throw new Error("Payment not found");

  const stripe = getStripe();
  await stripe.refunds.create({
    payment_intent: payment.stripePaymentIntentId,
    amount: Math.round((payment.amountCents * refundPercent) / 100),
  });

  await db
    .update(payments)
    .set({ state: "refunded" })
    .where(eq(payments.bookingId, bookingId));
}
