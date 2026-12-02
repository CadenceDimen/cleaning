/**
 * Integration tests against a real Postgres (CI spins one up; locally set
 * DATABASE_URL). These prove the two engineering invariants: the exclusion
 * constraint rejects double-booking, and RLS separates roles.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "@/db/schema";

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

async function seedCleanerWithSlot() {
  const [user] = await db
    .insert(schema.users)
    .values({ authId: crypto.randomUUID(), role: "cleaner", email: `c-${Date.now()}@test.com`, name: "Test Cleaner" })
    .returning();
  const [profile] = await db
    .insert(schema.cleanerProfiles)
    .values({ userId: user.id, hourlyRateCents: 5000, serviceTypes: ["residential"], status: "active" })
    .returning();
  const start = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);
  const [slot] = await db
    .insert(schema.availabilitySlots)
    .values({ cleanerProfileId: profile.id, startsAt: start, endsAt: end })
    .returning();
  return { user, profile, slot };
}

describe("double-booking exclusion constraint", () => {
  it("rejects an overlapping booking for the same cleaner", async () => {
    const { profile, slot } = await seedCleanerWithSlot();
    const [customer] = await db
      .insert(schema.users)
      .values({ authId: crypto.randomUUID(), role: "customer", email: `cust-${Date.now()}@test.com`, name: "C" })
      .returning();

    // First booking succeeds.
    await db.insert(schema.bookings).values({
      customerId: customer.id,
      cleanerProfileId: profile.id,
      slotId: slot.id,
      priceCents: 15_000,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
    });

    // Second overlapping booking must fail at the DB level.
    await expect(
      db.insert(schema.bookings).values({
        customerId: customer.id,
        cleanerProfileId: profile.id,
        priceCents: 15_000,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
      }),
    ).rejects.toThrow();
  });

  it("allows a non-overlapping booking for the same cleaner", async () => {
    const { profile, slot } = await seedCleanerWithSlot();
    const [customer] = await db
      .insert(schema.users)
      .values({ authId: crypto.randomUUID(), role: "customer", email: `cust2-${Date.now()}@test.com`, name: "C2" })
      .returning();

    const laterStart = new Date(slot.endsAt.getTime() + 60 * 60 * 1000);
    const laterEnd = new Date(laterStart.getTime() + 3 * 60 * 60 * 1000);

    await expect(
      db.insert(schema.bookings).values({
        customerId: customer.id,
        cleanerProfileId: profile.id,
        priceCents: 15_000,
        startsAt: laterStart,
        endsAt: laterEnd,
      }),
    ).resolves.toBeTruthy();
  });
});

describe("row level security", () => {
  it("blocks a customer from reading another user's bookings via RLS", async () => {
    // Set up two customers and a booking owned by one of them.
    const [customerA] = await db
      .insert(schema.users)
      .values({ authId: crypto.randomUUID(), role: "customer", email: `a-${Date.now()}@test.com`, name: "A" })
      .returning();
    const [customerB] = await db
      .insert(schema.users)
      .values({ authId: crypto.randomUUID(), role: "customer", email: `b-${Date.now()}@test.com`, name: "B" })
      .returning();
    const { profile, slot } = await seedCleanerWithSlot();

    const [booking] = await db
      .insert(schema.bookings)
      .values({
        customerId: customerA.id,
        cleanerProfileId: profile.id,
        slotId: slot.id,
        priceCents: 10_000,
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
      })
      .returning();

    // Impersonate customer B: RLS must hide A's booking. Session-level role
    // and claims — pool.query runs each statement in its own transaction.
    await pool.query(`SET ROLE authenticated`);
    await pool.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
      JSON.stringify({ sub: customerB.authId }),
    ]);

    const visible = await pool.query("SELECT id FROM bookings WHERE id = $1", [booking.id]);
    expect(visible.rowCount).toBe(0);

    // Reset to superuser role for subsequent tests.
    await pool.query(`RESET ROLE`);
  });
});
