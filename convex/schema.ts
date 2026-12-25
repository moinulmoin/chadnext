import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  users: defineTable({
    name: v.string(),
    email: v.string(),
    emailVerified: v.boolean(),
    picture: v.optional(v.string()),
    stripeCustomerId: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_email", ["email"]),

  // Every record below belongs to a workspace. Who may touch one is decided by
  // membership, in convex/access.ts.
  workspaces: defineTable({
    name: v.string(),
    // Set on the workspace a user gets at sign-up.
    personalUserId: v.optional(v.id("users")),
  }).index("by_personalUserId", ["personalUserId"]),

  workspaceMembers: defineTable({
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
  })
    .index("by_workspaceId_and_userId", ["workspaceId", "userId"])
    .index("by_userId", ["userId"]),

  runs: defineTable({
    workspaceId: v.id("workspaces"),
    // Who started it.
    userId: v.id("users"),
    instruction: v.string(),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("succeeded"),
      v.literal("failed"),
    ),
    output: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    tokensUsed: v.number(),
    costCents: v.number(),
    model: v.string(),
    createdAt: v.number(),
    completedAt: v.optional(v.number()),
    // 1, then one more per retry. Each attempt is charged on its own.
    attempt: v.number(),
    startedAt: v.optional(v.number()),
    // Sent by the caller so that repeating a create returns the same run.
    requestId: v.optional(v.string()),
    // Demo rows from seed.ts: never charged.
    isSeed: v.optional(v.boolean()),
  })
    .index("by_workspaceId", ["workspaceId"])
    .index("by_workspaceId_and_requestId", ["workspaceId", "requestId"])
    // Stuck-run reaper (crons.ts): global scan by status + age.
    .index("by_status_and_createdAt", ["status", "createdAt"]),

  // One row per workspace: its balance and the period the credits are for.
  // Only convex/credits.ts writes this table and the ledger.
  creditAccounts: defineTable({
    workspaceId: v.id("workspaces"),
    balance: v.number(),
    plan: v.union(v.literal("free"), v.literal("pro")),
    periodKey: v.string(),
    periodStart: v.number(),
    periodEnd: v.union(v.number(), v.null()),
  }).index("by_workspaceId", ["workspaceId"]),

  // Every change to a balance. Append-only: the balance is the sum of `amount`.
  creditLedger: defineTable({
    workspaceId: v.id("workspaces"),
    kind: v.union(
      v.literal("grant"),
      v.literal("charge"),
      v.literal("refund"),
      v.literal("expire"),
    ),
    amount: v.number(), // Negative when credits leave.
    balanceAfter: v.number(),
    description: v.string(),
    // Unique; makes grants, charges and refunds safe to repeat.
    key: v.optional(v.string()),
    runId: v.optional(v.id("runs")),
  })
    .index("by_workspaceId", ["workspaceId"])
    .index("by_key", ["key"]),

  // The latest state of each Polar subscription. Only verified webhooks write
  // it (convex/billing.ts applyPolarEvent).
  subscriptions: defineTable({
    workspaceId: v.id("workspaces"),
    polarSubscriptionId: v.string(),
    productId: v.string(),
    status: v.string(),
    currentPeriodStart: v.number(),
    currentPeriodEnd: v.union(v.number(), v.null()),
    cancelAtPeriodEnd: v.boolean(),
    // Start of the latest period that has been paid for.
    paidPeriodStart: v.optional(v.number()),
    // Polar's time of the event this state came from.
    updatedAt: v.number(),
  })
    .index("by_workspaceId", ["workspaceId"])
    .index("by_polarSubscriptionId", ["polarSubscriptionId"]),

  // Polar events already applied, so that a repeated delivery does nothing.
  billingEvents: defineTable({
    workspaceId: v.id("workspaces"),
    eventId: v.string(),
    type: v.string(),
  }).index("by_eventId", ["eventId"]),

  // Confirm Gate records for Sigma's gated tools. A gated write is only
  // executed when a matching record here is "approved" by the owning user;
  // denial leaves zero data side-effects (only this record + chat messages).
  // Successful execution flips "approved" → "consumed" so a record can never
  // replay.
  approvals: defineTable({
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    threadId: v.string(),
    toolCallId: v.string(),
    toolName: v.string(),
    args: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("denied"),
      v.literal("consumed"),
    ),
    createdAt: v.number(),
    decidedAt: v.optional(v.number()),
  })
    .index("by_workspaceId", ["workspaceId"])
    .index("by_thread", ["threadId"])
    .index("by_toolCallId", ["toolCallId"]),

  // Sigma's threads live in the agent component, which only knows their user.
  sigmaThreads: defineTable({
    threadId: v.string(),
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
  }).index("by_threadId", ["threadId"]),

  // "What Sigma knows" — simple per-user facts (name/preferences style).
  sigmaMemories: defineTable({
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    content: v.string(),
    createdAt: v.number(),
  }).index("by_workspaceId_and_userId", ["workspaceId", "userId"]),
});
