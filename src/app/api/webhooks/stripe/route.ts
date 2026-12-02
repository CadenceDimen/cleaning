import { NextResponse } from "next/server";
import { handleStripeWebhook } from "@/modules/payments/service";
import { getStripe } from "@/modules/payments/stripe";

export async function POST(req: Request) {
  const body = await req.text();
  const signature = req.headers.get("stripe-signature") ?? "";

  let event;
  try {
    const stripe = getStripe();
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET ?? "",
    );
  } catch (err) {
    console.error("Webhook signature verification failed", err);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const result = await handleStripeWebhook(
    event as unknown as { id: string; type: string; data: { object: Record<string, unknown> } },
  );
  return NextResponse.json({ received: true, handled: result.handled });
}
