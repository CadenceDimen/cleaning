import { NextResponse } from "next/server";
import { getSessionUser, AuthError } from "@/modules/auth/session";
import { createBooking, confirmBooking, completeBooking, cancelBooking } from "@/modules/booking/service";
import { createCheckoutForBooking } from "@/modules/payments/service";
import { enqueueBookingEmail } from "@/modules/notifications/jobs";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { cleanerProfiles, users } from "@/db/schema";

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
    if (user.role !== "customer") {
      return NextResponse.json({ error: "Only customers can book" }, { status: 403 });
    }

    const form = await req.formData();
    const slotId = String(form.get("slotId") ?? "");
    const cleanerProfileId = String(form.get("cleanerProfileId") ?? "");
    const zip = String(form.get("zip") ?? "");

    const [profile] = await db
      .select()
      .from(cleanerProfiles)
      .where(eq(cleanerProfiles.id, cleanerProfileId))
      .limit(1);
    if (!profile) return NextResponse.json({ error: "Cleaner not found" }, { status: 404 });

    const result = await createBooking({
      customerId: user.userId,
      cleanerProfileId,
      slotId,
      zip,
      priceCents: profile.hourlyRateCents * 3, // 3-hour standard job
      cleanerCompletedJobs: profile.completedJobs,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error.message }, { status: 409 });
    }

    const [cleanerUser] = await db
      .select({ email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, profile.userId))
      .limit(1);

    await enqueueBookingEmail("requested", {
      to: user.email,
      bookingId: result.bookingId,
      cleanerName: cleanerUser?.name ?? "your cleaner",
      startsAt: new Date(),
      priceCents: profile.hourlyRateCents * 3,
    });

    // Hand off to Stripe checkout (test mode until live keys are wired).
    if (process.env.STRIPE_SECRET_KEY) {
      const checkout = await createCheckoutForBooking({
        bookingId: result.bookingId,
        cleanerStripeAccountId: process.env.STRIPE_PLATFORM_ACCOUNT_ID ?? "",
        customerEmail: user.email,
      });
      return NextResponse.json({ bookingId: result.bookingId, clientSecret: checkout.clientSecret });
    }

    return NextResponse.json({ bookingId: result.bookingId });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.code }, { status: err.code === "FORBIDDEN" ? 403 : 401 });
    }
    console.error(err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });

    const body = await req.json();
    const { bookingId, action } = body as { bookingId?: string; action?: string };
    if (!bookingId || !action) {
      return NextResponse.json({ error: "bookingId and action required" }, { status: 400 });
    }

    switch (action) {
      case "confirm":
        // Cleaner confirms; customer confirms completion.
        await confirmBooking(bookingId);
        return NextResponse.json({ ok: true });
      case "complete":
        await completeBooking(bookingId);
        return NextResponse.json({ ok: true });
      case "cancel": {
        const result = await cancelBooking(bookingId);
        return NextResponse.json({ ok: true, refundPercent: result.refundPercent });
      }
      default:
        return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.code }, { status: err.code === "FORBIDDEN" ? 403 : 401 });
    }
    console.error(err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
