/**
 * Commission calculation — pure functions, spec'd at 15% dropping to 10%
 * after a cleaner's 50th completed job.
 */
export const STANDARD_COMMISSION_BPS = 1500;
export const TAPERED_COMMISSION_BPS = 1000;
export const TAPER_THRESHOLD_JOBS = 50;

export function commissionBpsFor(completedJobs: number): number {
  return completedJobs >= TAPER_THRESHOLD_JOBS
    ? TAPERED_COMMISSION_BPS
    : STANDARD_COMMISSION_BPS;
}

export function applicationFeeCents(priceCents: number, completedJobs: number): number {
  return Math.round((priceCents * commissionBpsFor(completedJobs)) / 10_000);
}
