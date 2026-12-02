import { eq } from "drizzle-orm";
import { db } from "@/db";
import { availabilitySlots, cleanerProfiles, users } from "@/db/schema";
import { getSessionUser } from "@/modules/auth/session";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function BookPage({
  params,
  searchParams,
}: {
  params: { slotId: string };
  searchParams: { cleanerId?: string; zip?: string };
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=" + encodeURIComponent(`/book/${params.slotId}`));
  if (user.role !== "customer") {
    return <div className="error">Only customer accounts can book. You are signed in as {user.role}.</div>;
  }

  const [slot] = await db
    .select()
    .from(availabilitySlots)
    .where(eq(availabilitySlots.id, params.slotId))
    .limit(1);
  if (!slot || slot.status !== "open") {
    return <div className="error">That slot is no longer available.</div>;
  }

  const [cleaner] = await db
    .select({ profile: cleanerProfiles, cleanerName: users.name })
    .from(cleanerProfiles)
    .innerJoin(users, eq(cleanerProfiles.userId, users.id))
    .where(eq(cleanerProfiles.id, searchParams.cleanerId ?? ""))
    .limit(1);

  return (
    <div>
      <h1>Confirm your booking</h1>
      <div className="card">
        <h2>{cleaner?.cleanerName ?? "Cleaner"}</h2>
        <p>
          {new Date(slot.startsAt).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })}
          {" — "}
          {new Date(slot.endsAt).toLocaleTimeString("en-US", { timeZone: "America/New_York", timeStyle: "short" })}
        </p>
        <p className="price">${(cleaner?.profile.hourlyRateCents ?? 0) / 100}/hr</p>
        <p className="meta">
          You pay the platform now; funds are released to the cleaner after you confirm completion (or automatically at 48h).
          First booking covered by our re-clean/refund guarantee.
        </p>
        <form action="/api/bookings" method="post">
          <input type="hidden" name="slotId" value={slot.id} />
          <input type="hidden" name="cleanerProfileId" value={searchParams.cleanerId ?? ""} />
          <input type="hidden" name="zip" value={searchParams.zip ?? ""} />
          <button type="submit">Book &amp; pay</button>
        </form>
      </div>
    </div>
  );
}
