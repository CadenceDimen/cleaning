import {
  pgTable,
  text,
  integer,
  timestamp,
  uuid,
  index,
  uniqueIndex,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * users — mirrors Supabase auth.users via auth_id. Role drives RLS.
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    authId: uuid("auth_id").notNull(),
    role: text("role").notNull(), // customer | cleaner | admin
    email: text("email").notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("users_auth_id_key").on(t.authId),
    check("users_role_check", sql`${t.role} in ('customer', 'cleaner', 'admin')`),
  ],
);

/**
 * cleaner_profiles — searchable only when status = 'active'.
 */
export const cleanerProfiles = pgTable(
  "cleaner_profiles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    bio: text("bio").notNull().default(""),
    hourlyRateCents: integer("hourly_rate_cents").notNull(),
    serviceTypes: text("service_types").array().notNull(),
    status: text("status").notNull().default("draft"), // draft | pending_review | active | suspended
    idCheckedAt: timestamp("id_checked_at", { withTimezone: true }),
    backgroundCheckAt: timestamp("background_check_at", { withTimezone: true }),
    backgroundCheckStatus: text("background_check_status").notNull().default("not_started"),
    completedJobs: integer("completed_jobs").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cleaner_profiles_user_id_key").on(t.userId),
    check(
      "cleaner_profiles_status_check",
      sql`${t.status} in ('draft', 'pending_review', 'active', 'suspended')`,
    ),
    check(
      "cleaner_profiles_bg_check_check",
      sql`${t.backgroundCheckStatus} in ('not_started', 'in_progress', 'passed', 'failed')`,
    ),
  ],
);

/**
 * service_areas — zip list per cleaner.
 */
export const serviceAreas = pgTable(
  "service_areas",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cleanerProfileId: uuid("cleaner_profile_id")
      .notNull()
      .references(() => cleanerProfiles.id),
    zip: text("zip").notNull(),
  },
  (t) => [uniqueIndex("service_areas_profile_zip_key").on(t.cleanerProfileId, t.zip)],
);

/**
 * availability_slots — published calendar the customer books against.
 */
export const availabilitySlots = pgTable(
  "availability_slots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cleanerProfileId: uuid("cleaner_profile_id")
      .notNull()
      .references(() => cleanerProfiles.id),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("open"), // open | booked | blocked
  },
  (t) => [
    index("availability_slots_profile_idx").on(t.cleanerProfileId, t.startsAt),
    check("availability_slots_status_check", sql`${t.status} in ('open', 'booked', 'blocked')`),
    check("availability_slots_time_check", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/**
 * bookings — the spine. Postgres exclusion constraint prevents double-booking
 * at the database level, not app logic.
 */
export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => users.id),
    cleanerProfileId: uuid("cleaner_profile_id")
      .notNull()
      .references(() => cleanerProfiles.id),
    slotId: uuid("slot_id").references(() => availabilitySlots.id),
    state: text("state").notNull().default("pending"),
    priceCents: integer("price_cents").notNull(),
    commissionBps: integer("commission_bps").notNull().default(1500),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    pendingAt: timestamp("pending_at", { withTimezone: true }).notNull().defaultNow(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
    payoutPaidAt: timestamp("payout_paid_at", { withTimezone: true }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "bookings_state_check",
      sql`${t.state} in ('pending', 'confirmed', 'completed', 'cancelled', 'refunded', 'payout_paid', 'reviewed')`,
    ),
    // NOTE: the double-booking exclusion constraint lives in src/db/rls.sql —
    // drizzle-kit cannot express raw EXCLUDE constraints, so the migration
    // runner applies it alongside the RLS policies.
  ],
);

/**
 * payments — webhook-driven state machine; stripe_event_id unique for idempotency.
 */
export const payments = pgTable(
  "payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id),
    stripePaymentIntentId: text("stripe_payment_intent_id").notNull(),
    state: text("state").notNull().default("payment_pending"),
    amountCents: integer("amount_cents").notNull(),
    applicationFeeCents: integer("application_fee_cents").notNull(),
    stripeEventId: text("stripe_event_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("payments_stripe_event_id_key").on(t.stripeEventId),
    uniqueIndex("payments_pi_key").on(t.stripePaymentIntentId),
    check(
      "payments_state_check",
      sql`${t.state} in ('payment_pending', 'payment_succeeded', 'payout_paid', 'refunded')`,
    ),
  ],
);

/**
 * reviews — one per booking; booking must be completed & paid.
 */
export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingId: uuid("booking_id")
      .notNull()
      .references(() => bookings.id),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => users.id),
    cleanerProfileId: uuid("cleaner_profile_id")
      .notNull()
      .references(() => cleanerProfiles.id),
    rating: integer("rating").notNull(),
    text: text("text").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reviews_booking_id_key").on(t.bookingId),
    check("reviews_rating_check", sql`${t.rating} between 1 and 5`),
  ],
);

/**
 * webhook_events — raw Stripe event log for idempotent replay handling.
 */
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    stripeEventId: text("stripe_event_id").notNull(),
    type: text("type").notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("webhook_events_stripe_event_id_key").on(t.stripeEventId)],
);
