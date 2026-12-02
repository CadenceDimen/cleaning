/**
 * Webhook idempotency: a replayed Stripe event must never advance the payment
 * state machine twice. Runs against real Postgres.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { handleStripeWebhook } from "@/modules/payments/service";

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

describe("stripe webhook idempotency", () => {
  it("processes an event once; a duplicate is a no-op", async () => {
    const [customer] = await db
      .insert(schema.users)
      .values({ authId: crypto.randomUUID(), role: "customer", email: `wh-${Date.now()}@test.com`, name: "WH" })
      .returning();
    const [booking] = await db
      .insert(schema.bookings)
      .values({
        customerId: customer.id,
        cleanerProfileId: (await seedProfile()).id,
        priceCents: 10_000,
        startsAt: new Date(Date.now() + 86_400_000),
        endsAt: new Date(Date.now() + 86_400_000 + 10_800_000),
      })
      .returning();

    const [payment] = await db
      .insert(schema.payments)
      .values({
        bookingId: booking.id,
        stripePaymentIntentId: `pi_test_${Date.now()}`,
        amountCents: 10_000,
        applicationFeeCents: 1_500,
      })
      .returning();

    const event = {
      id: `evt_test_${Date.now()}`,
      type: "payment_intent.succeeded",
      data: { object: { id: payment.stripePaymentIntentId } },
    };

    const first = await handleStripeWebhook(event);
    expect(first.handled).toBe(true);

    const second = await handleStripeWebhook(event);
    expect(second.handled).toBe(false); // duplicate — no-op

    // State advanced exactly once.
    const [after] = await db
      .select()
      .from(schema.payments)
      .where(eq(schema.payments.id, payment.id))
      .limit(1);
    expect(after.state).toBe("payment_succeeded");
  });
});

async function seedProfile() {
  const [user] = await db
    .insert(schema.users)
    .values({ authId: crypto.randomUUID(), role: "cleaner", email: `whc-${Date.now()}@test.com`, name: "Cleaner" })
    .returning();
  const [profile] = await db
    .insert(schema.cleanerProfiles)
    .values({ userId: user.id, hourlyRateCents: 5000, serviceTypes: ["residential"], status: "active" })
    .returning();
  return profile;
}
