import { mockModel } from "@convex-dev/agent";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { sigma } from "../convex/sigma";
import { creditCosts, freePlan } from "../src/config/subscription";
import { balance, setup, signIn, spendAll } from "./convex";
import { storeFile } from "./files"; // file-chat

// Sigma's side of the Confirm Gate: its tools, and what the chat does after a
// decision. The rules themselves are covered in actions.test.ts.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

type Test = ReturnType<typeof setup>;
type GatedTool =
  | "deleteFile" // file-chat
  | "createRun"
  | "retryRun"
  | "deleteRun";

async function world() {
  const t = setup();
  const alice = await signIn(t, "alice");
  const bob = await signIn(t, "bob");
  const threadId = await alice.as.mutation(api.sigma.createThread, {});
  // Failed runs of Alice's for retryRun and deleteRun to aim at.
  const addRun = () =>
    t.run((ctx) =>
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
  return {
    ...(await storeFile(t, alice, "notes.txt", "Existing file")), // file-chat
    t,
    alice,
    bob,
    threadId,
    runId: await addRun(),
    addRun,
  };
}

type World = Awaited<ReturnType<typeof world>>;

const inputs = (w: World) => ({
  deleteFile: { fileId: w.fileId }, // file-chat
  createRun: { instruction: "Written by Sigma" },
  retryRun: { runId: w.runId },
  deleteRun: { runId: w.runId },
});

const runs = (t: Test) => t.run((ctx) => ctx.db.query("runs").collect());

/** Everything a gated write could change. */
const appData = (t: Test) =>
  t.run(async (ctx) => ({
    runs: await ctx.db.query("runs").collect(),
    credits: await ctx.db.query("creditLedger").collect(),
    files: await ctx.db.query("files").collect(), // file-chat
  }));

/** Half of a tool: what the agent calls before and after an approval. */
async function callTool(
  w: World,
  toolName: GatedTool,
  step: "ask" | "execute",
  { userId = w.alice.userId, input = inputs(w)[toolName] as object } = {},
) {
  // The slice of the action context the gated tools use.
  const ctx = {
    userId,
    threadId: w.threadId,
    runQuery: w.t.query,
    runMutation: w.t.mutation,
  };
  // The agent attaches the context to a copy of the tool the same way.
  const tool = { ...sigma.options.tools![toolName], ctx };
  const options = { toolCallId: `call-${toolName}`, messages: [], context: {} };
  if (step === "execute") return await tool.execute!(input as never, options);
  if (typeof tool.needsApproval !== "function") throw new Error("Not gated");
  return await tool.needsApproval(input as never, options);
}

/** What Sigma does before asking the user: store a pending approval. */
async function requestApproval(w: World, toolName: GatedTool) {
  expect(await callTool(w, toolName, "ask")).toBe(true);
  const [approval] = await w.alice.as.query(api.sigma.listPendingApprovals, {
    threadId: w.threadId,
  });
  return approval._id;
}

const decide = (w: World, approvalId: Id<"approvals">, approve: boolean) =>
  w.alice.as.mutation(api.approvals.decide, { approvalId, approve });

const gated: GatedTool[] = [
  "deleteFile", // file-chat
  "createRun",
  "retryRun",
  "deleteRun",
];
const WAITING = "waiting for a person to approve it";
const DENIED = "The request was denied";
const refusal = (note: string) => ({
  ok: false,
  note: expect.stringContaining(note),
});

test.each(gated)("%s does nothing without an approval", async (toolName) => {
  const w = await world();
  const before = await appData(w.t);

  expect(await callTool(w, toolName, "execute")).toEqual(refusal(WAITING));
  expect(await appData(w.t)).toEqual(before);
});

test.each(gated)("%s does nothing while pending", async (toolName) => {
  const w = await world();
  const before = await appData(w.t);
  await requestApproval(w, toolName);

  expect(await callTool(w, toolName, "execute")).toEqual(refusal(WAITING));
  expect(await appData(w.t)).toEqual(before);
});

test.each(gated)("denying %s changes nothing", async (toolName) => {
  const w = await world();
  const before = await appData(w.t);
  const approvalId = await requestApproval(w, toolName);

  await decide(w, approvalId, false);
  await w.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await callTool(w, toolName, "execute")).toEqual(refusal(DENIED));

  // Approving afterwards must not revive a denied request.
  expect((await decide(w, approvalId, true)).status).toBe("denied");
  expect(await callTool(w, toolName, "execute")).toEqual(refusal(DENIED));
  expect(await appData(w.t)).toEqual(before);
});

test.each(gated)("%s runs once when approved", async (toolName) => {
  const w = await world();
  const approvalId = await requestApproval(w, toolName);

  expect((await decide(w, approvalId, true)).status).toBe("done");
  const after = await appData(w.t);
  // The tool reports what happened and does not do it again.
  const result = await callTool(w, toolName, "execute");
  expect(result).toEqual(await callTool(w, toolName, "execute"));
  await decide(w, approvalId, true);
  expect(await appData(w.t)).toEqual(after);
  expect(after.runs).toHaveLength(
    {
      deleteFile: 1, // file-chat
      createRun: 2,
      retryRun: 1,
      deleteRun: 0,
    }[toolName],
  );
  expect(after.files).toHaveLength(toolName === "deleteFile" ? 0 : 1); // file-chat
});

test("a tool cannot act for a user who does not own the thread", async () => {
  const w = await world();
  await decide(w, await requestApproval(w, "createRun"), true);
  // Being in the same workspace is not enough.
  await w.t.run((ctx) =>
    ctx.db.insert("workspaceMembers", {
      workspaceId: w.alice.workspaceId,
      userId: w.bob.userId,
    }),
  );

  await expect(
    callTool(w, "createRun", "execute", { userId: w.bob.userId }),
  ).rejects.toThrow("Thread not found");
});

test("Sigma cannot create a run without credits, and says why", async () => {
  const w = await world();
  const approvalId = await requestApproval(w, "createRun");
  await spendAll(w.t, w.alice.workspaceId);
  const before = await appData(w.t);

  expect(await decide(w, approvalId, true)).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("out of credits"),
  });
  expect(await callTool(w, "createRun", "execute")).toEqual(refusal("You're out of credits. Upgrade to Pro"));
  // And there is no point in asking for approval of the next one.
  expect(await callTool(w, "retryRun", "ask")).toBe(false);
  expect(await callTool(w, "retryRun", "execute")).toEqual(refusal("out of credits"));
  expect(await appData(w.t)).toEqual(before);
});

test("two decisions at once create and charge one run", async () => {
  const w = await world();
  const approvalId = await requestApproval(w, "createRun");

  await Promise.all([decide(w, approvalId, true), decide(w, approvalId, true)]);
  expect(await runs(w.t)).toHaveLength(2);
  expect(await balance(w.t, w.alice.workspaceId)).toBe(
    freePlan.credits - creditCosts.run,
  );
});

const chat = async (w: World) =>
  (
    await w.alice.as.query(api.sigma.listThreadMessages, {
      threadId: w.threadId,
      paginationOpts: { numItems: 50, cursor: null },
      streamArgs: undefined,
    })
  ).page;

test("with no AI key, a delete is proposed in the chat and approved outside it", async () => {
  const w = await world();
  await w.alice.as.action(api.sigma.sendMessage, {
    threadId: w.threadId,
    prompt: "delete my latest run",
  });
  expect(await runs(w.t)).toHaveLength(1);

  const [approval] = await w.alice.as.query(api.approvals.listPending, {});
  expect(approval).toMatchObject({
    action: "deleteRun",
    args: { runId: w.runId },
    summary: "Existing run",
  });
  await decide(w, approval._id, true);
  expect(await runs(w.t)).toHaveLength(0);
  expect((await chat(w)).at(-1)?.text).toBe("Run deleted.");
});

describe("with a model", () => {
  // The mock model streams with small delays.
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // convex-test cannot run the component's stream writes next to a tool's
    // mutations, so these tests stream without saving the pieces.
    const continueThread = sigma.continueThread.bind(sigma);
    vi.spyOn(sigma, "continueThread").mockImplementation(async (...args) => {
      const { thread } = await continueThread(...args);
      const streamText = thread.streamText.bind(thread);
      thread.streamText = (async (prompt: Parameters<typeof streamText>[0]) => {
        const result = await streamText(prompt);
        await result.consumeStream();
        return result;
      }) as typeof thread.streamText;
      return { thread };
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A model that proposes these deletes at once, then answers. */
  async function proposeDeletes(w: World, runIds: Id<"runs">[]) {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const model = mockModel({
      contentSteps: [
        runIds.map((runId, index) => ({
          type: "tool-call" as const,
          toolCallId: `call-${index}`,
          toolName: "deleteRun",
          input: JSON.stringify({ runId }),
        })),
        [{ type: "text", text: "All settled." }],
      ],
    });
    sigma.options.languageModel = model;
    await w.alice.as.action(api.sigma.sendMessage, {
      threadId: w.threadId,
      prompt: "Delete these runs",
    });
    const pending = await w.alice.as.query(api.approvals.listPending, {});
    const approvalFor = (runId: Id<"runs">) =>
      pending.find((approval) => approval.args.runId === runId)!._id;
    return {
      approvalFor,
      modelCalls: () =>
        (model as unknown as { doStreamCalls: unknown[] }).doStreamCalls.length,
    };
  }

  const settle = async (w: World) => {
    // Short of the 24 hours after which open requests expire.
    await vi.advanceTimersByTimeAsync(1000);
    await w.t.finishInProgressScheduledFunctions();
  };

  const toolStates = async (w: World) =>
    (await chat(w))
      .flatMap((message) => message.parts)
      .filter((part) => part.type === "tool-deleteRun")
      .map((part) => (part as { state: string }).state);

  test.each([
    { first: true, second: true },
    { first: true, second: false },
    { first: false, second: true },
    { first: false, second: false },
  ])(
    "two writes at once resume once both are decided ($first, $second)",
    async ({ first, second }) => {
      const w = await world();
      const other = await w.addRun();
      const { approvalFor, modelCalls } = await proposeDeletes(w, [
        w.runId,
        other,
      ]);
      expect(modelCalls()).toBe(1);

      await decide(w, approvalFor(w.runId), first);
      await settle(w);
      // The write is done, but the model waits for the other decision.
      expect(await runs(w.t)).toHaveLength(first ? 1 : 2);
      expect(modelCalls()).toBe(1);

      await decide(w, approvalFor(other), second);
      await settle(w);
      expect(modelCalls()).toBe(2);
      expect(await runs(w.t)).toHaveLength(2 - Number(first) - Number(second));
      expect(await toolStates(w)).toEqual(
        [first, second].map((approved) =>
          approved ? "output-available" : "output-denied",
        ),
      );
      expect((await chat(w)).at(-1)?.text).toContain("All settled.");
    },
  );

  test("an undecided write expires, and the conversation goes on", async () => {
    const w = await world();
    const other = await w.addRun();
    const { approvalFor, modelCalls } = await proposeDeletes(w, [
      w.runId,
      other,
    ]);
    await decide(w, approvalFor(w.runId), true);
    await w.t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(modelCalls()).toBe(2);
    expect(await toolStates(w)).toEqual(["output-available", "output-denied"]);
    expect(await runs(w.t)).toHaveLength(1);
  });

  test("a decision made while the model is still answering is not lost", async () => {
    const w = await world();
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const model = mockModel({
      contentSteps: [
        [
          {
            type: "tool-call",
            toolCallId: "call-0",
            toolName: "deleteRun",
            input: JSON.stringify({ runId: w.runId }),
          },
        ],
        [{ type: "text", text: "All settled." }],
      ],
    });
    sigma.options.languageModel = model;
    // Decide as soon as the request exists, before its message is saved.
    const tool = sigma.options.tools!.deleteRun;
    const ask = tool.needsApproval as (...args: unknown[]) => Promise<boolean>;
    tool.needsApproval = async function (this: unknown, ...args: unknown[]) {
      const asked = await ask.apply(this, args);
      const [approval] = await w.alice.as.query(api.approvals.listPending, {});
      if (approval) await decide(w, approval._id, true);
      return asked;
    };
    try {
      await w.alice.as.action(api.sigma.sendMessage, {
        threadId: w.threadId,
        prompt: "Delete it",
      });
    } finally {
      tool.needsApproval = ask as never;
    }
    await settle(w);
    expect(await runs(w.t)).toHaveLength(0);
    expect(await toolStates(w)).toEqual(["output-available"]);
    expect((await chat(w)).at(-1)?.text).toContain("All settled.");
  });

  test("a refused write is explained without asking", async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.delete(w.runId));
    await proposeDeletes(w, [w.runId]);

    expect(await w.alice.as.query(api.approvals.listPending, {})).toEqual([]);
    expect(
      (await chat(w))
        .flatMap((message) => message.parts)
        .find((part) => part.type === "tool-deleteRun"),
    ).toMatchObject({ output: { ok: false, note: "Run not found" } });
    const log = await w.t.run((ctx) => ctx.db.query("activity").collect());
    expect(log).toMatchObject([
      { result: "refused", reason: "Run not found", target: w.runId },
    ]);
  });
});
