import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  availabilitySlots,
  bookings,
  cleanerProfiles,
  serviceAreas,
} from "@/db/schema";
import {
  assertTransition,
  refundPercentFor,
  type BookingState,
} from "./state-machine";
import { commissionBpsFor } from "@/modules/payments/commission";

export type BookingError = { code: "SLOT_TAKEN" | "NOT_FOUND" | "INVALID_TRANSITION" | "NOT_IN_SERVICE_AREA"; message: string };

/**
 * Create a booking. Double-booking is impossible at the database level via the
 * exclusion constraint on (cleaner_profile_id, tstzrange(starts_at, ends_at));
 * this function surfaces that as a typed error rather than a raw DB error.
 */
export async function createBooking(params: {
  customerId: string;
  cleanerProfileId: string;
  slotId: string;
  zip: string;
  priceCents: number;
  cleanerCompletedJobs: number;
}): Promise<{ ok: true; bookingId: string } | { ok: false; error: BookingError }> {
  const [slot] = await db
    .select()
    .from(availabilitySlots)
    .where(eq(availabilitySlots.id, params.slotId))
    .limit(1);

  if (!slot || slot.status !== "open") {
    return { ok: false, error: { code: "SLOT_TAKEN", message: "Slot is no longer available" } };
  }

  const area = await db
    .select({ id: serviceAreas.id })
    .from(serviceAreas)
    .where(
      and(
        eq(serviceAreas.cleanerProfileId, params.cleanerProfileId),
        eq(serviceAreas.zip, params.zip),
      ),
    )
    .limit(1);

  if (!area.length) {
    return {
      ok: false,
      error: { code: "NOT_IN_SERVICE_AREA", message: "Cleaner does not serve this area" },
    };
  }

  try {
    return await db.transaction(async (tx) => {
      const [booking] = await tx
        .insert(bookings)
        .values({
          customerId: params.customerId,
          cleanerProfileId: params.cleanerProfileId,
          slotId: params.slotId,
          state: "pending",
          priceCents: params.priceCents,
          commissionBps: commissionBpsFor(params.cleanerCompletedJobs),
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
        })
        .returning({ id: bookings.id });

      await tx
        .update(availabilitySlots)
        .set({ status: "booked" })
        .where(eq(availabilitySlots.id, params.slotId));

      return { ok: true as const, bookingId: booking.id };
    });
  } catch (err) {
    if (isPgError(err, "23P01")) {
      return { ok: false, error: { code: "SLOT_TAKEN", message: "Slot was just booked" } };
    }
    throw err;
  }
}

/** Postgres 23P01 = exclusion_violation — the double-booking guard fired. */
export function isPgError(err: unknown, code: string): boolean {
  let cur: unknown = err;
  while (typeof cur === "object" && cur !== null) {
    if ((cur as { code?: string }).code === code) return true;
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

export async function confirmBooking(bookingId: string): Promise<void> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!booking) throw new Error("Booking not found");
  assertTransition(booking.state as BookingState, "confirmed");
  await db
    .update(bookings)
    .set({ state: "confirmed", confirmedAt: new Date() })
    .where(eq(bookings.id, bookingId));
}

export async function completeBooking(bookingId: string): Promise<void> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!booking) throw new Error("Booking not found");
  assertTransition(booking.state as BookingState, "completed");
  await db
    .update(bookings)
    .set({ state: "completed", completedAt: new Date() })
    .where(eq(bookings.id, bookingId));
}

/**
 * Cancel with refund policy: >24h before start = full refund, inside 24h = partial.
 */
export async function cancelBooking(
  bookingId: string,
  cancelAt: Date = new Date(),
): Promise<{ refundPercent: number }> {
  const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
  if (!booking) throw new Error("Booking not found");
  assertTransition(booking.state as BookingState, "cancelled");

  const refundPercent = refundPercentFor(booking.startsAt, cancelAt);
  await db
    .update(bookings)
    .set({ state: "cancelled", cancelledAt: cancelAt })
    .where(eq(bookings.id, bookingId));

  if (booking.slotId) {
    await db
      .update(availabilitySlots)
      .set({ status: "open" })
      .where(eq(availabilitySlots.id, booking.slotId));
  }

  return { refundPercent };
}

/**
 * Auto-cancel stale pending bookings (cleaner never confirmed within 12h).
 * Returns the ids cancelled so the caller can notify + refund.
 */
export async function autoCancelStalePending(now: Date = new Date()): Promise<string[]> {
  const stale = await db
    .select({ id: bookings.id, startsAt: bookings.startsAt })
    .from(bookings)
    .where(
      and(
        eq(bookings.state, "pending"),
        sql`${bookings.pendingAt} < ${new Date(now.getTime() - 12 * 60 * 60 * 1000)}`,
      ),
    );

  const ids: string[] = [];
  for (const b of stale) {
    try {
      assertTransition("pending", "cancelled");
      await db
        .update(bookings)
        .set({ state: "cancelled", cancelledAt: now })
        .where(eq(bookings.id, b.id));
      ids.push(b.id);
    } catch {
      // state changed concurrently — skip, next run picks it up if still eligible
    }
  }
  return ids;
}

/**
 * Auto-release: payout fires 48h after completion even if the customer is silent.
 */
export async function autoReleaseCompleted(now: Date = new Date()): Promise<string[]> {
  const cutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000);
  const eligible = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(
        eq(bookings.state, "completed"),
        sql`${bookings.completedAt} < ${cutoff}`,
      ),
    );

  const ids: string[] = [];
  for (const b of eligible) {
    try {
      assertTransition("completed", "payout_paid");
      await db
        .update(bookings)
        .set({ state: "payout_paid", payoutPaidAt: now })
        .where(eq(bookings.id, b.id));
      ids.push(b.id);
    } catch {
      // concurrent state change — skip
    }
  }
  return ids;
}

/** Search: active cleaners serving a zip, with open slots on a date, ranked by rating then jobs. */
export async function searchCleaners(params: {
  zip?: string;
  serviceType?: string;
  date?: string; // YYYY-MM-DD
}): Promise<
  Array<{
    id: string;
    bio: string;
    hourlyRateCents: number;
    serviceTypes: string[];
    completedJobs: number;
    avgRating: number | null;
    reviewCount: number;
  }>
> {
  const conditions = [eq(cleanerProfiles.status, "active")];

  if (params.zip) {
    conditions.push(
      sql`EXISTS (SELECT 1 FROM service_areas sa WHERE sa.cleaner_profile_id = ${cleanerProfiles.id} AND sa.zip = ${params.zip})`,
    );
  }
  if (params.serviceType) {
    conditions.push(sql`${cleanerProfiles.serviceTypes} @> ARRAY[${params.serviceType}]::text[]`);
  }
  if (params.date) {
    conditions.push(
      sql`EXISTS (
        SELECT 1 FROM availability_slots s
        WHERE s.cleaner_profile_id = ${cleanerProfiles.id}
          AND s.status = 'open'
          AND s.starts_at::date = ${params.date}::date
      )`,
    );
  }

  const rows = await db
    .select({
      id: cleanerProfiles.id,
      bio: cleanerProfiles.bio,
      hourlyRateCents: cleanerProfiles.hourlyRateCents,
      serviceTypes: cleanerProfiles.serviceTypes,
      completedJobs: cleanerProfiles.completedJobs,
      avgRating: sql<number | null>`(
        SELECT ROUND(AVG(r.rating)::numeric, 2) FROM reviews r WHERE r.cleaner_profile_id = ${cleanerProfiles.id}
      )`,
      reviewCount: sql<number>`(
        SELECT COUNT(*)::int FROM reviews r WHERE r.cleaner_profile_id = ${cleanerProfiles.id}
      )`,
    })
    .from(cleanerProfiles)
    .where(and(...conditions))
    .orderBy(
      sql`(
        SELECT COALESCE(AVG(r.rating), 0) FROM reviews r WHERE r.cleaner_profile_id = ${cleanerProfiles.id}
      ) DESC, ${cleanerProfiles.completedJobs} DESC`,
    );

  return rows;
}
