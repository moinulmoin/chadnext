import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "../convex/_generated/api";
import { FREE_RUNS_PER_DAY } from "../convex/limits";
import { setup, signIn } from "./convex";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-15T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

const LIMIT_REACHED = "Free plan limited to";

async function userAtLimit() {
  const t = setup();
  const user = await signIn(t, "alice");
  const create = () =>
    user.as.mutation(api.runs.createRun, { instruction: "Do the thing" });
  const ids = [];
  for (let i = 0; i < FREE_RUNS_PER_DAY; i++) ids.push(await create());
  return { t, user, create, ids };
}

test("the free daily limit stops the next run", async () => {
  const { user, create } = await userAtLimit();

  await expect(create()).rejects.toThrow(LIMIT_REACHED);
  expect((await user.as.query(api.runs.getStats, {})).totalRuns).toBe(
    FREE_RUNS_PER_DAY,
  );
});

test("deleting a run does not give the allowance back", async () => {
  const { user, create, ids } = await userAtLimit();

  await user.as.mutation(api.runs.deleteRun, { runId: ids[0] });
  await expect(create()).rejects.toThrow(LIMIT_REACHED);
});

test("a retry counts against the limit", async () => {
  const { t, user, ids } = await userAtLimit();
  await t.run((ctx) => ctx.db.patch(ids[0], { status: "failed" }));

  await expect(
    user.as.mutation(api.runs.retryRun, { runId: ids[0] }),
  ).rejects.toThrow(LIMIT_REACHED);
});

test("the limit resets at 00:00 UTC", async () => {
  const { create } = await userAtLimit();

  vi.setSystemTime(new Date("2026-01-16T00:00:00Z"));
  await expect(create()).resolves.toBeDefined();
});
