-- RLS policies and extensions Drizzle can't express in schema.ts.
-- Idempotent: safe to re-run on every migrate.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- The auth schema is provided by Supabase in production. Locally (and in CI),
-- stub it: auth.uid() reads the sub claim from request.jwt.claims, mirroring
-- Supabase's own implementation.
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid AS $$
  SELECT NULLIF(current_setting('request.jwt.claims', true)::json ->> 'sub', '')::uuid;
$$ LANGUAGE sql STABLE;

-- Mirror Supabase's grants so RLS is exercisable under the authenticated role.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;

-- Double-booking guard: no overlapping active bookings for the same cleaner.
-- Applied here because drizzle-kit cannot express raw EXCLUDE constraints.
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_no_overlap;
ALTER TABLE bookings ADD CONSTRAINT bookings_no_overlap
  EXCLUDE USING gist (
    cleaner_profile_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
  )
  WHERE (state IN ('pending', 'confirmed', 'completed', 'payout_paid', 'reviewed'));

-- Enable RLS on all tenant tables.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE cleaner_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_areas ENABLE ROW LEVEL SECURITY;
ALTER TABLE availability_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_events ENABLE ROW LEVEL SECURITY;

-- Helper: current user's role and id, resolved from the users table via auth.uid().
CREATE OR REPLACE FUNCTION current_user_role() RETURNS text AS $$
  SELECT role FROM users WHERE auth_id = auth.uid() LIMIT 1;
$$ LANGUAGE sql SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION current_user_id() RETURNS uuid AS $$
  SELECT id FROM users WHERE auth_id = auth.uid() LIMIT 1;
$$ LANGUAGE sql SECURITY DEFINER STABLE;

-- users: a user reads only their own row; admins read all.
DROP POLICY IF EXISTS users_select_own ON users;
CREATE POLICY users_select_own ON users FOR SELECT
  USING (auth_id = auth.uid() OR current_user_role() = 'admin');

-- cleaner_profiles: public read of active profiles; cleaner reads own; admin all.
DROP POLICY IF EXISTS cleaner_profiles_select ON cleaner_profiles;
CREATE POLICY cleaner_profiles_select ON cleaner_profiles FOR SELECT
  USING (
    status = 'active'
    OR user_id = current_user_id()
    OR current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS cleaner_profiles_write ON cleaner_profiles;
CREATE POLICY cleaner_profiles_write ON cleaner_profiles FOR UPDATE
  USING (user_id = current_user_id() OR current_user_role() = 'admin');

-- service_areas / availability_slots: public read for active cleaners; owner/admin write.
DROP POLICY IF EXISTS service_areas_select ON service_areas;
CREATE POLICY service_areas_select ON service_areas FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM cleaner_profiles cp
      WHERE cp.id = cleaner_profile_id
        AND (cp.status = 'active' OR cp.user_id = current_user_id() OR current_user_role() = 'admin')
    )
  );

DROP POLICY IF EXISTS availability_slots_select ON availability_slots;
CREATE POLICY availability_slots_select ON availability_slots FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM cleaner_profiles cp
      WHERE cp.id = cleaner_profile_id
        AND (cp.status = 'active' OR cp.user_id = current_user_id() OR current_user_role() = 'admin')
    )
  );

-- bookings: customer sees own; cleaner sees bookings against own profile; admin all.
DROP POLICY IF EXISTS bookings_select ON bookings;
CREATE POLICY bookings_select ON bookings FOR SELECT
  USING (
    customer_id = current_user_id()
    OR cleaner_profile_id IN (SELECT id FROM cleaner_profiles WHERE user_id = current_user_id())
    OR current_user_role() = 'admin'
  );

DROP POLICY IF EXISTS bookings_insert ON bookings;
CREATE POLICY bookings_insert ON bookings FOR INSERT
  WITH CHECK (customer_id = current_user_id());

DROP POLICY IF EXISTS bookings_update ON bookings;
CREATE POLICY bookings_update ON bookings FOR UPDATE
  USING (
    customer_id = current_user_id()
    OR cleaner_profile_id IN (SELECT id FROM cleaner_profiles WHERE user_id = current_user_id())
    OR current_user_role() = 'admin'
  );

-- payments: customer and cleaner of the booking see; admin all; writes via service role only.
DROP POLICY IF EXISTS payments_select ON payments;
CREATE POLICY payments_select ON payments FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM bookings b
      WHERE b.id = booking_id
        AND (
          b.customer_id = current_user_id()
          OR b.cleaner_profile_id IN (SELECT id FROM cleaner_profiles WHERE user_id = current_user_id())
          OR current_user_role() = 'admin'
        )
    )
  );

-- reviews: public read; author writes own.
DROP POLICY IF EXISTS reviews_select ON reviews;
CREATE POLICY reviews_select ON reviews FOR SELECT USING (true);

DROP POLICY IF EXISTS reviews_insert ON reviews;
CREATE POLICY reviews_insert ON reviews FOR INSERT
  WITH CHECK (customer_id = current_user_id());

-- webhook_events: service-role only (no policies = deny for anon/authenticated).
