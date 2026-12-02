/**
 * Seed script: an admin, two active Manhattan cleaners with slots, and a
 * customer. Idempotent — skips rows that already exist.
 *
 * Usage: DATABASE_URL=... npx tsx src/db/seed.ts
 */
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { eq } from "drizzle-orm";
import * as schema from "./schema";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";

config();

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const db = drizzle(pool, { schema });

async function upsertUser(email: string, name: string, role: string) {
  const [existing] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (existing) return existing;
  const [user] = await db
    .insert(schema.users)
    .values({ authId: crypto.randomUUID(), role, email, name })
    .returning();
  return user;
}

async function main() {
  await migrate(db, { migrationsFolder: "./drizzle" });
  const rlsSql = readFileSync(join(__dirname, "rls.sql"), "utf-8");
  await pool.query(rlsSql);

  await upsertUser("admin@cadenceslair.com", "Cadence (Admin)", "admin");
  const customer = await upsertUser("customer@example.com", "Sample Customer", "customer");

  const cleaners = [
    { email: "maria@example.com", name: "Maria G.", rate: 4500, types: ["residential", "deep"], zips: ["10025", "10027", "10040"] },
    { email: "james@example.com", name: "James W.", rate: 6000, types: ["residential", "move-out"], zips: ["10025", "10011"] },
  ];

  for (const c of cleaners) {
    const user = await upsertUser(c.email, c.name, "cleaner");
    let [profile] = await db
      .select()
      .from(schema.cleanerProfiles)
      .where(eq(schema.cleanerProfiles.userId, user.id))
      .limit(1);

    if (!profile) {
      [profile] = await db
        .insert(schema.cleanerProfiles)
        .values({
          userId: user.id,
          bio: `${c.name} — ${c.types.join(" & ")} cleaning, ${c.zips.length} Manhattan zips. Five years experience.`,
          hourlyRateCents: c.rate,
          serviceTypes: c.types,
          status: "active",
          idCheckedAt: new Date(),
          backgroundCheckAt: new Date(),
          backgroundCheckStatus: "passed",
        })
        .returning();
    }

    for (const zip of c.zips) {
      await db.insert(schema.serviceAreas).values({ cleanerProfileId: profile.id, zip }).onConflictDoNothing();
    }

    // Open slots: next 5 days at 9am and 1pm ET, 3 hours each.
    const existingSlots = await db
      .select({ id: schema.availabilitySlots.id })
      .from(schema.availabilitySlots)
      .where(eq(schema.availabilitySlots.cleanerProfileId, profile.id))
      .limit(1);

    if (!existingSlots.length) {
      const slotValues = [];
      for (let day = 1; day <= 5; day++) {
        for (const hour of [13, 17]) {
          // 9am / 1pm ET ≈ 13:00 / 17:00 UTC
          const start = new Date();
          start.setUTCDate(start.getUTCDate() + day);
          start.setUTCHours(hour, 0, 0, 0);
          const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);
          slotValues.push({ cleanerProfileId: profile.id, startsAt: start, endsAt: end });
        }
      }
      await db.insert(schema.availabilitySlots).values(slotValues);
    }
  }

  console.log("Seeded: admin@cadenceslair.com, customer@example.com, maria@example.com, james@example.com");
  console.log("Note: these users have no Supabase auth rows — sign up through the app to link them, or use the app's login to create fresh accounts.");
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
