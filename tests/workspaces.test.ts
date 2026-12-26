import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { doneId } from "../src/lib/utils";
import { freePlan } from "../src/config/subscription";
import { balance, setup, signIn } from "./convex";

// Keeps scheduled run processing from firing after a test has finished.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const firstPage = { paginationOpts: { numItems: 10, cursor: null } };

test("signing up creates one personal workspace with Free credits", async () => {
  const t = setup();
  const user = {
    _id: "auth-user",
    name: "Alice",
    email: "alice@example.com",
    emailVerified: true,
  };
  // What better-auth's component calls when a user is created or changed.
  await t.mutation(internal.auth.onCreate, { model: "user", doc: user });
  await t.mutation(internal.auth.onUpdate, {
    model: "user",
    oldDoc: user,
    newDoc: { ...user, name: "Alice B" },
  });

  const { users, workspaces, members } = await t.run(async (ctx) => ({
    users: await ctx.db.query("users").collect(),
    workspaces: await ctx.db.query("workspaces").collect(),
    members: await ctx.db.query("workspaceMembers").collect(),
  }));
  expect(users).toHaveLength(1);
  expect(workspaces).toMatchObject([{ personalUserId: users[0]._id }]);
  expect(members).toMatchObject([
    { userId: users[0]._id, workspaceId: workspaces[0]._id },
  ]);
  expect(await balance(t, workspaces[0]._id)).toBe(freePlan.credits);
});

async function twoWorkspaces() {
  const t = setup();
  const alice = await signIn(t, "alice");
  const bob = await signIn(t, "bob");
  const runId = doneId(
    await alice.as.mutation(api.runs.createRun, {
      instruction: "Alice's private run",
    }),
  ) as Id<"runs">;
  return { t, alice, bob, runId };
}

test("membership, not authorship, gives access to a run", async () => {
  const { t, alice, bob, runId } = await twoWorkspaces();
  expect(await bob.as.query(api.runs.get, { runId })).toBeNull();

  await t.run((ctx) =>
    ctx.db.insert("workspaceMembers", {
      workspaceId: alice.workspaceId,
      userId: bob.userId,
    }),
  );
  expect(await bob.as.query(api.runs.get, { runId })).not.toBeNull();

  await t.run(async (ctx) => {
    const membership = await ctx.db
      .query("workspaceMembers")
      .withIndex("by_workspaceId_and_userId", (q) =>
        q.eq("workspaceId", alice.workspaceId).eq("userId", alice.userId),
      )
      .unique();
    await ctx.db.delete(membership!._id);
  });
  expect(await alice.as.query(api.runs.get, { runId })).toBeNull();
  await expect(
    alice.as.mutation(api.runs.deleteRun, { runId }),
  ).rejects.toThrow("Workspace not found");
  await expect(alice.as.query(api.runs.list, firstPage)).rejects.toThrow(
    "Workspace not found",
  );
});

test("credits and their history stay inside the workspace", async () => {
  const { bob } = await twoWorkspaces();

  expect((await bob.as.query(api.credits.getCredits, {})).balance).toBe(
    freePlan.credits,
  );
  const entries = await bob.as.query(api.credits.listRecentEntries, {});
  expect(entries.map((entry) => entry.description)).toEqual([
    "Free plan credits",
  ]);
});

test("internal functions refuse a workspace the user is not in", async () => {
  const { t, alice, bob, runId } = await twoWorkspaces();
  const caller = { kind: "person" } as const;
  const scope = {
    workspaceId: alice.workspaceId,
    userId: bob.userId,
    caller,
  };

  await expect(
    t.mutation(internal.runs.createRunInternal, { ...scope, instruction: "x" }),
  ).rejects.toThrow("Workspace not found");
  for (const mutation of [
    internal.runs.retryRunInternal,
    internal.runs.deleteRunInternal,
  ]) {
    await expect(t.mutation(mutation, { ...scope, runId })).rejects.toThrow(
      "Workspace not found",
    );
    // Nor does naming their own workspace reach a run in another one.
    expect(
      await t.mutation(mutation, {
        workspaceId: bob.workspaceId,
        userId: bob.userId,
        caller,
        runId,
      }),
    ).toEqual({ status: "refused", message: "Run not found" });
  }
  await expect(
    t.query(internal.runs.getRunInternal, { ...scope, runId }),
  ).rejects.toThrow("Workspace not found");
  await expect(
    t.query(internal.runs.getStatsInternal, scope),
  ).rejects.toThrow("Workspace not found");
  await expect(
    t.query(internal.runs.listRecentInternal, { ...scope, limit: 5 }),
  ).rejects.toThrow("Workspace not found");
  await expect(
    t.query(internal.credits.getCreditsInternal, scope),
  ).rejects.toThrow("Workspace not found");
  expect(await balance(t, alice.workspaceId)).toBe(freePlan.credits - 1);
});

// sigma: start
test("Sigma's threads, approvals and memories need membership too", async () => {
  const { t, alice, bob } = await twoWorkspaces();
  const threadId = await alice.as.mutation(api.sigma.createThread, {});
  await alice.as.action(api.sigma.sendMessage, {
    threadId,
    prompt: "my name is Alice",
  });
  const [memory] = await alice.as.query(api.sigma.listMemories, {});

  await expect(
    bob.as.query(api.sigma.listPendingApprovals, { threadId }),
  ).rejects.toThrow("Thread not found");
  await expect(
    bob.as.action(api.sigma.sendMessage, { threadId, prompt: "show runs" }),
  ).rejects.toThrow("Thread not found");
  expect(await bob.as.query(api.sigma.listMemories, {})).toEqual([]);
  await expect(
    bob.as.mutation(api.sigma.deleteMemory, { memoryId: memory._id }),
  ).rejects.toThrow("Memory not found");

  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("workspaceMembers").collect()) {
      if (row.userId === alice.userId) await ctx.db.delete(row._id);
    }
  });
  await expect(
    alice.as.query(api.sigma.listPendingApprovals, { threadId }),
  ).rejects.toThrow("Thread not found");
});
// sigma: end
