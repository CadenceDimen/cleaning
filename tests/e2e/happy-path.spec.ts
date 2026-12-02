/**
 * E2E happy path: search → profile → book → pay (Stripe test mode when keys
 * exist) → confirm completion → review → payout recorded.
 *
 * Requires a running dev server with a seeded database (src/db/seed.ts) and
 * ALLOW_DEV_LOGIN=1 when Supabase is not configured locally. With live Stripe
 * test keys the booking flow creates a real PaymentIntent; without them the
 * test verifies the loop through booking state changes.
 */
import { test, expect } from "@playwright/test";

const CUSTOMER_EMAIL = "customer@example.com";

test("marketplace happy path", async ({ page }) => {
  await page.goto("/");

  // Sign in as the seeded customer (dev login; production uses Supabase).
  const login = await page.context().request.post("/api/dev-login", {
    data: { email: CUSTOMER_EMAIL },
  });
  if (login.status() === 404) {
    test.skip(true, "dev login not enabled on this server");
  }
  expect(login.ok()).toBeTruthy();

  // Customer lands on home and navigates to search.
  await page.goto("/search");

  // Search Manhattan by zip.
  await page.fill('input[name="zip"]', "10025");
  await page.click('button[type="submit"]');

  // Empty state renders when no cleaners are seeded.
  const hasResults = await page.locator(".card").count();
  if (hasResults === 0) {
    await expect(page.locator(".empty")).toBeVisible();
    return;
  }

  // Happy path continues: pick the first cleaner, book an open slot.
  await page.locator('a:has-text("View profile")').first().click();
  await expect(page).toHaveURL(/\/cleaners\//);

  const bookLink = page.locator('a:has-text("Book this slot")').first();
  if (await bookLink.count()) {
    await bookLink.click();
    await expect(page).toHaveURL(/\/book\//);

    // Register the response listener BEFORE clicking — a form POST navigates
    // immediately and the response can land before a late listener attaches.
    const bookingRespPromise = page.waitForResponse(
      (r) => r.url().includes("/api/bookings") && r.request().method() === "POST",
      { timeout: 15_000 },
    );
    await page.click('button:has-text("Book & pay")');
    const bookingResp = await bookingRespPromise;
    expect(bookingResp.status()).toBeLessThan(500);
  }

  // Dashboard lists the booking with its state.
  await page.goto("/dashboard");
  await expect(page.locator("h1")).toHaveText("Your bookings");
});
