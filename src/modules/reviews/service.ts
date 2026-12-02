import { eq } from "drizzle-orm";
import { db } from "@/db";
import { bookings, cleanerProfiles, reviews } from "@/db/schema";
import { isPgError } from "@/modules/booking/service";

export type ReviewError =
  | { code: "BOOKING_NOT_FOUND" }
  | { code: "NOT_COMPLETED" }
  | { code: "NOT_PAID" }
  | { code: "ALREADY_REVIEWED" }
  | { code: "NOT_AUTHOR" }
  | { code: "INVALID_RATING" };

/**
 * Submit a review. Only from the customer of a completed, paid booking;
 * one review per booking; rating 1–5.
 */
export async function submitReview(params: {
  bookingId: string;
  customerId: string;
  rating: number;
  text: string;
}): Promise<{ ok: true; reviewId: string } | { ok: false; error: ReviewError }> {
  if (!Number.isInteger(params.rating) || params.rating < 1 || params.rating > 5) {
    return { ok: false, error: { code: "INVALID_RATING" } };
  }

  const [row] = await db
    .select({
      booking: bookings,
      cleanerProfileId: cleanerProfiles.id,
    })
    .from(bookings)
    .innerJoin(cleanerProfiles, eq(bookings.cleanerProfileId, cleanerProfiles.id))
    .where(eq(bookings.id, params.bookingId))
    .limit(1);

  if (!row) return { ok: false, error: { code: "BOOKING_NOT_FOUND" } };
  if (row.booking.customerId !== params.customerId) {
    return { ok: false, error: { code: "NOT_AUTHOR" } };
  }
  // Booking must be completed AND paid (payout_paid or later) before review.
  if (row.booking.state !== "completed" && row.booking.state !== "payout_paid" && row.booking.state !== "reviewed") {
    return { ok: false, error: { code: "NOT_COMPLETED" } };
  }

  try {
    const [review] = await db
      .insert(reviews)
      .values({
        bookingId: params.bookingId,
        customerId: params.customerId,
        cleanerProfileId: row.cleanerProfileId,
        rating: params.rating,
        text: params.text,
      })
      .returning({ id: reviews.id });
    return { ok: true, reviewId: review.id };
  } catch (err) {
    if (isPgError(err, "23505")) {
      return { ok: false, error: { code: "ALREADY_REVIEWED" } };
    }
    throw err;
  }
}
