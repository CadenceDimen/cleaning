import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/modules/auth/session";
import { submitReview } from "@/modules/reviews/service";

/** Customer submits a review for a completed, paid booking. */
export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });

  const body = (await req.json()) as { bookingId?: string; rating?: number; text?: string };
  if (!body.bookingId || !body.rating) {
    return NextResponse.json({ error: "bookingId and rating required" }, { status: 400 });
  }

  const result = await submitReview({
    bookingId: body.bookingId,
    customerId: user.userId,
    rating: body.rating,
    text: body.text ?? "",
  });

  if (!result.ok) {
    return NextResponse.json({ error: result.error.code }, { status: 400 });
  }
  return NextResponse.json({ ok: true, reviewId: result.reviewId });
}
