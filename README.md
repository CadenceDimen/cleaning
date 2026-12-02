# Cleaning Marketplace

A Preply-style marketplace connecting Manhattan customers with independent cleaners:
profiles, slot booking, platform payments (Stripe Connect), and verified reviews.

## Stack

- **Next.js + TypeScript** — app router, server components
- **Supabase** (Postgres + Auth) — treated as plain Postgres via Drizzle migrations
- **Stripe Connect** — platform-held payments, application fees, payouts
- **Inngest** — auto-confirm (12h) and auto-release (48h) timers, email queue
- **Resend** — transactional email
- **Sentry** — error tracking
- **Vercel** — hosting

## Setup

```bash
cp .env.example .env   # fill in real values
npm install
npm run db:generate    # regenerate migrations after schema changes
npm run db:migrate     # apply migrations + RLS policies
npm run dev
```

## Tests

```bash
npm test               # unit + integration (integration needs DATABASE_URL)
npm run test:e2e       # Playwright (starts dev server automatically)
```

The two engineering invariants are proven in `tests/integration/db.test.ts`:
the exclusion constraint rejects double-booking at the database level, and RLS
blocks customers reading other users' bookings.

## Modules

- `src/modules/booking` — state machine, booking service, search
- `src/modules/payments` — Stripe client, checkout, idempotent webhooks, commission
- `src/modules/notifications` — Resend emails + Inngest jobs
- `src/modules/auth` — Supabase session + role gates
- `src/modules/reviews` — review validation

## Notes

- Stripe, Supabase, Resend, Inngest, and Sentry run on test-mode placeholders
  until their secrets are configured in the workspace.
- The Playwright E2E happy path skips the payment leg when Stripe keys are absent.
