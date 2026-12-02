import { describe, it, expect } from "vitest";
import {
  canTransition,
  assertTransition,
  refundPercentFor,
  AUTO_CONFIRM_MS,
  AUTO_RELEASE_MS,
} from "@/modules/booking/state-machine";
import {
  commissionBpsFor,
  applicationFeeCents,
  TAPER_THRESHOLD_JOBS,
} from "@/modules/payments/commission";

describe("booking state machine", () => {
  it("allows pending -> confirmed", () => {
    expect(canTransition("pending", "confirmed")).toBe(true);
  });

  it("allows confirmed -> completed and -> cancelled", () => {
    expect(canTransition("confirmed", "completed")).toBe(true);
    expect(canTransition("confirmed", "cancelled")).toBe(true);
  });

  it("allows completed -> payout_paid and -> refunded", () => {
    expect(canTransition("completed", "payout_paid")).toBe(true);
    expect(canTransition("completed", "refunded")).toBe(true);
  });

  it("allows payout_paid -> reviewed (terminal)", () => {
    expect(canTransition("payout_paid", "reviewed")).toBe(true);
    expect(canTransition("reviewed", "pending")).toBe(false);
  });

  it("rejects invalid transitions", () => {
    expect(canTransition("pending", "completed")).toBe(false);
    expect(canTransition("cancelled", "confirmed")).toBe(false);
    expect(canTransition("refunded", "payout_paid")).toBe(false);
  });

  it("assertTransition throws on invalid transitions", () => {
    expect(() => assertTransition("pending", "completed")).toThrow(/Invalid booking transition/);
  });

  it("auto-confirm window is 12h and auto-release is 48h", () => {
    expect(AUTO_CONFIRM_MS).toBe(12 * 60 * 60 * 1000);
    expect(AUTO_RELEASE_MS).toBe(48 * 60 * 60 * 1000);
  });
});

describe("cancellation refund policy", () => {
  const start = new Date("2026-12-10T14:00:00Z");

  it("full refund when cancelling more than 24h before start", () => {
    const cancelAt = new Date(start.getTime() - 25 * 60 * 60 * 1000);
    expect(refundPercentFor(start, cancelAt)).toBe(100);
  });

  it("partial refund when cancelling inside 24h of start", () => {
    const cancelAt = new Date(start.getTime() - 2 * 60 * 60 * 1000);
    expect(refundPercentFor(start, cancelAt)).toBe(50);
  });
});

describe("commission", () => {
  it("charges 15% below the taper threshold", () => {
    expect(commissionBpsFor(0)).toBe(1500);
    expect(commissionBpsFor(TAPER_THRESHOLD_JOBS - 1)).toBe(1500);
  });

  it("drops to 10% at and after 50 completed jobs", () => {
    expect(commissionBpsFor(TAPER_THRESHOLD_JOBS)).toBe(1000);
    expect(commissionBpsFor(100)).toBe(1000);
  });

  it("computes application fees for both rates", () => {
    // $200 booking: 15% = $30, 10% = $20
    expect(applicationFeeCents(20_000, 10)).toBe(3_000);
    expect(applicationFeeCents(20_000, 50)).toBe(2_000);
  });
});
