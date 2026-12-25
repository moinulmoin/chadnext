import { Webhook } from "standardwebhooks";
import { z } from "zod";

import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";

/**
 * POST /polar/events: the only way a plan changes.
 *
 * The Polar component's own route is not used. Its SDK rejects secrets
 * generated since 8 September 2026, and it fails on repeated and out-of-order
 * events, which Polar's docs say to expect.
 */

const time = z
  .string()
  .transform((value) => Date.parse(value))
  .pipe(z.number());

const subscription = z.object({
  id: z.string(),
  product_id: z.string(),
  status: z.string(),
  current_period_start: time,
  current_period_end: time.nullable(),
  cancel_at_period_end: z.boolean(),
});

const customer = z.object({
  email: z.string().nullish(),
  name: z.string().nullish(),
  metadata: z.record(z.string(), z.unknown()),
});

const envelope = z.object({ type: z.string(), timestamp: time });
const subscriptionData = subscription.extend({ customer });
const orderData = z.object({
  billing_reason: z.string(),
  subscription: subscription.nullish(),
  customer,
});

/** Orders that pay for a subscription's current period. */
const PERIOD_ORDERS = new Set([
  "subscription_create",
  "subscription_cycle",
  "subscription_update",
]);

function signingSecret(): string | null {
  const secret = process.env.POLAR_WEBHOOK_SECRET?.trim();
  return secret && secret !== "your-polar-webhook-secret" ? secret : null;
}

/** The parsed body, or null unless Polar signed it within five minutes. */
function verify(body: string, headers: Headers, secret: string): unknown {
  // Polar changed keys on 8 September 2026: older secrets sign with their own
  // text, newer ones follow Standard Webhooks.
  const signed = Object.fromEntries(
    ["webhook-id", "webhook-timestamp", "webhook-signature"].map((name) => [
      name,
      headers.get(name) ?? "",
    ]),
  );
  const keys = [btoa(secret), ...(secret.startsWith("whsec_") ? [secret] : [])];
  for (const key of keys) {
    try {
      return new Webhook(key).verify(body, signed);
    } catch {
      // Not signed with this key.
    }
  }
  return null;
}

function parse(payload: unknown) {
  const { type, timestamp } = envelope.parse(payload);
  const data = (payload as { data?: unknown }).data;
  if (type.startsWith("subscription.")) {
    const parsed = subscriptionData.parse(data);
    return { type, timestamp, paid: false, subscription: parsed, customer: parsed.customer };
  }
  if (type === "order.paid") {
    const order = orderData.parse(data);
    if (!order.subscription || !PERIOD_ORDERS.has(order.billing_reason)) return null;
    return {
      type,
      timestamp,
      paid: true,
      subscription: order.subscription,
      customer: order.customer,
    };
  }
  return null;
}

const respond = (status: number, message: string) =>
  new Response(JSON.stringify({ message }), {
    status,
    headers: { "Content-Type": "application/json" },
  });

export const receivePolarEvent = httpAction(async (ctx, request) => {
  const secret = signingSecret();
  if (!secret) {
    console.error(
      "[billing] Refused a Polar webhook: POLAR_WEBHOOK_SECRET is missing or still " +
        "set to the example placeholder. Set the signing secret from the Polar dashboard.",
    );
    return respond(403, "Polar webhook is not configured (missing signing secret).");
  }

  const payload = verify(await request.text(), request.headers, secret);
  if (payload === null) return respond(403, "Invalid signature.");

  let event: ReturnType<typeof parse>;
  try {
    event = parse(payload);
  } catch (error) {
    console.error("[billing] Could not read a Polar webhook", error);
    return respond(400, "Unexpected payload.");
  }
  if (!event) return respond(202, "Ignored.");

  // The component puts the id we check out with in `metadata.userId`; ours is
  // the workspace's (see getCheckoutUrl).
  const { userId: workspaceId } = event.customer.metadata;
  const outcome: string = await ctx.runMutation(internal.billing.applyPolarEvent, {
    eventId: request.headers.get("webhook-id")!,
    type: event.type,
    occurredAt: event.timestamp,
    paid: event.paid,
    workspaceId: typeof workspaceId === "string" ? workspaceId : "",
    customer: {
      email: event.customer.email ?? null,
      name: event.customer.name ?? null,
    },
    subscription: {
      polarSubscriptionId: event.subscription.id,
      productId: event.subscription.product_id,
      status: event.subscription.status,
      currentPeriodStart: event.subscription.current_period_start,
      currentPeriodEnd: event.subscription.current_period_end,
      cancelAtPeriodEnd: event.subscription.cancel_at_period_end,
    },
  });
  return respond(202, outcome);
});
