import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { chargeCredits, refundCredits } from "../convex/credits";
import { doneId } from "../src/lib/utils";
import { creditCosts, freePlan } from "../src/config/subscription";
import { balance, setup, signIn, spendAll } from "./convex";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-15T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

const OUT_OF_CREDITS = "You're out of credits. Upgrade to Pro";
const FULL = freePlan.credits;
const COST = creditCosts.run;

async function world() {
  const t = setup();
  const alice = await signIn(t, "alice");
  // Refusals are returned, not thrown; `doneId` throws them.
  const create = async (requestId?: string) =>
    doneId(
      await alice.as.mutation(api.runs.createRun, {
        instruction: "Do the thing",
        requestId,
      }),
    ) as Id<"runs">;
  const retry = async (runId: Id<"runs">) =>
    doneId(await alice.as.mutation(api.runs.retryRun, { runId }));
  const start = (runId: Id<"runs">) =>
    t.mutation(internal.runs.setRunRunning, { runId });
  const fail = (runId: Id<"runs">, attempt = 1) =>
    t.mutation(internal.runs.failRun, { runId, attempt, errorMessage: "Boom" });
  const status = async (runId: Id<"runs">) =>
    (await t.run((ctx) => ctx.db.get(runId)))?.status;
  return {
    t,
    alice,
    create,
    retry,
    start,
    fail,
    status,
    balance: () => balance(t, alice.workspaceId),
    spendAll: (left?: number) => spendAll(t, alice.workspaceId, left),
    runs: () => t.run((ctx) => ctx.db.query("runs").collect()),
    scheduled: () =>
      t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect()),
  };
}

test("a run uses credits, and the ledger explains the balance", async () => {
  const w = await world();
  expect(await w.balance()).toBe(FULL);

  await w.create();
  expect(await w.balance()).toBe(FULL - COST);
  expect(await w.alice.as.query(api.credits.getCredits, {})).toMatchObject({
    plan: "free",
    balance: FULL - COST,
    allowance: FULL,
    outOfCredits: null,
  });
  const entries = await w.alice.as.query(api.credits.listRecentEntries, {});
  expect(entries.map((entry) => [entry.description, entry.amount])).toEqual([
    ["Run: Do the thing", -COST],
    ["Free plan credits", FULL],
  ]);
});

test("a run that cannot be paid for is refused before any work", async () => {
  const w = await world();
  await w.spendAll();

  await expect(w.create()).rejects.toThrow(OUT_OF_CREDITS);
  expect(await w.runs()).toEqual([]);
  expect(await w.scheduled()).toEqual([]);
  expect(await w.balance()).toBe(0);
  expect(
    (await w.alice.as.query(api.credits.getCredits, {})).outOfCredits,
  ).toContain("20 Free credits on February 1");
});

test("two requests at once cannot spend the same credit", async () => {
  const w = await world();
  await w.spendAll(COST);

  const results = await Promise.allSettled([w.create(), w.create()]);
  expect(results.map((result) => result.status).sort()).toEqual([
    "fulfilled",
    "rejected",
  ]);
  expect(await w.runs()).toHaveLength(1);
  expect(await w.balance()).toBe(0);
});

test("repeating a request creates and charges one run", async () => {
  const w = await world();

  const first = await w.create("request-1");
  expect(await w.create("request-1")).toBe(first);
  expect(await w.balance()).toBe(FULL - COST);
  expect(await w.create("request-2")).not.toBe(first);
});

test("a charge with the same key is taken, and given back, once", async () => {
  const w = await world();
  const charge = () =>
    w.t.run((ctx) =>
      chargeCredits(ctx, {
        workspaceId: w.alice.workspaceId,
        amount: 2,
        key: "same",
        description: "Something else that costs credits",
      }),
    );

  await charge();
  await charge();
  expect(await w.balance()).toBe(FULL - 2);

  await w.t.run((ctx) => refundCredits(ctx, "same"));
  await w.t.run((ctx) => refundCredits(ctx, "same"));
  expect(await w.balance()).toBe(FULL);
});

test("a failed run gives its credits back, once", async () => {
  const w = await world();
  const runId = await w.create();
  await w.start(runId);

  await w.fail(runId);
  await w.fail(runId);
  expect(await w.status(runId)).toBe("failed");
  expect(await w.balance()).toBe(FULL);
});

test("a run that times out gives its credits back", async () => {
  const w = await world();
  const runId = await w.create();
  await w.start(runId);

  vi.setSystemTime(new Date("2026-01-15T10:11:00Z"));
  await w.t.mutation(internal.runs.reapStuckRuns, {});
  await w.fail(runId);
  expect(await w.status(runId)).toBe("failed");
  expect(await w.balance()).toBe(FULL);
});

test("a run that succeeds, or is deleted, stays charged", async () => {
  const w = await world();
  const runId = await w.create();

  await w.alice.as.action(api.runs.processRun, { runId });
  await w.fail(runId);
  expect(await w.status(runId)).toBe("succeeded");
  await w.alice.as.mutation(api.runs.deleteRun, { runId });
  expect(await w.balance()).toBe(FULL - COST);
});

test("a retry is charged like a new run, and refunded if it fails", async () => {
  const w = await world();
  const runId = await w.create();
  await w.start(runId);
  await w.fail(runId);

  await w.retry(runId);
  await expect(w.retry(runId)).rejects.toThrow("Only failed runs");
  expect(await w.balance()).toBe(FULL - COST);

  await w.start(runId);
  await w.fail(runId, 2);
  expect(await w.balance()).toBe(FULL);

  await w.spendAll();
  await expect(w.retry(runId)).rejects.toThrow(OUT_OF_CREDITS);
  expect(await w.status(runId)).toBe("failed");
});

test("an attempt that reports late cannot settle the retry", async () => {
  const w = await world();
  const runId = await w.create();
  await w.start(runId);
  await w.fail(runId);
  // Long after the run was created, but the retry has only just started.
  vi.setSystemTime(new Date("2026-01-15T11:00:00Z"));
  await w.retry(runId);
  await w.start(runId);

  await w.fail(runId, 1);
  await w.t.mutation(internal.runs.reapStuckRuns, {});
  expect(await w.status(runId)).toBe("running");
  expect(await w.balance()).toBe(FULL - COST);
});

test("Free credits are granted once a month and do not add up", async () => {
  const w = await world();
  await w.spendAll(5);
  const shown = async () =>
    (await w.alice.as.query(api.credits.getCredits, {})).balance;

  vi.setSystemTime(new Date("2026-01-31T23:59:59Z"));
  expect(await shown()).toBe(5);

  vi.setSystemTime(new Date("2026-02-01T00:00:00Z"));
  expect(await shown()).toBe(FULL);
  await w.create();
  await w.create();
  expect(await w.balance()).toBe(FULL - 2 * COST);
});

test("a refund survives the change of month", async () => {
  const w = await world();
  const runId = await w.create();
  await w.start(runId);

  vi.setSystemTime(new Date("2026-02-01T00:00:00Z"));
  await w.fail(runId);
  expect(await w.balance()).toBe(FULL + COST);
});
