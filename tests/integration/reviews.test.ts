/**
 * Review validation: only completed+paid bookings, one per booking, rating 1–5.
 * Runs against real Postgres.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "@/db/schema";
import { submitReview } from "@/modules/reviews/service";

const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";

let pool: Pool;
let db: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  pool = new Pool({ connectionString: DATABASE_URL });
  db = drizzle(pool, { schema });
  await migrate(db, { migrationsFolder: "./drizzle" });
  const rlsSql = readFileSync(join(__dirname, "../../src/db/rls.sql"), "utf-8");
  await pool.query(rlsSql);
});

afterAll(async () => {
  await pool.end();
});

async function seedBooking(state: string) {
  const [customer] = await db
    .insert(schema.users)
    .values({ authId: crypto.randomUUID(), role: "customer", email: `rev-${Date.now()}-${Math.random()}@test.com`, name: "Rev" })
    .returning();
  const [cleanerUser] = await db
    .insert(schema.users)
    .values({ authId: crypto.randomUUID(), role: "cleaner", email: `revc-${Date.now()}-${Math.random()}@test.com`, name: "Cleaner" })
    .returning();
  const [profile] = await db
    .insert(schema.cleanerProfiles)
    .values({ userId: cleanerUser.id, hourlyRateCents: 5000, serviceTypes: ["residential"], status: "active" })
    .returning();
  const [booking] = await db
    .insert(schema.bookings)
    .values({
      customerId: customer.id,
      cleanerProfileId: profile.id,
      priceCents: 10_000,
      state,
      startsAt: new Date(Date.now() + 86_400_000),
      endsAt: new Date(Date.now() + 86_400_000 + 10_800_000),
    })
    .returning();
  return { customer, booking };
}

describe("review validation", () => {
  it("rejects a review on a pending booking", async () => {
    const { customer, booking } = await seedBooking("pending");
    const result = await submitReview({
      bookingId: booking.id,
      customerId: customer.id,
      rating: 5,
      text: "Great",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NOT_COMPLETED");
  });

  it("rejects a review on a cancelled booking", async () => {
    const { customer, booking } = await seedBooking("cancelled");
    const result = await submitReview({
      bookingId: booking.id,
      customerId: customer.id,
      rating: 5,
      text: "Great",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NOT_COMPLETED");
  });

  it("accepts a review on a completed booking and blocks a second one", async () => {
    const { customer, booking } = await seedBooking("completed");
    const first = await submitReview({
      bookingId: booking.id,
      customerId: customer.id,
      rating: 5,
      text: "Great",
    });
    expect(first.ok).toBe(true);

    const second = await submitReview({
      bookingId: booking.id,
      customerId: customer.id,
      rating: 4,
      text: "Still great",
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe("ALREADY_REVIEWED");
  });

  it("rejects out-of-range ratings", async () => {
    const { customer, booking } = await seedBooking("completed");
    const result = await submitReview({
      bookingId: booking.id,
      customerId: customer.id,
      rating: 6,
      text: "Too good",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_RATING");
  });

  it("rejects a review from someone other than the booking's customer", async () => {
    const { booking } = await seedBooking("completed");
    const result = await submitReview({
      bookingId: booking.id,
      customerId: crypto.randomUUID(), // not the booking's customer
      rating: 5,
      text: "Sneaky",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NOT_AUTHOR");
  });
});
