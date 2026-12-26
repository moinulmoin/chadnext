import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import type { Outcome } from "../convex/actions";
import type { Actor } from "../convex/membership";
import {
  approvalExpiryHours,
  writeActions,
  type CallerKind,
  type WriteActionName,
} from "../src/config/actions";
import { creditCosts, freePlan } from "../src/config/subscription";
import { balance, connectAgent, setup, signIn, spendAll } from "./convex";
import { storeFile } from "./files"; // file-chat

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-15T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

const HOUR = 60 * 60 * 1000;
const NO_APPROVAL = "No approval covers this request.";

const callers: Record<CallerKind, Actor["caller"]> = {
  person: { kind: "person" },
  // `world` sets the thread and the connection.
  sigma: { kind: "sigma", threadId: "" },
  agent: { kind: "agent", name: "", connectionId: "" as Id<"agentConnections"> },
};
const kinds = Object.keys(callers) as CallerKind[];
const names = Object.keys(writeActions) as WriteActionName[];
const everyCall = names.flatMap((name) => kinds.map((kind) => ({ name, kind })));
/** Actions that make a new record have none to name in their arguments. */
const creates: WriteActionName[] = [
  "createRun",
  "addFile", // file-chat
];
const costsCredits = ({ name }: { name: WriteActionName }) =>
  name === "createRun" || name === "retryRun";
const everyAsk = everyCall.filter(
  ({ name, kind }) => writeActions[name].needsApproval[kind],
);

const functions = {
  createRun: internal.runs.createRunInternal,
  retryRun: internal.runs.retryRunInternal,
  deleteRun: internal.runs.deleteRunInternal,
  addFile: internal.files.addFileInternal, // file-chat
  deleteFile: internal.files.deleteFileInternal, // file-chat
};

async function world() {
  const t = setup();
  const alice = await signIn(t, "alice");
  const bob = await signIn(t, "bob");
  // sigma: start
  callers.sigma = {
    kind: "sigma",
    threadId: await alice.as.mutation(api.sigma.createThread, {}),
  };
  // sigma: end
  callers.agent = await connectAgent(t, alice, "Claude");
  const addRun = (workspaceId = alice.workspaceId) =>
    t.run((ctx) =>
      ctx.db.insert("runs", {
        workspaceId,
        userId: alice.userId,
        instruction: "SECRET existing instruction",
        output: "SECRET output",
        attempt: 1,
        status: "failed",
        tokensUsed: 0,
        costCents: 0,
        model: "mock",
        createdAt: Date.now(),
      }),
    );
  const runId = await addRun();
  const actor = (kind: CallerKind): Actor => ({
    workspaceId: alice.workspaceId,
    userId: alice.userId,
    caller: callers[kind],
  });
  // file-chat: start
  const addFile = () => storeFile(t, alice, "SECRET.txt", "SECRET text");
  const { fileId } = await addFile();
  const storageId = await t.run((ctx) => ctx.storage.store(new Blob(["SECRET"])));
  // file-chat: end
  const args: Record<WriteActionName, Record<string, unknown>> = {
    createRun: { instruction: "SECRET new instruction" },
    retryRun: { runId },
    deleteRun: { runId },
    addFile: { name: "SECRET new.txt", storageId }, // file-chat
    deleteFile: { fileId }, // file-chat
  };
  const argsOf = (name: WriteActionName) => args[name];
  const otherArgsOf = async (name: WriteActionName) => {
    if (name === "createRun") return { instruction: "Something else" };
    if (name === "addFile") return { name: "else.txt" }; // file-chat
    if (name === "deleteFile") return { fileId: (await addFile()).fileId }; // file-chat
    return { runId: await addRun() };
  };
  const call = (
    name: WriteActionName,
    who: CallerKind | Actor,
    extra: Record<string, unknown> = {},
  ): Promise<Outcome> =>
    t.mutation(
      functions[name] as typeof functions.createRun,
      {
        ...argsOf(name),
        ...(typeof who === "string" ? actor(who) : who),
        ...extra,
      } as never,
    );
  return {
    t,
    alice,
    bob,
    runId,
    addRun,
    argsOf,
    otherArgsOf,
    actor,
    call,
    /** Everything an action can change. */
    data: () =>
      t.run(async (ctx) => ({
        runs: await ctx.db.query("runs").collect(),
        credits: await ctx.db.query("creditLedger").collect(),
        files: await ctx.db.query("files").collect(), // file-chat
        passages: await ctx.db.query("filePassages").collect(), // file-chat
      })),
    log: () => t.run((ctx) => ctx.db.query("activity").collect()),
    approval: (id: Id<"approvals">) => t.run((ctx) => ctx.db.get(id)),
    ask: async (
      name: WriteActionName,
      kind: CallerKind,
      extra: Record<string, unknown> = {},
    ) => {
      const outcome = await call(name, kind, extra);
      if (outcome.status !== "needs_approval") {
        throw new Error(`Expected a request for approval: ${outcome.status}`);
      }
      return outcome.approvalId;
    },
    decide: (approvalId: Id<"approvals">, approve: boolean) =>
      alice.as.mutation(api.approvals.decide, { approvalId, approve }),
  };
}

// ---------------------------------------------------------------------------
// Who is asked
// ---------------------------------------------------------------------------

test("a person is never asked; Sigma and outside agents always are", () => {
  for (const { needsApproval } of Object.values(writeActions)) {
    expect(needsApproval).toEqual({ person: false, sigma: true, agent: true });
  }
});

test.each(names)("%s by a person runs at once and is logged", async (name) => {
  const w = await world();
  const before = await w.data();

  const outcome = await w.call(name, "person");
  expect(outcome.status).toBe("done");
  expect(await w.data()).not.toEqual(before);
  expect(await w.log()).toMatchObject([
    {
      ...w.actor("person"),
      action: name,
      result: "done",
      target: (outcome as { id: string }).id,
    },
  ]);
});

test.each(everyAsk)(
  "$name by $kind waits, changes nothing, then runs once",
  async ({ name, kind }) => {
    const w = await world();
    const before = await w.data();

    const approvalId = await w.ask(name, kind);
    expect(await w.data()).toEqual(before);
    expect(await w.approval(approvalId)).toMatchObject({
      ...w.actor(kind),
      action: name,
      status: "pending",
      args: w.argsOf(name),
    });

    expect((await w.decide(approvalId, true)).status).toBe("done");
    const after = await w.data();
    expect(after).not.toEqual(before);

    // Neither approving again nor sending the used approval runs it again.
    await w.decide(approvalId, true);
    expect(await w.call(name, kind, { approvalId })).toEqual({
      status: "refused",
      message: NO_APPROVAL,
    });
    expect(await w.data()).toEqual(after);
    expect((await w.log()).map((entry) => [entry.result, entry.caller])).toEqual(
      ["waiting", "done", "refused"].map((result) => [result, callers[kind]]),
    );
  },
);

// ---------------------------------------------------------------------------
// What an approval covers
// ---------------------------------------------------------------------------

describe.each(everyAsk)("an approval of $name by $kind", ({ name, kind }) => {
  /** As if a decision had just been made, and before the request has run. */
  async function approved() {
    const w = await world();
    const approvalId = await w.ask(name, kind);
    await w.t.run((ctx) => ctx.db.patch(approvalId, { status: "approved" }));
    return { ...w, approvalId, before: await w.data() };
  }

  test("runs the request it was given for", async () => {
    const w = await approved();
    const { approvalId } = w;
    expect((await w.call(name, kind, { approvalId })).status).toBe("done");
    expect(await w.data()).not.toEqual(w.before);
  });

  test("does not cover changed arguments", async () => {
    const w = await approved();
    const changed = await w.otherArgsOf(name);
    const before = await w.data();
    expect(
      await w.call(name, kind, { ...changed, approvalId: w.approvalId }),
    ).toMatchObject({ status: "refused", message: NO_APPROVAL });
    expect(await w.data()).toEqual(before);
    // Nor is the real one used up by the attempt.
    expect((await w.approval(w.approvalId))?.status).toBe("approved");
  });

  test("does not cover another action", async () => {
    const w = await approved();
    const other = name === "deleteRun" ? "retryRun" : "deleteRun";
    expect(
      await w.call(other, kind, { approvalId: w.approvalId }),
    ).toMatchObject({ status: "refused", message: NO_APPROVAL });
    expect(await w.data()).toEqual(w.before);
  });

  test("does not cover another caller, user or workspace", async () => {
    const w = await approved();
    const { approvalId } = w;
    // Bob joins, so that membership is not what stops him.
    await w.t.run((ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: w.alice.workspaceId,
        userId: w.bob.userId,
      }),
    );
    await w.t.run((ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: w.bob.workspaceId,
        userId: w.alice.userId,
      }),
    );
    const self = w.actor(kind);
    // An agent cannot call for anyone without a connection there.
    const callerIn = async (scope: Actor) => ({
      ...scope,
      caller:
        kind === "agent" ? await connectAgent(w.t, scope, "Claude") : self.caller,
    });
    const others: Actor[] = [
      { ...self, caller: await connectAgent(w.t, self, "Claude") },
      { ...self, caller: { kind: "sigma", threadId: "thread-2" } },
      await callerIn({ ...self, userId: w.bob.userId }),
      await callerIn({ ...self, workspaceId: w.bob.workspaceId }),
    ];
    for (const other of others) {
      expect(await w.call(name, other, { approvalId })).toMatchObject({
        status: "refused",
        message: NO_APPROVAL,
      });
    }
    expect(await w.data()).toEqual(w.before);
  });

  test("does not last", async () => {
    const w = await approved();
    vi.setSystemTime(Date.now() + approvalExpiryHours * HOUR);
    expect(
      await w.call(name, kind, { approvalId: w.approvalId }),
    ).toMatchObject({ status: "refused", message: NO_APPROVAL });
    expect(await w.data()).toEqual(w.before);
  });

  test("does not exist before it is given", async () => {
    const w = await world();
    const approvalId = await w.ask(name, kind);
    const before = await w.data();
    expect(await w.call(name, kind, { approvalId })).toMatchObject({
      status: "refused",
      message: NO_APPROVAL,
    });
    expect(await w.data()).toEqual(before);
  });
});

// ---------------------------------------------------------------------------
// Deciding
// ---------------------------------------------------------------------------

test.each(everyAsk)("denying $name by $kind is final", async ({ name, kind }) => {
  const w = await world();
  const before = await w.data();
  const approvalId = await w.ask(name, kind, { requestId: "r1" });

  expect((await w.decide(approvalId, false)).status).toBe("denied");
  expect((await w.decide(approvalId, true)).status).toBe("denied");
  expect(await w.call(name, kind, { requestId: "r1" })).toMatchObject({
    status: "refused",
    code: "denied",
  });
  expect(await w.call(name, kind, { approvalId })).toMatchObject({
    status: "refused",
  });
  expect(await w.data()).toEqual(before);
  expect((await w.log())[1]).toMatchObject({
    result: "denied",
    caller: callers[kind],
    approvalId,
  });
});

test.each(everyAsk)("$name by $kind expires", async ({ name, kind }) => {
  const w = await world();
  const before = await w.data();
  const late = await w.ask(name, kind, { requestId: "late" });
  // Approved after the deadline, before the scheduled expiry has run.
  vi.setSystemTime(Date.now() + approvalExpiryHours * HOUR);
  expect(
    await w.call(name, kind, { requestId: "late" }),
  ).toMatchObject({ status: "refused", code: "expired" });
  expect((await w.decide(late, true)).status).toBe("expired");

  // And one that nobody looked at.
  const forgotten = await w.ask(name, kind, { requestId: "forgotten" });
  await vi.advanceTimersByTimeAsync(approvalExpiryHours * HOUR);
  await w.t.finishInProgressScheduledFunctions();
  expect((await w.approval(forgotten))?.status).toBe("expired");
  expect((await w.decide(forgotten, true)).status).toBe("expired");

  expect(await w.data()).toEqual(before);
  expect((await w.log()).map((entry) => entry.result)).toEqual([
    "waiting",
    "expired",
    "waiting",
    "expired",
  ]);
});

test("a request can be approved until just before it expires", async () => {
  const w = await world();
  const approvalId = await w.ask("deleteRun", "agent");
  vi.setSystemTime(Date.now() + approvalExpiryHours * HOUR - 1);
  expect((await w.decide(approvalId, true)).status).toBe("done");
});

test("only the person a request was made for can see or decide it", async () => {
  const w = await world();
  const approvalId = await w.ask("deleteRun", "agent");
  const byBob = (approve: boolean) =>
    w.bob.as.mutation(api.approvals.decide, { approvalId, approve });

  for (const approve of [true, false]) {
    await expect(byBob(approve)).rejects.toThrow("Approval not found");
    await expect(
      w.t.mutation(api.approvals.decide, { approvalId, approve }),
    ).rejects.toThrow("Unauthorized");
  }
  expect(await w.bob.as.query(api.approvals.listPending, {})).toEqual([]);
  // Being in the same workspace does not change that.
  await w.t.run((ctx) =>
    ctx.db.insert("workspaceMembers", {
      workspaceId: w.alice.workspaceId,
      userId: w.bob.userId,
    }),
  );
  await expect(byBob(true)).rejects.toThrow("Approval not found");
  await w.t.run((ctx) =>
    ctx.db.patch(approvalId, { workspaceId: w.bob.workspaceId }),
  );
  expect(await w.bob.as.query(api.approvals.listPending, {})).toEqual([]);
  await w.t.run((ctx) =>
    ctx.db.patch(approvalId, { workspaceId: w.alice.workspaceId }),
  );
  expect((await w.approval(approvalId))?.status).toBe("pending");
  expect(await w.alice.as.query(api.approvals.listPending, {})).toHaveLength(1);
});

test("a person who left the workspace cannot approve into it", async () => {
  const w = await world();
  const approvalId = await w.ask("deleteRun", "agent");
  const before = await w.data();
  await w.t.run(async (ctx) => {
    for (const row of await ctx.db.query("workspaceMembers").collect()) {
      if (row.userId === w.alice.userId) await ctx.db.delete(row._id);
    }
  });
  await expect(w.decide(approvalId, true)).rejects.toThrow("Approval not found");
  expect(await w.data()).toEqual(before);
});

test("approving something no longer possible is refused, and shown", async () => {
  const w = await world();
  const approvalId = await w.ask("retryRun", "agent", { requestId: "r1" });
  await w.t.run((ctx) => ctx.db.patch(w.runId, { status: "succeeded" }));
  const before = await w.data();

  const reason = "Only failed runs can be retried.";
  expect(await w.decide(approvalId, true)).toMatchObject({
    status: "refused",
    reason,
  });
  expect(await w.call("retryRun", "agent", { requestId: "r1" })).toEqual({
    status: "refused",
    message: reason,
  });
  expect(await w.data()).toEqual(before);
  expect(await w.alice.as.query(api.approvals.listDecided, {})).toMatchObject([
    { status: "refused", reason },
  ]);
  expect((await w.log()).at(-1)).toMatchObject({ result: "refused", reason });
});

// ---------------------------------------------------------------------------
// Sending a request again
// ---------------------------------------------------------------------------

test("an outside agent waits, is approved, and collects the result", async () => {
  const w = await world();
  const send = () => w.call("createRun", "agent", { requestId: "r1" });

  const asked = await send();
  expect(await send()).toEqual(asked);
  expect(await w.alice.as.query(api.approvals.listPending, {})).toHaveLength(1);
  expect((await w.data()).runs).toHaveLength(1);

  await w.decide((asked as { approvalId: Id<"approvals"> }).approvalId, true);
  const { runs } = await w.data();
  expect(runs).toHaveLength(2);
  expect(await send()).toEqual({ status: "done", id: runs[1]._id });
  expect(await send()).toEqual({ status: "done", id: runs[1]._id });
  expect((await w.data()).runs).toHaveLength(2);
  expect(await balance(w.t, w.alice.workspaceId)).toBe(
    freePlan.credits - creditCosts.run,
  );
});

test("a request id cannot be moved to other arguments or used by others", async () => {
  const w = await world();
  const approvalId = await w.ask("deleteRun", "agent", { requestId: "r1" });
  await w.decide(approvalId, true);
  const other = await w.addRun();

  expect(
    await w.call("deleteRun", "agent", { requestId: "r1", runId: other }),
  ).toMatchObject({
    status: "refused",
    message: expect.stringContaining("already used"),
  });
  // Another agent's identical id is a request of its own, whatever its name.
  const namesake = await connectAgent(w.t, w.alice, "Claude");
  expect(
    (
      await w.call(
        "deleteRun",
        { ...w.actor("agent"), caller: namesake },
        { requestId: "r1", runId: other },
      )
    ).status,
  ).toBe("needs_approval");
  expect((await w.data()).runs).toHaveLength(1);
});

test("asking for the same thing twice without an id is one request", async () => {
  const w = await world();
  const first = await w.ask("deleteRun", "agent");
  expect(await w.ask("deleteRun", "agent")).toBe(first);
  expect(await w.ask("deleteRun", "agent", { runId: await w.addRun() })).not.toBe(
    first,
  );
  await w.decide(first, false);
  expect(await w.ask("deleteRun", "agent")).not.toBe(first);
});

test("a person repeating a request writes and logs once", async () => {
  const w = await world();
  const send = () => w.call("createRun", "person", { requestId: "r1" });
  const first = await send();
  expect(await send()).toEqual(first);
  expect((await w.data()).runs).toHaveLength(2);
  expect(await w.log()).toHaveLength(1);
});

// ---------------------------------------------------------------------------
// The other rules, for everyone
// ---------------------------------------------------------------------------

test.each(everyCall)("$name by $kind needs membership", async ({ name, kind }) => {
  const w = await world();
  const before = await w.data();
  await expect(
    w.call(name, { ...w.actor(kind), userId: w.bob.userId }),
  ).rejects.toThrow("Workspace not found");
  // Naming their own workspace does not reach a record in another one.
  if (!creates.includes(name)) {
    const [[idArg, id]] = Object.entries(w.argsOf(name));
    const own = {
      caller:
        kind === "agent"
          ? await connectAgent(w.t, w.bob, "Claude")
          : callers[kind],
      workspaceId: w.bob.workspaceId,
      userId: w.bob.userId,
    };
    for (const target of [id, "not-an-id"]) {
      expect(await w.call(name, own, { [idArg]: target })).toEqual({
        status: "refused",
        message: idArg === "runId" ? "Run not found" : "File not found",
      });
    }
    expect(await w.log()).toMatchObject([
      { ...own, result: "refused", target: id },
      { ...own, result: "refused", target: "not-an-id" },
    ]);
  }
  expect(await w.data()).toEqual(before);
});

/** Every way for an agent's connection not to be the one it claims. */
const lostConnections = {
  disconnected: (w: World) =>
    w.t.run((ctx) => ctx.db.delete(connectionOf(callers.agent))),
  "someone else's": async (w: World) => {
    callers.agent = await connectAgent(w.t, w.bob, "Claude");
  },
  "for another workspace": (w: World) =>
    w.t.run((ctx) =>
      ctx.db.patch(connectionOf(callers.agent), {
        workspaceId: w.bob.workspaceId,
      }),
    ),
};
type World = Awaited<ReturnType<typeof world>>;
const connectionOf = (caller: Actor["caller"]) =>
  (caller as { connectionId: Id<"agentConnections"> }).connectionId;

test.each(Object.entries(lostConnections))(
  "an agent whose connection is %s can do nothing",
  async (_, lose) => {
    const w = await world();
    await lose(w);
    const before = await w.data();
    for (const name of names) {
      await expect(w.call(name, "agent")).rejects.toThrow("not connected");
    }
    await expect(
      w.t.query(internal.runs.getRunInternal, {
        ...w.actor("agent"),
        runId: w.runId,
      }),
    ).rejects.toThrow("not connected");
    expect(await w.data()).toEqual(before);
  },
);

test.each(names)("%s is refused on a read-only connection", async (name) => {
  const w = await world();
  callers.agent = await connectAgent(w.t, w.alice, "Claude", "read");
  const before = await w.data();
  expect(await w.call(name, "agent")).toEqual({
    status: "refused",
    message: "This connection can only read.",
  });
  expect(await w.data()).toEqual(before);
  expect(await w.alice.as.query(api.approvals.listPending, {})).toEqual([]);
});

test.each(names)(
  "%s approved after its connection became read-only is refused for good",
  async (name) => {
    const w = await world();
    const approvalId = await w.ask(name, "agent", { requestId: "r1" });
    const setAccess = (access: "read" | "write") =>
      w.t.run((ctx) =>
        ctx.db.patch(connectionOf(callers.agent), { access }),
      );
    await setAccess("read");
    const before = await w.data();

    const reason = "This connection can only read.";
    expect(await w.decide(approvalId, true)).toMatchObject({
      status: "refused",
      reason,
    });
    await setAccess("write");
    expect(await w.call(name, "agent", { requestId: "r1", approvalId })).toEqual(
      { status: "refused", message: NO_APPROVAL },
    );
    expect(await w.call(name, "agent", { requestId: "r1" })).toEqual({
      status: "refused",
      message: reason,
    });
    expect(await w.data()).toEqual(before);
  },
);

test.each(kinds)("reads by %s need membership", async (kind) => {
  const w = await world();
  const outsider = { ...w.actor(kind), userId: w.bob.userId };
  const reads = (actor: Actor) => [
    w.t.query(internal.runs.getRunInternal, { ...actor, runId: w.runId }),
    w.t.query(internal.runs.listRecentInternal, { ...actor, limit: 5 }),
    w.t.query(internal.runs.getStatsInternal, actor),
    w.t.query(internal.credits.getCreditsInternal, actor),
    // file-chat: start
    w.t.query(internal.files.listFilesInternal, { ...actor, limit: 5 }),
    w.t.query(internal.files.searchFilesInternal, { ...actor, query: "secret" }),
    w.t.query(internal.files.readFileInternal, {
      ...actor,
      fileId: String(w.argsOf("deleteFile").fileId),
      from: 0,
    }),
    // file-chat: end
  ];
  for (const read of reads(outsider)) {
    await expect(read).rejects.toThrow("Workspace not found");
  }
  await Promise.all(reads(w.actor(kind)));
  expect(await w.log()).toEqual([]);
});

test.each(
  everyCall.filter(costsCredits),
)("$name by $kind needs credits", async ({ name, kind }) => {
  const w = await world();
  await spendAll(w.t, w.alice.workspaceId);
  const before = await w.data();
  expect(await w.call(name, kind)).toMatchObject({
    status: "refused",
    code: "out_of_credits",
  });
  expect(await w.data()).toEqual(before);
  expect(await w.alice.as.query(api.approvals.listPending, {})).toEqual([]);
  expect(await w.log()).toMatchObject([
    { result: "refused", reason: expect.stringContaining("out of credits") },
  ]);
});

test.each(everyAsk.filter(costsCredits))(
  "$name by $kind charges when approved, not when asked",
  async ({ name, kind }) => {
    const w = await world();
    const approvalId = await w.ask(name, kind);
    expect(await balance(w.t, w.alice.workspaceId)).toBe(freePlan.credits);
    await w.decide(approvalId, true);
    expect(await balance(w.t, w.alice.workspaceId)).toBe(
      freePlan.credits - creditCosts.run,
    );
  },
);

test("the hourly limit on new runs covers every caller", async () => {
  const w = await world();
  await w.t.run((ctx) =>
    ctx.db
      .query("creditAccounts")
      .first()
      .then((account) => ctx.db.patch(account!._id, { balance: 100 })),
  );
  for (let i = 0; i < 30; i++) {
    expect((await w.call("createRun", "person")).status).toBe("done");
  }
  for (const kind of kinds) {
    expect(await w.call("createRun", kind)).toMatchObject({
      status: "refused",
      message: expect.stringContaining("Too many runs"),
    });
  }
});

// ---------------------------------------------------------------------------
// The activity log
// ---------------------------------------------------------------------------

test("the activity log says who, what, on what and the result", async () => {
  const w = await world();
  await w.alice.as.mutation(api.runs.retryRun, { runId: w.runId });
  await w.decide(await w.ask("deleteRun", "agent"), false);
  await w.decide(await w.ask("deleteRun", "sigma"), true);
  await w.alice.as.mutation(api.runs.deleteRun, { runId: w.runId });

  const page = { paginationOpts: { numItems: 20, cursor: null } };
  const entries = (await w.alice.as.query(api.activity.list, page)).page;
  expect(
    entries
      .reverse()
      .map(({ caller, action, result, reason }) => [
        caller.kind,
        action,
        result,
        reason,
      ]),
  ).toEqual([
    ["person", "retryRun", "done", undefined],
    ["agent", "deleteRun", "waiting", undefined],
    ["agent", "deleteRun", "denied", undefined],
    ["sigma", "deleteRun", "waiting", undefined],
    ["sigma", "deleteRun", "done", undefined],
    ["person", "deleteRun", "refused", "Run not found"],
  ]);
  for (const entry of entries) {
    expect(entry).toMatchObject({ target: w.runId, userName: "alice" });
    expect(entry.at).toBeGreaterThan(0);
  }
  expect(entries[1].caller).toEqual(callers.agent);
  expect(entries[1].caller).toMatchObject({ kind: "agent", name: "Claude" });

  expect((await w.bob.as.query(api.activity.list, page)).page).toEqual([]);
  await expect(w.t.query(api.activity.list, page)).rejects.toThrow(
    "Unauthorized",
  );
});

test("the activity log names a record while it exists, in its workspace only", async () => {
  const w = await world();
  const page = { paginationOpts: { numItems: 20, cursor: null } };
  const names = async (who = w.alice) =>
    (await who.as.query(api.activity.list, page)).page.map(
      ({ targetName }) => targetName,
    );
  await w.bob.as.mutation(api.runs.deleteRun, { runId: w.runId });
  expect(await names(w.bob)).toEqual([undefined]);

  await w.alice.as.mutation(api.runs.retryRun, { runId: w.runId });
  expect(await names()).toEqual(["SECRET existing instruction"]);
  await w.alice.as.mutation(api.runs.deleteRun, { runId: w.runId });
  expect(await names()).toEqual([undefined, undefined]);
});

test.each(everyCall)(
  "the log of $name by $kind holds no prompt or output",
  async ({ name, kind }) => {
    const w = await world();
    const outcome = await w.call(name, kind);
    if (outcome.status === "needs_approval") {
      await w.decide(outcome.approvalId, true);
    }
    expect(JSON.stringify(await w.log())).not.toContain("SECRET");
  },
);

// ---------------------------------------------------------------------------
// Nothing goes around the rules
// ---------------------------------------------------------------------------

/**
 * Only mutations can write in Convex, so every one of them is either made with
 * `writeAction` or listed here with a reason. If this test sent you here: an
 * action a person, Sigma or an agent can take belongs in `writeAction` (see
 * "Add an action" in AGENTS.md), not in this list.
 */
const otherMutations = [
  // The website's way in; each only calls the action of the same name.
  "runs.createRun",
  "runs.retryRun",
  "runs.deleteRun",
  // file-chat: start
  // The website's way in, and storing the text of a file that was accepted.
  "files.deleteFile",
  "files.saveText",
  "files.failReading",
  // file-chat: end
  // Deciding on requests, and what the chat does afterwards.
  "approvals.decide",
  "approvals.expire",
  "sigma.approvalDecided", // sigma
  "sigma.answerDecidedCalls", // sigma
  // The run loop working through runs that were already paid for.
  "runs.setRunRunning",
  "runs.completeRun",
  "runs.failRun",
  "runs.reapStuckRuns",
  // Demo rows, only while a workspace has almost no runs.
  "seed.seedDemoRuns",
  // Sign-up, verified Polar events, and email to the person themselves.
  "auth.onCreate",
  "auth.onUpdate",
  "auth.onDelete",
  "billing.applyPolarEvent",
  "email.sendOtpEmail",
  "email.sendSubscriptionEmail",
  "email.sendWelcomeEmail",
  // connectors: start
  // A person connecting and disconnecting services, and Sigma's lookups, which
  // change nothing in the app (tests/connectors.test.tsx).
  "connectors.saveSignIn",
  "connectors.expireSignIn",
  "connectors.takeSignIn",
  "connectors.saveConnection",
  "connectors.failConnecting",
  "connectors.removeConnection",
  "connectors.claimConnection",
  "connectors.saveTokens",
  "connectors.releaseConnection",
  "connectors.saveTools",
  "connectors.finishLookup",
  // connectors: end
  // agent-access: start
  // A person connecting and disconnecting agents, and the limit on MCP calls.
  "connections.admit",
  "connections.settleRequest",
  "connections.addApiKey",
  "connections.disconnect",
  // agent-access: end
  // A person's own chats, memories and profile.
  "sigma.createThread", // sigma
  "sigma.stopStream", // sigma
  "sigma.deleteMemory", // sigma
  "sigma.recordMemoryInternal", // sigma
  "users.updateProfile",
  "users.generateUploadUrl",
];

test("every mutation applies the rules or is a known exception", async () => {
  const modules = import.meta.glob(
    ["../convex/*.ts", "!../convex/convex.config.ts", "!../convex/auth.config.ts"],
    { eager: true },
  ) as Record<string, Record<string, unknown>>;
  const found: string[] = [];
  const actions: string[] = [];
  for (const [path, module] of Object.entries(modules)) {
    for (const [name, value] of Object.entries(module)) {
      const fn = value as { isMutation?: boolean; writeAction?: string };
      if (!fn?.isMutation) continue;
      if (fn.writeAction) actions.push(fn.writeAction);
      else found.push(`${path.slice("../convex/".length, -3)}.${name}`);
    }
  }
  expect(found.sort()).toEqual([...otherMutations].sort());
  // Each action has exactly one function, and an entry that says who is asked.
  expect(actions.sort()).toEqual([...names].sort());
});
