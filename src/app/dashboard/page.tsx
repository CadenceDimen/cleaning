import { getSessionUser } from "@/modules/auth/session";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { bookings, cleanerProfiles, users } from "@/db/schema";
import { eq, desc } from "drizzle-orm";
import { ReviewForm } from "./review-form";

export const dynamic = "force-dynamic";

const ACTIONS: Record<string, string> = {
  pending: "Waiting for the cleaner to confirm (auto-cancels after 12h).",
  confirmed: "Scheduled — the cleaner will arrive at the slot time.",
  completed: "Job done — confirm completion to release payment, then leave a review.",
  payout_paid: "Paid out. Thanks!",
  cancelled: "Cancelled.",
  refunded: "Refunded.",
};

export default async function DashboardPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=%2Fdashboard");

  const rows = await db
    .select({
      booking: bookings,
      cleanerName: users.name,
      rateCents: cleanerProfiles.hourlyRateCents,
    })
    .from(bookings)
    .innerJoin(cleanerProfiles, eq(bookings.cleanerProfileId, cleanerProfiles.id))
    .innerJoin(users, eq(cleanerProfiles.userId, users.id))
    .where(eq(bookings.customerId, user.userId))
    .orderBy(desc(bookings.createdAt));

  async function act(formData: FormData) {
    "use server";
    // Server action: confirm completion or cancel; review is via the API.
    const { revalidatePath } = await import("next/cache");
    const { confirmBooking, cancelBooking } = await import("@/modules/booking/service");
    const { getSessionUser } = await import("@/modules/auth/session");

    const session = await getSessionUser();
    if (!session) return;

    const bookingId = String(formData.get("bookingId"));
    const action = String(formData.get("action"));
    try {
      if (action === "complete") await confirmCompletion(bookingId, session.userId);
      if (action === "cancel") await cancelBooking(bookingId);
      revalidatePath("/dashboard");
    } catch {
      // Surface nothing in v1; the state machine guards invalid transitions.
    }
  }

  async function confirmCompletion(bookingId: string, customerId: string) {
    const { db: database } = await import("@/db");
    const { bookings: b } = await import("@/db/schema");
    const { and, eq: eqOp } = await import("drizzle-orm");
    const [row] = await database
      .select()
      .from(b)
      .where(and(eqOp(b.id, bookingId), eqOp(b.customerId, customerId)))
      .limit(1);
    if (!row) return;
    const { completeBooking } = await import("@/modules/booking/service");
    await completeBooking(bookingId);
  }

  return (
    <div>
      <h1>Your bookings</h1>
      {rows.length === 0 && (
        <p className="empty">
          No bookings yet. <a href="/search">Find a cleaner</a> to get started.
        </p>
      )}
      {rows.map(({ booking, cleanerName, rateCents }) => (
        <div key={booking.id} className="card">
          <h2>{cleanerName}</h2>
          <p>
            {new Date(booking.startsAt).toLocaleString("en-US", {
              timeZone: "America/New_York",
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </p>
          <p className="price">${rateCents / 100}/hr — {(booking.priceCents / 100).toFixed(2)} total</p>
          <p className="meta">
            State: <strong>{booking.state}</strong> — {ACTIONS[booking.state] ?? ""}
          </p>
          {booking.state === "confirmed" && (
            <form action={act}>
              <input type="hidden" name="bookingId" value={booking.id} />
              <input type="hidden" name="action" value="complete" />
              <button type="submit">Confirm completion</button>
            </form>
          )}
          {(booking.state === "pending" || booking.state === "confirmed") && (
            <form action={act}>
              <input type="hidden" name="bookingId" value={booking.id} />
              <input type="hidden" name="action" value="cancel" />
              <button type="submit" className="link">
                Cancel
              </button>
            </form>
          )}
          {booking.state === "payout_paid" && <ReviewForm bookingId={booking.id} />}
        </div>
      ))}
    </div>
  );
}
