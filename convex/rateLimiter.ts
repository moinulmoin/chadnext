import { HOUR, RateLimiter } from "@convex-dev/rate-limiter";
import { v } from "convex/values"; // sigma

import { subscriptionPlans, type PlanId } from "../src/config/subscription"; // sigma
import { components } from "./_generated/api";
import { query } from "./_generated/server"; // sigma
import { requireWorkspace } from "./access"; // sigma
import { workspacePlan } from "./credits"; // sigma

// sigma: start
export const SIGMA_CHAT_LIMITS = {
  free: subscriptionPlans.free.sigmaMessagesPerHour,
  pro: subscriptionPlans.pro.sigmaMessagesPerHour,
} as const;
// sigma: end

export const limiter = new RateLimiter(components.rateLimiter, {
  // Run creation abuse guard, independent of credits (credits.ts).
  runCreation: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 30,
  },
  fileUpload: { kind: "token bucket", rate: 200, period: HOUR }, // file-chat
  // sigma: start
  // Sigma assistant messages, branched by plan at send time (the rate
  // limiter's TS types don't allow per-call config overrides for named
  // limits, so each plan gets its own named bucket).
  sigmaChatFree: {
    kind: "token bucket",
    rate: SIGMA_CHAT_LIMITS.free,
    period: HOUR,
    capacity: SIGMA_CHAT_LIMITS.free,
  },
  sigmaChatPro: {
    kind: "token bucket",
    rate: SIGMA_CHAT_LIMITS.pro,
    period: HOUR,
    capacity: SIGMA_CHAT_LIMITS.pro,
  },
  // sigma: end
});

// sigma: start
export const SIGMA_CHAT_WINDOW_MS = HOUR;

/** The named rate-limit bucket for the caller's plan. */
export function sigmaChatLimitName(plan: PlanId) {
  return plan === "pro" ? "sigmaChatPro" : "sigmaChatFree";
}

/**
 * Sigma messages used this hour vs the caller's plan limit — powers the
 * usage meter on the billing page (cheap: one plan read + one getValue).
 */
export const getSigmaChatUsage = query({
  args: {},
  returns: v.object({
    used: v.number(),
    limit: v.number(),
  }),
  handler: async (ctx): Promise<{ used: number; limit: number }> => {
    const { workspaceId, userId } = await requireWorkspace(ctx);
    const plan = await workspacePlan(ctx, workspaceId);
    const limit = SIGMA_CHAT_LIMITS[plan];
    const status = await limiter.getValue(
      ctx,
      sigmaChatLimitName(plan),
      { key: userId },
    );
    // Token-bucket refills are fractional; report whole messages consumed.
    const used = Math.min(limit, Math.max(0, Math.ceil(limit - status.value)));
    return {
      used,
      limit,
    };
  },
});
// sigma: end
