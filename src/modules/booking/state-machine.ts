/**
 * Booking state machine — the spine. Transitions are explicit; anything not
 * listed is invalid and throws.
 */
export const BOOKING_STATES = [
  "pending",
  "confirmed",
  "completed",
  "cancelled",
  "refunded",
  "payout_paid",
  "reviewed",
] as const;

export type BookingState = (typeof BOOKING_STATES)[number];

const TRANSITIONS: Record<BookingState, BookingState[]> = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["completed", "cancelled"],
  completed: ["payout_paid", "refunded"],
  cancelled: ["refunded"],
  refunded: [],
  payout_paid: ["reviewed"],
  reviewed: [],
};

export function canTransition(from: BookingState, to: BookingState): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertTransition(from: BookingState, to: BookingState): void {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid booking transition: ${from} -> ${to}`);
  }
}

/** Auto-confirm window: cleaner must confirm within 12h or the booking auto-cancels. */
export const AUTO_CONFIRM_MS = 12 * 60 * 60 * 1000;

/** Auto-release window: customer confirmation is assumed 48h after completion. */
export const AUTO_RELEASE_MS = 48 * 60 * 60 * 1000;

/** Cancellation inside 24h of start = partial refund; outside = full. */
export const CANCELLATION_WINDOW_MS = 24 * 60 * 60 * 1000;
export const PARTIAL_REFUND_PERCENT = 50;

export function refundPercentFor(bookingStart: Date, cancelAt: Date): number {
  const msToStart = bookingStart.getTime() - cancelAt.getTime();
  return msToStart > CANCELLATION_WINDOW_MS ? 100 : PARTIAL_REFUND_PERCENT;
}
