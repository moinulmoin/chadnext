import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { sigma } from "../convex/sigma";
import { creditCosts, freePlan } from "../src/config/subscription";
import { balance, setup, signIn, spendAll } from "./convex";

// No AI key: Sigma takes the mock path, and nothing calls a model.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

type Test = ReturnType<typeof setup>;
type GatedTool = "createRun" | "retryRun" | "deleteRun";

async function world() {
  const t = setup();
  const alice = await signIn(t, "alice");
  const bob = await signIn(t, "bob");
  const threadId = await alice.as.mutation(api.sigma.createThread, {});
  // A failed run of Alice's for retryRun and deleteRun to aim at.
  const runId = await t.run((ctx) =>
    ctx.db.insert("runs", {
      workspaceId: alice.workspaceId,
      userId: alice.userId,
      instruction: "Existing run",
      attempt: 1,
      status: "failed",
      tokensUsed: 0,
      costCents: 0,
      model: "mock",
      createdAt: Date.now(),
    }),
  );
  return { t, alice, bob, threadId, runId };
}

type World = Awaited<ReturnType<typeof world>>;

const inputs = (runId: Id<"runs">) => ({
  createRun: { instruction: "Written by Sigma" },
  retryRun: { runId },
  deleteRun: { runId },
});

const runs = (t: Test) => t.run((ctx) => ctx.db.query("runs").collect());

/** Everything a gated write could change. */
const appData = (t: Test) =>
  t.run(async (ctx) => ({
    runs: await ctx.db.query("runs").collect(),
    credits: await ctx.db.query("creditLedger").collect(),
  }));

/** What Sigma does before asking the user: store a pending approval. */
const requestApproval = (
  w: World,
  toolName: GatedTool,
  userId = w.alice.userId,
) =>
  w.t.mutation(internal.sigma.recordPendingApproval, {
    userId,
    threadId: w.threadId,
    toolCallId: `mock-${toolName}`,
    toolName,
    args: JSON.stringify(inputs(w.runId)[toolName]),
  });

/** Calls a tool's own execute(), the way the agent does after approval. */
async function callTool(
  w: World,
  toolName: GatedTool,
  userId = w.alice.userId,
) {
  // The slice of the action context the gated tools use.
  const ctx = {
    userId,
    threadId: w.threadId,
    runQuery: w.t.query,
    runMutation: w.t.mutation,
    scheduler: { runAfter: async () => null },
  };
  // The agent attaches the context to a copy of the tool the same way.
  const tool = { ...sigma.options.tools![toolName], ctx };
  await tool.execute!(inputs(w.runId)[toolName] as never, {
    toolCallId: `mock-${toolName}`,
    messages: [],
    context: {},
  });
}

const gated: GatedTool[] = ["createRun", "retryRun", "deleteRun"];
const BLOCKED = "Blocked by the Confirm Gate";

test.each(gated)("%s does nothing without an approval", async (toolName) => {
  const w = await world();
  const before = await appData(w.t);

  await expect(callTool(w, toolName)).rejects.toThrow(BLOCKED);
  expect(await appData(w.t)).toEqual(before);
});

test.each(gated)("%s does nothing while pending", async (toolName) => {
  const w = await world();
  const approvalId = await requestApproval(w, toolName);
  const before = await appData(w.t);

  await expect(callTool(w, toolName)).rejects.toThrow(BLOCKED);
  await w.t.action(internal.sigma.executeApprovedTool, { approvalId });
  expect(await appData(w.t)).toEqual(before);
});

test.each(gated)("denying %s changes nothing", async (toolName) => {
  const w = await world();
  const approvalId = await requestApproval(w, toolName);
  const before = await appData(w.t);

  await w.alice.as.mutation(api.sigma.denyToolCall, {
    threadId: w.threadId,
    approvalId,
  });
  await w.t.finishAllScheduledFunctions(vi.runAllTimers);

  await expect(callTool(w, toolName)).rejects.toThrow(BLOCKED);
  await w.t.action(internal.sigma.executeApprovedTool, { approvalId });
  // Approving afterwards must not revive a denied request.
  await w.alice.as.mutation(api.sigma.approveToolCall, {
    threadId: w.threadId,
    approvalId,
  });
  await w.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await appData(w.t)).toEqual(before);
});

test("another user cannot approve or deny a request", async () => {
  const w = await world();
  const approvalId = await requestApproval(w, "createRun");
  const args = { threadId: w.threadId, approvalId };

  await expect(
    w.bob.as.mutation(api.sigma.approveToolCall, args),
  ).rejects.toThrow("Thread not found");
  await expect(
    w.bob.as.mutation(api.sigma.denyToolCall, args),
  ).rejects.toThrow("Thread not found");
  // Nor by naming a thread of their own.
  const own = await w.bob.as.mutation(api.sigma.createThread, {});
  await expect(
    w.bob.as.mutation(api.sigma.approveToolCall, {
      threadId: own,
      approvalId,
    }),
  ).rejects.toThrow("Approval not found");

  expect((await w.t.run((ctx) => ctx.db.get(approvalId)))?.status).toBe(
    "pending",
  );
});

test("a thread owner cannot decide another user's record", async () => {
  const w = await world();
  const approvalId = await requestApproval(w, "createRun", w.bob.userId);
  const args = { threadId: w.threadId, approvalId };

  await expect(
    w.alice.as.mutation(api.sigma.approveToolCall, args),
  ).rejects.toThrow("Approval not found");
  await expect(
    w.alice.as.mutation(api.sigma.denyToolCall, args),
  ).rejects.toThrow("Approval not found");
});

test("an approval only covers the user who owns it", async () => {
  const w = await world();
  const approvalId = await requestApproval(w, "createRun");
  await w.alice.as.mutation(api.sigma.approveToolCall, {
    threadId: w.threadId,
    approvalId,
  });

  await expect(callTool(w, "createRun", w.bob.userId)).rejects.toThrow(BLOCKED);
});

test("an approved request writes once and cannot be reused", async () => {
  const w = await world();
  const approvalId = await requestApproval(w, "createRun");

  await w.alice.as.mutation(api.sigma.approveToolCall, {
    threadId: w.threadId,
    approvalId,
  });
  await w.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await runs(w.t)).toHaveLength(2);

  await w.t.action(internal.sigma.executeApprovedTool, { approvalId });
  await expect(callTool(w, "createRun")).rejects.toThrow(BLOCKED);
  expect(await runs(w.t)).toHaveLength(2);
});

test("a tool call spends its approval", async () => {
  const w = await world();
  const approvalId = await requestApproval(w, "createRun");
  await w.t.run((ctx) => ctx.db.patch(approvalId, { status: "approved" }));

  await callTool(w, "createRun");
  await expect(callTool(w, "createRun")).rejects.toThrow(BLOCKED);
  await w.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await runs(w.t)).toHaveLength(2);
});

test("Sigma cannot create a run without credits, and says why", async () => {
  const w = await world();
  await spendAll(w.t, w.alice.workspaceId);
  const approvalId = await requestApproval(w, "createRun");
  const before = await appData(w.t);

  await w.alice.as.mutation(api.sigma.approveToolCall, {
    threadId: w.threadId,
    approvalId,
  });
  await w.t.finishAllScheduledFunctions(vi.runAllTimers);
  await expect(callTool(w, "createRun")).rejects.toThrow("out of credits");
  await expect(callTool(w, "retryRun")).rejects.toThrow(BLOCKED);
  expect(await appData(w.t)).toEqual(before);

  const messages = await w.alice.as.query(api.sigma.listThreadMessages, {
    threadId: w.threadId,
    paginationOpts: { numItems: 10, cursor: null },
    streamArgs: undefined,
  });
  expect(messages.page.map((message) => message.text).join()).toContain(
    "You're out of credits. Upgrade to Pro",
  );
});

test("the same tool call creates and charges one run", async () => {
  const w = await world();
  const approvalId = await requestApproval(w, "createRun");
  await w.t.run((ctx) => ctx.db.patch(approvalId, { status: "approved" }));

  // Two executions that both saw the approval before either spent it.
  await Promise.all([
    w.t.action(internal.sigma.executeApprovedTool, { approvalId }),
    w.t.action(internal.sigma.executeApprovedTool, { approvalId }),
  ]);
  await w.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await runs(w.t)).toHaveLength(2);
  expect(await balance(w.t, w.alice.workspaceId)).toBe(
    freePlan.credits - creditCosts.run,
  );
});
