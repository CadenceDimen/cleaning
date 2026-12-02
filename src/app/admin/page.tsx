import { getSessionUser } from "@/modules/auth/session";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { bookings, cleanerProfiles, payments, users } from "@/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin");
  if (user.role !== "admin") {
    return (
      <div className="error">
        <strong>403 — Admins only.</strong> Your account role is &quot;{user.role}&quot;.
      </div>
    );
  }

  const [allUsers, allBookings, allPayments, applications] = await Promise.all([
    db.select().from(users).limit(100),
    db.select().from(bookings).limit(100),
    db.select().from(payments).limit(100),
    db
      .select({ profile: cleanerProfiles, name: users.name, email: users.email })
      .from(cleanerProfiles)
      .innerJoin(users, eq(cleanerProfiles.userId, users.id))
      .limit(100),
  ]);

  return (
    <div>
      <h1>Admin</h1>
      <p className="subtitle">Users, bookings, payments, and cleaner applications.</p>

      <h2>Cleaner applications</h2>
      {applications.length === 0 && <p className="meta">No applications yet.</p>}
      {applications.map((a) => (
        <div className="card" key={a.profile.id}>
          <h2>{a.name} <span className="badge">{a.profile.status}</span></h2>
          <p className="meta">{a.email} · background check: {a.profile.backgroundCheckStatus}</p>
          <form action="/api/admin/cleaners" method="post">
            <input type="hidden" name="profileId" value={a.profile.id} />
            <button name="action" value="approve" type="submit">Approve</button>
            {" "}
            <button name="action" value="reject" type="submit">Reject</button>
          </form>
        </div>
      ))}

      <h2>Bookings</h2>
      <table>
        <thead>
          <tr><th>State</th><th>Price</th><th>Commission</th><th>Starts</th></tr>
        </thead>
        <tbody>
          {allBookings.map((b) => (
            <tr key={b.id}>
              <td>{b.state}</td>
              <td>${(b.priceCents / 100).toFixed(2)}</td>
              <td>{b.commissionBps / 100}%</td>
              <td>{b.startsAt.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Payments</h2>
      <table>
        <thead>
          <tr><th>State</th><th>Amount</th><th>Fee</th></tr>
        </thead>
        <tbody>
          {allPayments.map((p) => (
            <tr key={p.id}>
              <td>{p.state}</td>
              <td>${(p.amountCents / 100).toFixed(2)}</td>
              <td>${(p.applicationFeeCents / 100).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>Users</h2>
      <table>
        <thead>
          <tr><th>Name</th><th>Email</th><th>Role</th></tr>
        </thead>
        <tbody>
          {allUsers.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td>
              <td>{u.email}</td>
              <td>{u.role}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
