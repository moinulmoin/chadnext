import { ConvexError, type Infer, v } from "convex/values";

import {
  creditCosts,
  subscriptionPlans,
  type PlanId,
} from "../src/config/subscription";
import type { Doc, Id } from "./_generated/dataModel";
import {
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireWorkspace } from "./access";
import { readAction } from "./membership";

/**
 * Plans and credits of a workspace.
 *
 * `creditLedger` records every change and is never edited, so the balance is
 * always the sum of its entries. `creditAccounts` holds that sum: every
 * mutation that moves credits reads and writes this one row, so Convex runs
 * two at once one after the other and the same credit is never spent twice.
 * Entries carry a unique key, so repeating a grant, charge or refund does
 * nothing.
 */

type Subscription = Doc<"subscriptions">;

export const planValidator = v.union(v.literal("free"), v.literal("pro"));

export function planForProduct(productId: string): PlanId | null {
  const pro = process.env.POLAR_PRO_PRODUCT_ID?.trim();
  return pro && productId === pro ? "pro" : null;
}

// ---------------------------------------------------------------------------
// Plan: derived from what verified Polar events stored (convex/billing.ts)
// ---------------------------------------------------------------------------

/**
 * Polar starts a renewal's period before it has charged for it. The payment
 * for a later period can also arrive while this one is still current.
 */
function isPaid(subscription: Subscription): boolean {
  return (
    subscription.status === "trialing" ||
    (subscription.paidPeriodStart ?? 0) >= subscription.currentPeriodStart
  );
}

function isLive(subscription: Subscription, now: number): boolean {
  if (planForProduct(subscription.productId) === null) return false;
  if (
    subscription.cancelAtPeriodEnd &&
    subscription.currentPeriodEnd !== null &&
    subscription.currentPeriodEnd <= now
  ) {
    return false;
  }
  if (subscription.status === "past_due") return isPaid(subscription);
  return subscription.status === "active" || subscription.status === "trialing";
}

/** The subscription that sets the workspace's plan, or null on Free. */
export async function liveSubscription(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
): Promise<Subscription | null> {
  const now = Date.now();
  const subscriptions = await ctx.db
    .query("subscriptions")
    .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
    .collect();
  const live = subscriptions
    .filter((subscription) => isLive(subscription, now))
    .sort((a, b) => b.currentPeriodStart - a.currentPeriodStart);
  return live.find(isPaid) ?? live[0] ?? null;
}

export async function workspacePlan(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
): Promise<PlanId> {
  const subscription = await liveSubscription(ctx, workspaceId);
  return (subscription && planForProduct(subscription.productId)) ?? "free";
}

// ---------------------------------------------------------------------------
// Periods: which credits the workspace should be spending right now
// ---------------------------------------------------------------------------

type Period = {
  key: string;
  plan: PlanId;
  start: number;
  end: number | null;
};

/** Null while a renewal's payment is pending: the last period's credits stay. */
async function currentPeriod(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
): Promise<Period | null> {
  const subscription = await liveSubscription(ctx, workspaceId);
  const plan = subscription && planForProduct(subscription.productId);
  if (!subscription || !plan) {
    const now = new Date();
    const [year, month] = [now.getUTCFullYear(), now.getUTCMonth()];
    return {
      key: `${workspaceId}:free:${year}-${String(month + 1).padStart(2, "0")}`,
      plan: "free",
      start: Date.UTC(year, month, 1),
      end: Date.UTC(year, month + 1, 1),
    };
  }
  if (!isPaid(subscription)) return null;
  return {
    key: `${subscription.polarSubscriptionId}:${plan}:${subscription.currentPeriodStart}`,
    plan,
    start: subscription.currentPeriodStart,
    end: subscription.currentPeriodEnd,
  };
}

const findEntry = (ctx: QueryCtx, key: string) =>
  ctx.db
    .query("creditLedger")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();

/** The account, and the period it has to move to, if any. */
async function readAccount(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  const account = await ctx.db
    .query("creditAccounts")
    .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  const period = await currentPeriod(ctx, workspaceId);
  if (!period || period.key === account?.periodKey) {
    return { account, next: null };
  }
  const granted = await findEntry(ctx, `grant:${period.key}`);
  const credits = granted ? 0 : subscriptionPlans[period.plan].credits;
  return { account, next: { period, credits } };
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

type Account = Doc<"creditAccounts">;

async function post(
  ctx: MutationCtx,
  account: Account,
  entry: Pick<
    Doc<"creditLedger">,
    "kind" | "amount" | "description" | "key" | "runId"
  >,
): Promise<Account> {
  const balance = account.balance + entry.amount;
  await ctx.db.insert("creditLedger", {
    workspaceId: account.workspaceId,
    ...entry,
    balanceAfter: balance,
  });
  await ctx.db.patch(account._id, { balance });
  return { ...account, balance };
}

/**
 * Moves the workspace to its current period: what is left of the old one
 * expires and the new one's credits are granted, once. Runs before every
 * charge and refund and after every Polar event, so no cron is needed.
 */
export async function refreshCredits(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
): Promise<{ account: Account; granted: number }> {
  const { account: current, next } = await readAccount(ctx, workspaceId);
  if (!next) {
    if (!current) throw new Error("Workspace has no credit account");
    return { account: current, granted: 0 };
  }

  const { period, credits } = next;
  const fields = {
    plan: period.plan,
    periodKey: period.key,
    periodStart: period.start,
    periodEnd: period.end,
  };
  let account: Account;
  if (current) {
    account = current;
    if (account.balance > 0) {
      account = await post(ctx, account, {
        kind: "expire",
        amount: -account.balance,
        description: `Unused ${subscriptionPlans[account.plan].name} credits expired`,
      });
    }
    await ctx.db.patch(account._id, fields);
    account = { ...account, ...fields };
  } else {
    const id = await ctx.db.insert("creditAccounts", {
      workspaceId,
      balance: 0,
      ...fields,
    });
    account = (await ctx.db.get(id))!;
  }
  if (credits > 0) {
    account = await post(ctx, account, {
      kind: "grant",
      amount: credits,
      description: `${subscriptionPlans[period.plan].name} plan credits`,
      key: `grant:${period.key}`,
    });
  }
  return { account, granted: credits };
}

const formatDate = (time: number) =>
  new Date(time).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

/** Null when `amount` can be paid for. The UI and the server both say this. */
function outOfCreditsMessage(
  account: Pick<Account, "plan" | "balance" | "periodEnd">,
  amount: number,
): string | null {
  if (account.balance >= amount) return null;
  const { free, pro } = subscriptionPlans;
  const problem =
    account.balance > 0
      ? `This needs ${amount} credits and you have ${account.balance} left.`
      : "You're out of credits.";
  if (account.plan === "free") {
    return `${problem} Upgrade to Pro for ${pro.credits.toLocaleString("en-US")} credits a month, or wait for your ${free.credits} Free credits on ${formatDate(account.periodEnd!)}.`;
  }
  return account.periodEnd && account.periodEnd > Date.now()
    ? `${problem} New ones arrive on ${formatDate(account.periodEnd)}.`
    : `${problem} New ones arrive once your renewal is paid.`;
}

/** Throws what `chargeCredits` would, without taking anything. */
export async function requireCredits(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  amount: number,
): Promise<void> {
  refuseUnpaid(await currentAccount(ctx, workspaceId), amount);
}

function refuseUnpaid(
  account: Pick<Account, "plan" | "balance" | "periodEnd">,
  amount: number,
): void {
  const message = outOfCreditsMessage(account, amount);
  if (message) {
    throw new ConvexError({ code: "out_of_credits", message });
  }
}

/**
 * Takes credits or throws. Call it in the mutation that records the work, so
 * that work which cannot be paid for is never stored or started.
 */
export async function chargeCredits(
  ctx: MutationCtx,
  charge: {
    workspaceId: Id<"workspaces">;
    amount: number;
    /** Names the work being paid for; charged once however often it is sent. */
    key: string;
    description: string;
    runId?: Id<"runs">;
  },
): Promise<void> {
  if (await findEntry(ctx, `charge:${charge.key}`)) return;
  const { account } = await refreshCredits(ctx, charge.workspaceId);
  refuseUnpaid(account, charge.amount);
  await post(ctx, account, {
    kind: "charge",
    amount: -charge.amount,
    description: charge.description,
    key: `charge:${charge.key}`,
    runId: charge.runId,
  });
}

/** Gives back what `chargeCredits` took for `key`, once. */
export async function refundCredits(
  ctx: MutationCtx,
  key: string,
): Promise<void> {
  const charge = await findEntry(ctx, `charge:${key}`);
  if (!charge || (await findEntry(ctx, `refund:${key}`))) return;
  const { account } = await refreshCredits(ctx, charge.workspaceId);
  await post(ctx, account, {
    kind: "refund",
    amount: -charge.amount,
    description: `Refund: ${charge.description}`,
    key: `refund:${key}`,
    runId: charge.runId,
  });
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

const creditsValidator = v.object({
  plan: planValidator,
  balance: v.number(),
  /** What the current period started with. */
  allowance: v.number(),
  /** When the next credits arrive (ms), if known. */
  renewsAt: v.union(v.number(), v.null()),
  runCost: v.number(),
  /** Why the next run would be refused, or null if it can be paid for. */
  outOfCredits: v.union(v.string(), v.null()),
});

export type Credits = Infer<typeof creditsValidator>;

/** The account as it will be once it has moved to its current period. */
async function currentAccount(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  const { account, next } = await readAccount(ctx, workspaceId);
  if (!next && !account) throw new Error("Workspace has no credit account");
  return next
    ? {
        plan: next.period.plan,
        balance: next.credits,
        periodEnd: next.period.end,
      }
    : account!;
}

async function readCredits(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
): Promise<Credits> {
  const now = await currentAccount(ctx, workspaceId);
  return {
    plan: now.plan,
    balance: now.balance,
    allowance: subscriptionPlans[now.plan].credits,
    renewsAt: now.periodEnd,
    runCost: creditCosts.run,
    outOfCredits: outOfCreditsMessage(now, creditCosts.run),
  };
}

export const getCredits = query({
  args: {},
  returns: creditsValidator,
  handler: async (ctx) => {
    const { workspaceId } = await requireWorkspace(ctx);
    return await readCredits(ctx, workspaceId);
  },
});

export const getCreditsInternal = readAction({
  args: {},
  handler: (ctx, { workspaceId }): Promise<Credits> =>
    readCredits(ctx, workspaceId),
});

export const listRecentEntries = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("creditLedger"),
      createdAt: v.number(),
      amount: v.number(),
      balanceAfter: v.number(),
      description: v.string(),
    }),
  ),
  handler: async (ctx) => {
    const { workspaceId } = await requireWorkspace(ctx);
    const entries = await ctx.db
      .query("creditLedger")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
      .order("desc")
      .take(10);
    return entries.map((entry) => ({
      _id: entry._id,
      createdAt: entry._creationTime,
      amount: entry.amount,
      balanceAfter: entry.balanceAfter,
      description: entry.description,
    }));
  },
});
