import { NextRequest, NextResponse } from "next/server";
import { DEV_SESSION_COOKIE, devLoginEnabled } from "@/modules/auth/session";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

/**
 * Dev-only login: sets a session cookie for a seeded user. Refuses unless
 * ALLOW_DEV_LOGIN=1 AND Supabase is not configured — production never sees it.
 */
export async function POST(req: NextRequest) {
  if (!devLoginEnabled()) {
    return NextResponse.json({ error: "Not available" }, { status: 404 });
  }

  const { email } = (await req.json()) as { email?: string };
  if (!email) return NextResponse.json({ error: "email required" }, { status: 400 });

  const [row] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!row) return NextResponse.json({ error: "Unknown user" }, { status: 404 });

  const res = NextResponse.json({ ok: true, role: row.role });
  res.cookies.set(DEV_SESSION_COOKIE, email, { httpOnly: true, path: "/" });
  return res;
}
