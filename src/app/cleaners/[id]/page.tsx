import { eq, and } from "drizzle-orm";
import { db } from "@/db";
import { availabilitySlots, cleanerProfiles, users } from "@/db/schema";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function CleanerProfilePage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { zip?: string };
}) {
  const [cleaner] = await db
    .select({
      profile: cleanerProfiles,
      cleanerName: users.name,
    })
    .from(cleanerProfiles)
    .innerJoin(users, eq(cleanerProfiles.userId, users.id))
    .where(and(eq(cleanerProfiles.id, params.id), eq(cleanerProfiles.status, "active")))
    .limit(1);

  if (!cleaner) notFound();

  const slots = await db
    .select()
    .from(availabilitySlots)
    .where(and(eq(availabilitySlots.cleanerProfileId, params.id), eq(availabilitySlots.status, "open")))
    .orderBy(availabilitySlots.startsAt)
    .limit(20);

  return (
    <div>
      <h1>{cleaner.cleanerName} <span className="badge">Verified</span></h1>
      <p className="subtitle">{cleaner.profile.bio || "Independent cleaner"}</p>
      <p>
        <span className="price">${(cleaner.profile.hourlyRateCents / 100).toFixed(0)}/hr</span>
        {" · "}
        {cleaner.profile.serviceTypes.join(", ")}
        {" · "}
        {cleaner.profile.completedJobs} jobs completed
      </p>

      <h2>Available slots</h2>
      {slots.length === 0 ? (
        <div className="empty"><p>No open slots right now — check back soon.</p></div>
      ) : (
        slots.map((slot) => (
          <div className="card" key={slot.id}>
            <p>
              {new Date(slot.startsAt).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })}
              {" — "}
              {new Date(slot.endsAt).toLocaleTimeString("en-US", { timeZone: "America/New_York", timeStyle: "short" })}
            </p>
            <a
              className="btn"
              href={`/book/${slot.id}${cleaner.profile.id ? `?cleanerId=${cleaner.profile.id}${searchParams.zip ? `&zip=${searchParams.zip}` : ""}` : ""}`}
            >
              Book this slot
            </a>
          </div>
        ))
      )}
    </div>
  );
}
