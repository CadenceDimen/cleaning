import { eq } from "drizzle-orm";
import { db } from "@/db";
import { bookings, cleanerProfiles, users } from "@/db/schema";
import {
  sendBookingRequestedEmail,
  sendBookingConfirmedEmail,
  sendCompletionReminderEmail,
  sendPayoutNoticeEmail,
} from "./email";
import { releasePayout } from "@/modules/payments/service";
import { cancelBooking } from "@/modules/booking/service";
import { Inngest } from "inngest";

export const inngest = new Inngest({
  id: "cleaning-marketplace",
  eventKey: process.env.INNGEST_EVENT_KEY,
});

/** Enqueue an email job — tests assert on this, not on Resend directly. */
export async function enqueueBookingEmail(
  kind: "requested" | "confirmed" | "completion_reminder" | "payout",
  payload: {
    to: string;
    bookingId: string;
    cleanerName: string;
    startsAt: Date;
    priceCents: number;
  },
): Promise<void> {
  // No Inngest event key (local dev, keys pending): log and skip so the
  // booking flow never fails on notification delivery.
  if (!process.env.INNGEST_EVENT_KEY) {
    console.warn(`[notifications] INNGEST_EVENT_KEY missing — skipped booking.email.${kind} for ${payload.bookingId}`);
    return;
  }

  await inngest.send({
    name: `booking.email.${kind}`,
    data: { ...payload, startsAt: payload.startsAt.toISOString() },
  });
}

async function bookingDetails(bookingId: string) {
  const [row] = await db
    .select({
      booking: bookings,
      cleanerName: users.name,
      customerEmail: users.email,
    })
    .from(bookings)
    .innerJoin(cleanerProfiles, eq(bookings.cleanerProfileId, cleanerProfiles.id))
    .innerJoin(users, eq(cleanerProfiles.userId, users.id))
    .where(eq(bookings.id, bookingId))
    .limit(1);
  return row;
}

/** Cleaner never confirmed within 12h → auto-cancel + full refund + notify. */
export const autoConfirmTimer = inngest.createFunction(
  { id: "booking/auto-cancel-stale" },
  { event: "booking.created" },
  async ({ event, step }) => {
    const bookingId = (event.data as { bookingId: string }).bookingId;
    await step.sleep("wait-for-confirm", 12 * 60 * 60 * 1000);

    const row = await bookingDetails(bookingId);
    if (!row || row.booking.state !== "pending") return { cancelled: false };

    await cancelBooking(bookingId);
    await enqueueBookingEmail("requested", {
      to: row.customerEmail,
      bookingId,
      cleanerName: row.cleanerName,
      startsAt: row.booking.startsAt,
      priceCents: row.booking.priceCents,
    });
    return { cancelled: true };
  },
);

/** Customer silent 48h after completion → auto-release payout. */
export const autoReleaseTimer = inngest.createFunction(
  { id: "booking/auto-release-payout" },
  { event: "booking.completed" },
  async ({ event, step }) => {
    const bookingId = (event.data as { bookingId: string }).bookingId;
    await step.sleep("wait-for-release", 48 * 60 * 60 * 1000);

    const row = await bookingDetails(bookingId);
    if (!row || row.booking.state !== "completed") return { released: false };

    await releasePayout(bookingId);
    await enqueueBookingEmail("payout", {
      to: row.customerEmail,
      bookingId,
      cleanerName: row.cleanerName,
      startsAt: row.booking.startsAt,
      priceCents: row.booking.priceCents,
    });
    return { released: true };
  },
);

/** Email sender functions — one per email kind, driven by Inngest events. */
export const emailJobs = [
  inngest.createFunction(
    { id: "email/booking-requested" },
    { event: "booking.email.requested" },
    async ({ event }) => {
      const d = event.data as { to: string; bookingId: string; cleanerName: string; startsAt: string; priceCents: number };
      await sendBookingRequestedEmail({ ...d, startsAt: new Date(d.startsAt) });
    },
  ),
  inngest.createFunction(
    { id: "email/booking-confirmed" },
    { event: "booking.email.confirmed" },
    async ({ event }) => {
      const d = event.data as { to: string; bookingId: string; cleanerName: string; startsAt: string; priceCents: number };
      await sendBookingConfirmedEmail({ ...d, startsAt: new Date(d.startsAt) });
    },
  ),
  inngest.createFunction(
    { id: "email/completion-reminder" },
    { event: "booking.email.completion_reminder" },
    async ({ event }) => {
      const d = event.data as { to: string; bookingId: string; cleanerName: string; startsAt: string; priceCents: number };
      await sendCompletionReminderEmail({ ...d, startsAt: new Date(d.startsAt) });
    },
  ),
  inngest.createFunction(
    { id: "email/payout-notice" },
    { event: "booking.email.payout" },
    async ({ event }) => {
      const d = event.data as { to: string; bookingId: string; cleanerName: string; startsAt: string; priceCents: number };
      await sendPayoutNoticeEmail({ ...d, startsAt: new Date(d.startsAt) });
    },
  ),
];
