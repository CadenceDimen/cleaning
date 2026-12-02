import { searchCleaners } from "@/modules/booking/service";

export const dynamic = "force-dynamic";

export default async function SearchPage({
  searchParams,
}: {
  searchParams: { zip?: string; serviceType?: string; date?: string };
}) {
  const hasQuery = Boolean(searchParams.zip || searchParams.serviceType || searchParams.date);
  const results = hasQuery
    ? await searchCleaners({
        zip: searchParams.zip,
        serviceType: searchParams.serviceType,
        date: searchParams.date,
      })
    : [];

  return (
    <div>
      <h1>Find a cleaner</h1>
      <p className="subtitle">Verified independent cleaners serving Manhattan.</p>

      <form className="filters" method="get" action="/search">
        <input name="zip" placeholder="ZIP (e.g. 10025)" defaultValue={searchParams.zip ?? ""} />
        <select name="serviceType" defaultValue={searchParams.serviceType ?? ""}>
          <option value="">Any service</option>
          <option value="residential">Residential</option>
          <option value="deep">Deep clean</option>
          <option value="move-out">Move-out</option>
        </select>
        <input name="date" type="date" defaultValue={searchParams.date ?? ""} />
        <button type="submit">Search</button>
      </form>

      {hasQuery && results.length === 0 && (
        <div className="empty">
          <p><strong>No cleaners match that search yet.</strong></p>
          <p>We&apos;re onboarding cleaners across Manhattan — try a nearby ZIP or a different date.</p>
        </div>
      )}

      {results.map((c) => (
        <div className="card" key={c.id}>
          <h2>
            Cleaner <span className="badge">Verified</span>
          </h2>
          <p className="meta">{c.bio || "Independent cleaner"}</p>
          <p>
            <span className="price">${(c.hourlyRateCents / 100).toFixed(0)}/hr</span>
            {" · "}
            {c.serviceTypes.join(", ")}
            {" · "}
            {c.avgRating != null ? `★ ${c.avgRating} (${c.reviewCount})` : "New"}
            {" · "}
            {c.completedJobs} jobs completed
          </p>
          <a className="btn" href={`/cleaners/${c.id}${searchParams.zip ? `?zip=${searchParams.zip}` : ""}`}>
            View profile &amp; book
          </a>
        </div>
      ))}
    </div>
  );
}
