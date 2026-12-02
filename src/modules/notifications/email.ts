import { Resend } from "resend";

let _resend: Resend | null = null;

export function getResend(): Resend {
  if (!_resend) {
    _resend = new Resend(process.env.RESEND_API_KEY ?? "re_placeholder");
  }
  return _resend;
}

export type BookingEmailPayload = {
  to: string;
  bookingId: string;
  cleanerName: string;
  startsAt: Date;
  priceCents: number;
};

function fmt(priceCents: number): string {
  return `$${(priceCents / 100).toFixed(2)}`;
}

function fmtDate(d: Date): string {
  return d.toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });
}

export async function sendBookingRequestedEmail(p: BookingEmailPayload): Promise<void> {
  await getResend().emails.send({
    from: "Cadence's Lair <bookings@cadenceslair.com>",
    to: p.to,
    subject: `Booking requested — ${fmtDate(p.startsAt)}`,
    html: `<p>Your booking with ${p.cleanerName} for ${fmtDate(p.startsAt)} was requested (${fmt(p.priceCents)}).</p>`,
  });
}

export async function sendBookingConfirmedEmail(p: BookingEmailPayload): Promise<void> {
  await getResend().emails.send({
    from: "Cadence's Lair <bookings@cadenceslair.com>",
    to: p.to,
    subject: `Booking confirmed — ${fmtDate(p.startsAt)}`,
    html: `<p>${p.cleanerName} confirmed your booking for ${fmtDate(p.startsAt)} (${fmt(p.priceCents)}).</p>`,
  });
}

export async function sendCompletionReminderEmail(p: BookingEmailPayload): Promise<void> {
  await getResend().emails.send({
    from: "Cadence's Lair <bookings@cadenceslair.com>",
    to: p.to,
    subject: `How was your cleaning? — ${fmtDate(p.startsAt)}`,
    html: `<p>Confirm completion of your ${fmtDate(p.startsAt)} booking with ${p.cleanerName}, or we'll auto-release payment at 48h.</p>`,
  });
}

export async function sendPayoutNoticeEmail(p: BookingEmailPayload): Promise<void> {
  await getResend().emails.send({
    from: "Cadence's Lair <payouts@cadenceslair.com>",
    to: p.to,
    subject: `Payout sent — ${fmt(p.priceCents)}`,
    html: `<p>Your payout for the ${fmtDate(p.startsAt)} booking has been sent.</p>`,
  });
}
