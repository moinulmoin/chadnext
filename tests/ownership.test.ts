import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { doneId } from "../src/lib/utils";
import { setup, signIn } from "./convex";

// Keeps scheduled run processing from firing after a test has finished.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const firstPage = { paginationOpts: { numItems: 10, cursor: null } };

async function aliceWithFailedRun() {
  const t = setup();
  const alice = await signIn(t, "alice");
  const bob = await signIn(t, "bob");
  const runId = doneId(
    await alice.as.mutation(api.runs.createRun, {
      instruction: "Alice's private run",
    }),
  ) as Id<"runs">;
  // Failed, so that only ownership stands between bob and a retry.
  await t.run((ctx) => ctx.db.patch(runId, { status: "failed" }));
  const stored = () => t.run((ctx) => ctx.db.get(runId));
  return { alice, bob, runId, stored };
}

test("a user cannot read another user's runs", async () => {
  const { alice, bob, runId } = await aliceWithFailedRun();

  expect(await alice.as.query(api.runs.get, { runId })).not.toBeNull();
  expect(await bob.as.query(api.runs.get, { runId })).toBeNull();
  expect((await bob.as.query(api.runs.list, firstPage)).page).toEqual([]);
  expect((await bob.as.query(api.runs.getStats, {})).totalRuns).toBe(0);
});

test("a user cannot retry another user's run", async () => {
  const { bob, runId, stored } = await aliceWithFailedRun();
  const before = await stored();

  expect(await bob.as.mutation(api.runs.retryRun, { runId })).toEqual({
    status: "refused",
    message: "Run not found",
  });
  expect(await stored()).toEqual(before);
});

test("a user cannot delete another user's run", async () => {
  const { bob, runId, stored } = await aliceWithFailedRun();

  expect(await bob.as.mutation(api.runs.deleteRun, { runId })).toEqual({
    status: "refused",
    message: "Run not found",
  });
  expect(await stored()).not.toBeNull();
});

test("a user cannot process another user's run", async () => {
  const { alice, bob, stored } = await aliceWithFailedRun();
  const runId = doneId(
    await alice.as.mutation(api.runs.createRun, {
      instruction: "Still queued",
    }),
  ) as Id<"runs">;
  const queued = () => alice.as.query(api.runs.get, { runId });

  await expect(bob.as.action(api.runs.processRun, { runId })).rejects.toThrow(
    "Run not found",
  );
  expect((await queued())?.status).toBe("queued");
  expect(await stored()).not.toBeNull();
});
