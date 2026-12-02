import { NextResponse } from "next/server";
import { getSessionUser } from "@/modules/auth/session";
import { db } from "@/db";
import { cleanerProfiles } from "@/db/schema";
import { eq } from "drizzle-orm";

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const form = await req.formData();
  const profileId = String(form.get("profileId") ?? "");
  const action = String(form.get("action") ?? "");

  if (!profileId || !["approve", "reject"].includes(action)) {
    return NextResponse.json({ error: "profileId and action required" }, { status: 400 });
  }

  if (action === "approve") {
    await db
      .update(cleanerProfiles)
      .set({
        status: "active",
        idCheckedAt: new Date(),
        backgroundCheckAt: new Date(),
        backgroundCheckStatus: "passed",
      })
      .where(eq(cleanerProfiles.id, profileId));
  } else {
    await db
      .update(cleanerProfiles)
      .set({ status: "suspended" })
      .where(eq(cleanerProfiles.id, profileId));
  }

  return NextResponse.redirect(new URL("/admin", req.url), { status: 303 });
}
