import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import { writeActions, type WriteActionName } from "../src/config/actions";
import { connectorActions } from "../src/config/connectors"; // connectors

/** What is acting for the user. `sigma` acts within one conversation. */
export const callerValidator = v.union(
  v.object({ kind: v.literal("person") }),
  v.object({ kind: v.literal("sigma"), threadId: v.string() }),
  v.object({
    kind: v.literal("agent"),
    // The connection says which agent it is; names are not unique.
    connectionId: v.id("agentConnections"),
    name: v.string(),
  }),
);

/** A "read" connection cannot call an action that writes. */
export const agentAccessValidator = v.union(v.literal("read"), v.literal("write"));

const actionName = v.union(
  ...(Object.keys(writeActions) as WriteActionName[]).map((name) =>
    v.literal(name),
  ),
);

export const approvalStatus = v.union(
  v.literal("pending"),
  // Only while the request runs, inside the transaction that approved it.
  v.literal("approved"),
  v.literal("done"),
  // Approved, but no longer possible, such as when credits ran out.
  v.literal("refused"),
  v.literal("denied"),
  v.literal("expired"),
);

export const approvalFields = {
  workspaceId: v.id("workspaces"),
  userId: v.id("users"),
  caller: callerValidator,
  action: actionName,
  // The exact arguments that run when a person approves.
  args: v.record(v.string(), v.any()),
  summary: v.optional(v.string()),
  target: v.optional(v.string()),
  requestId: v.optional(v.string()),
  status: approvalStatus,
  expiresAt: v.number(),
  resultId: v.optional(v.string()),
  reason: v.optional(v.string()),
};

export const activityFields = {
  workspaceId: v.id("workspaces"),
  userId: v.id("users"),
  caller: callerValidator,
  action: v.union(
    actionName,
    ...Object.keys(connectorActions).map((name) => v.literal(name as keyof typeof connectorActions)), // connectors
  ),
  // The id of the record it was about.
  target: v.optional(v.string()),
  result: v.union(
    v.literal("done"),
    v.literal("waiting"),
    v.literal("denied"),
    v.literal("expired"),
    v.literal("refused"),
    v.literal("failed"), // connectors
  ),
  // Why it was refused.
  reason: v.optional(v.string()),
  requestId: v.optional(v.string()),
  approvalId: v.optional(v.id("approvals")),
};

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
    // Demo rows from seed.ts: never charged.
    isSeed: v.optional(v.boolean()),
  })
    .index("by_workspaceId", ["workspaceId"])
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

  // Requests that wait for a person, and what became of them
  // (convex/actions.ts asks, convex/approvals.ts decides).
  approvals: defineTable(approvalFields)
    .index("by_workspaceId_and_userId", ["workspaceId", "userId"])
    .index("by_workspaceId_and_userId_and_status", [
      "workspaceId",
      "userId",
      "status",
    ])
    .index("by_workspaceId_and_requestId", ["workspaceId", "requestId"]),

  // Who did what. Append-only, and never holds prompts or outputs.
  activity: defineTable(activityFields)
    .index("by_workspaceId", ["workspaceId"])
    .index("by_workspaceId_and_requestId", ["workspaceId", "requestId"]),

  // Outside agents and API keys that act for a user in one workspace. Deleting
  // the row disconnects it. Its tokens live, hashed, in the mcp component, where
  // this row's id is the "user" they belong to (convex/connections.ts).
  agentConnections: defineTable({
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    kind: v.union(v.literal("agent"), v.literal("apiKey")),
    // An agent chooses its own name.
    name: v.string(),
    access: agentAccessValidator,
  }).index("by_userId", ["userId"]),

  // file-chat: start
  // Files people uploaded. The file itself is in Convex storage; its text is in
  // `filePassages`, written once when the file has been read.
  files: defineTable({
    workspaceId: v.id("workspaces"),
    // Who uploaded it.
    userId: v.id("users"),
    name: v.string(),
    kind: v.union(v.literal("pdf"), v.literal("text"), v.literal("markdown")),
    size: v.number(),
    storageId: v.id("_storage"),
    status: v.union(
      v.literal("reading"),
      v.literal("ready"),
      v.literal("failed"),
    ),
    // Why it could not be read.
    errorMessage: v.optional(v.string()),
    // PDFs only: pages in all, and pages without any text, such as scans.
    pages: v.optional(v.number()),
    pagesWithoutText: v.optional(v.number()),
  }).index("by_workspaceId", ["workspaceId"]),

  filePassages: defineTable({
    workspaceId: v.id("workspaces"),
    fileId: v.id("files"),
    position: v.number(),
    text: v.string(),
    page: v.optional(v.number()),
  })
    .index("by_fileId_and_position", ["fileId", "position"])
    .searchIndex("search_text", {
      searchField: "text",
      filterFields: ["workspaceId"],
    }),
  // file-chat: end

  // connectors: start
  // Services a person has linked for Sigma to look things up in, one row per
  // person, workspace and service (convex/connectors.ts).
  connectors: defineTable({
    workspaceId: v.id("workspaces"),
    // Whose it is. Nobody else in the workspace can use it.
    userId: v.id("users"),
    // A key in src/config/connectors.ts.
    service: v.string(),
    status: v.union(
      v.literal("connected"),
      // The service no longer accepts it.
      v.literal("reconnect"),
      // Connecting did not work, so there is nothing to use.
      v.literal("failed"),
    ),
    // What went wrong last, in our words.
    problem: v.optional(v.string()),
    // Tokens and client, encrypted.
    sealed: v.optional(v.string()),
    expiresAt: v.optional(v.number()),
    // Set while one lookup gets new tokens for all of them.
    refreshingUntil: v.optional(v.number()),
    // JSON: how to call the lookups Sigma may use.
    tools: v.string(),
    toolsAt: v.number(),
    connectedAt: v.optional(v.number()),
    lastUsedAt: v.optional(v.number()),
  }).index("by_userId_and_workspaceId_and_service", [
    "userId",
    "workspaceId",
    "service",
  ]),

  // Sign-ins on their way through a service. Used once, within ten minutes.
  connectorSignIns: defineTable({
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    service: v.string(),
    stateHash: v.string(),
    sealed: v.string(),
  })
    .index("by_stateHash", ["stateHash"])
    .index("by_userId", ["userId"]),

  // How this app is known to services that let apps register themselves.
  connectorRegistrations: defineTable({
    service: v.string(),
    callbackUrl: v.string(),
    sealed: v.string(),
  }).index("by_service", ["service"]),
  // connectors: end

  // sigma: start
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
  // sigma: end
});
