import { NextResponse } from "next/server";
import { getSessionUser } from "@/modules/auth/session";
import { db } from "@/db";
import { bookings, cleanerProfiles } from "@/db/schema";
import { eq } from "drizzle-orm";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });

  if (user.role === "customer") {
    const rows = await db
      .select()
      .from(bookings)
      .where(eq(bookings.customerId, user.userId));
    return NextResponse.json({ bookings: rows });
  }

  if (user.role === "cleaner") {
    const rows = await db
      .select({ booking: bookings })
      .from(bookings)
      .innerJoin(cleanerProfiles, eq(bookings.cleanerProfileId, cleanerProfiles.id))
      .where(eq(cleanerProfiles.userId, user.userId));
    return NextResponse.json({ bookings: rows.map((r) => r.booking) });
  }

  // Admin sees all.
  const rows = await db.select().from(bookings).limit(200);
  return NextResponse.json({ bookings: rows });
}
