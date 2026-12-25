import { Polar } from "@convex-dev/polar";
import { ConvexError, type Infer, v } from "convex/values";

import { components, internal } from "./_generated/api";
import type { DataModel } from "./_generated/dataModel";
import { action, internalMutation, query } from "./_generated/server";
import { requireWorkspace } from "./access";
import {
  liveSubscription,
  planValidator,
  refreshCredits,
  workspacePlan,
} from "./credits";

/**
 * Polar billing. A workspace is the customer.
 *
 *  - The Polar component creates customers, checkouts and portal sessions.
 *  - Plans change only in `applyPolarEvent`, which only the signature-checked
 *    webhook route (convex/polarWebhook.ts) calls.
 *  - Credits are granted and enforced here, not by Polar, which never blocks
 *    use when a balance runs out (convex/credits.ts).
 *
 * Without POLAR_* env vars everyone is on the Free plan, and the checkout and
 * portal actions return null so the UI can explain the setup.
 */

function proProductId(): string | null {
  const productId = process.env.POLAR_PRO_PRODUCT_ID?.trim();
  return productId ? productId : null;
}

function isBillingConfigured(): boolean {
  return Boolean(process.env.POLAR_ORGANIZATION_TOKEN?.trim()) && proProductId() !== null;
}

export const polar = new Polar<DataModel>(components.polar, {
  // The component calls its customer key `userId`; ours is the workspace.
  getUserInfo: async (ctx): Promise<{ userId: string; email: string }> => {
    const { workspaceId, email } = await ctx.runQuery(internal.access.currentScope, {});
    return { userId: workspaceId, email };
  },
});

/**
 * Applies one verified Polar event. Safe to repeat and to run in any order:
 * a delivery is applied once, an event older than the stored state never
 * overwrites it, and credits follow from the result, once per paid period.
 */
export const applyPolarEvent = internalMutation({
  args: {
    eventId: v.string(),
    type: v.string(),
    occurredAt: v.number(),
    /** True for an order that pays for the subscription's current period. */
    paid: v.boolean(),
    workspaceId: v.string(),
    customer: v.object({
      email: v.union(v.string(), v.null()),
      name: v.union(v.string(), v.null()),
    }),
    subscription: v.object({
      polarSubscriptionId: v.string(),
      productId: v.string(),
      status: v.string(),
      currentPeriodStart: v.number(),
      currentPeriodEnd: v.union(v.number(), v.null()),
      cancelAtPeriodEnd: v.boolean(),
    }),
  },
  returns: v.union(
    v.literal("applied"),
    v.literal("duplicate"),
    v.literal("unknown workspace"),
  ),
  handler: async (ctx, { eventId, subscription, ...event }) => {
    const seen = await ctx.db
      .query("billingEvents")
      .withIndex("by_eventId", (q) => q.eq("eventId", eventId))
      .unique();
    if (seen) return "duplicate";

    const stored = await ctx.db
      .query("subscriptions")
      .withIndex("by_polarSubscriptionId", (q) =>
        q.eq("polarSubscriptionId", subscription.polarSubscriptionId),
      )
      .unique();
    const customerWorkspace = ctx.db.normalizeId("workspaces", event.workspaceId);
    const workspaceId =
      stored?.workspaceId ??
      (customerWorkspace && (await ctx.db.get(customerWorkspace)))?._id;
    if (!workspaceId) {
      console.error(
        `[billing] Polar subscription ${subscription.polarSubscriptionId} matches no workspace; it was not bought through this app's checkout.`,
      );
      return "unknown workspace";
    }
    await ctx.db.insert("billingEvents", { workspaceId, eventId, type: event.type });

    const paidPeriodStart = event.paid
      ? Math.max(stored?.paidPeriodStart ?? 0, subscription.currentPeriodStart)
      : stored?.paidPeriodStart;
    if (!stored) {
      await ctx.db.insert("subscriptions", {
        workspaceId,
        ...subscription,
        paidPeriodStart,
        updatedAt: event.occurredAt,
      });
    } else if (event.occurredAt >= stored.updatedAt) {
      await ctx.db.patch(stored._id, {
        ...subscription,
        paidPeriodStart,
        updatedAt: event.occurredAt,
      });
    } else {
      await ctx.db.patch(stored._id, { paidPeriodStart });
    }

    const { account, granted } = await refreshCredits(ctx, workspaceId);
    const isFirstPeriod = stored?.paidPeriodStart === undefined;
    if (granted > 0 && account.plan !== "free" && isFirstPeriod && event.customer.email) {
      try {
        await ctx.runMutation(internal.email.sendSubscriptionEmail, {
          email: event.customer.email,
          name: event.customer.name,
          plan: account.plan,
        });
      } catch (error) {
        console.error("[email] Subscription email failed", error);
      }
    }
    return "applied";
  },
});

const subscriptionStateValidator = v.object({
  plan: planValidator,
  /** False when POLAR_* env vars are missing: checkout is unavailable. */
  configured: v.boolean(),
  /** End of the current paid-plan period (ms), else null. */
  renewsAt: v.union(v.number(), v.null()),
  cancelAtPeriodEnd: v.boolean(),
  /** The last renewal could not be charged; Polar is retrying it. */
  paymentFailed: v.boolean(),
});

/** Current plan state of the viewer's workspace (billing page). */
export const getSubscription = query({
  args: {},
  returns: subscriptionStateValidator,
  handler: async (ctx): Promise<Infer<typeof subscriptionStateValidator>> => {
    const { workspaceId } = await requireWorkspace(ctx);
    const live = await liveSubscription(ctx, workspaceId);
    const pastDue = await ctx.db
      .query("subscriptions")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
      .filter((q) => q.eq(q.field("status"), "past_due"))
      .first();
    return {
      plan: await workspacePlan(ctx, workspaceId),
      configured: isBillingConfigured(),
      renewsAt: live?.currentPeriodEnd ?? null,
      cancelAtPeriodEnd: live?.cancelAtPeriodEnd ?? false,
      paymentFailed: pastDue !== null,
    };
  },
});

/**
 * Checkout origins must match NEXT_PUBLIC_APP_URL (or localhost when unset,
 * i.e. dev) — an attacker-supplied origin would otherwise control where
 * Polar redirects the buyer after checkout.
 */
function isAllowedCheckoutOrigin(origin: string): boolean {
  let candidate: URL;
  try {
    candidate = new URL(origin);
  } catch {
    return false;
  }
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured) {
    return (
      candidate.hostname === "localhost" || candidate.hostname === "127.0.0.1"
    );
  }
  try {
    return candidate.origin === new URL(configured).origin;
  } catch {
    return false;
  }
}

/**
 * Hosted Polar checkout URL for the Pro product. Runs as an action because
 * checkout creation performs network I/O; the client redirects via
 * `window.location.href`. Returns null when billing is not configured so the
 * UI can render a setup card instead of a broken paywall.
 */
export const getCheckoutUrl = action({
  args: { origin: v.string() },
  returns: v.union(v.object({ url: v.string() }), v.null()),
  handler: async (ctx, args) => {
    const { workspaceId, email } = await ctx.runQuery(internal.access.currentScope, {});

    if (!isAllowedCheckoutOrigin(args.origin)) {
      throw new ConvexError(
        "Checkout blocked: this origin does not match the configured app URL.",
      );
    }

    const productId = proProductId();
    if (!process.env.POLAR_ORGANIZATION_TOKEN?.trim() || !productId) {
      return null;
    }

    // Made for a mutation's context; it only uses what an action has too.
    const polarCtx = ctx as unknown as Parameters<
      typeof polar.createCheckoutSession
    >[0];
    const checkout = await polar.createCheckoutSession(polarCtx, {
      productIds: [productId],
      userId: workspaceId,
      email,
      origin: args.origin,
      successUrl: `${args.origin}/dashboard/billing?checkout=success`,
    });
    return { url: checkout.url };
  },
});

/**
 * Polar customer portal URL for managing/canceling the Pro subscription.
 * Returns null when billing is unconfigured or the workspace has
 * no Polar customer yet.
 */
export const getPortalUrl = action({
  args: {},
  returns: v.union(v.object({ url: v.string() }), v.null()),
  handler: async (ctx) => {
    const { workspaceId } = await ctx.runQuery(internal.access.currentScope, {});
    if (!process.env.POLAR_ORGANIZATION_TOKEN?.trim()) {
      return null;
    }
    try {
      const { url } = await polar.createCustomerPortalSession(ctx, {
        userId: workspaceId,
      });
      return { url };
    } catch (error) {
      console.error("Failed to create Polar portal session", error);
      return null;
    }
  },
});
