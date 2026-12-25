import { generateText } from "ai";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";

import { creditCosts } from "../src/config/subscription";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireViewer, requireWorkspace } from "./access";
import { outcomeValidator, writeAction, type Outcome } from "./actions";
import {
  aiProvider,
  defaultModelId,
  resolveLanguageModel,
} from "./aiConfig";
import { chargeCredits, refundCredits } from "./credits";
import { isMember, readAction, type Actor } from "./membership";
import { limiter } from "./rateLimiter";

const MAX_INSTRUCTION_LENGTH = 2000;

const SYSTEM_PROMPT =
  "You are a helpful assistant embedded in a SaaS product. Produce a concise, well-structured markdown answer to the user's instruction.";

// Rough display-only blend across models; per-model pricing lands with the
// P4 billing wiring.
const ESTIMATED_COST_CENTS_PER_1K_TOKENS = 1;

const runValidator = v.object({
  _id: v.id("runs"),
  _creationTime: v.number(),
  workspaceId: v.id("workspaces"),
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
  attempt: v.number(),
  startedAt: v.optional(v.number()),
  isSeed: v.optional(v.boolean()),
});

const statsValidator = v.object({
  totalRuns: v.number(),
  runsToday: v.number(),
  tokensThisMonth: v.number(),
});

/** A run in this workspace. Sigma and agents can send anything as an id. */
async function requireRun(
  ctx: QueryCtx,
  { workspaceId, runId }: { workspaceId: Id<"workspaces">; runId: string },
) {
  const id = ctx.db.normalizeId("runs", runId);
  const run = id && (await ctx.db.get(id));
  if (!run || run.workspaceId !== workspaceId) {
    throw new ConvexError("Run not found");
  }
  return run;
}

const person = { kind: "person" } as const;

/**
 * The signed-in user in this run's workspace. When they may not see the run,
 * it is their own workspace, where the attempt is then refused and logged.
 */
async function viewerOfRun(ctx: QueryCtx, runId: Id<"runs">): Promise<Actor> {
  const { _id: userId } = await requireViewer(ctx);
  const run = await ctx.db.get(runId);
  const scope = run && { workspaceId: run.workspaceId, userId };
  return scope && (await isMember(ctx, scope))
    ? { ...scope, caller: person }
    : { ...(await requireWorkspace(ctx)), caller: person };
}

const chargeKey = (run: { _id: Id<"runs">; attempt: number }) =>
  `run:${run._id}:${run.attempt}`;

function startOfUtcDay(time = Date.now()): number {
  const now = new Date(time);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

function startOfUtcMonth(time = Date.now()): number {
  const now = new Date(time);
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function mockArtifact(instruction: string): string {
  return `# Mock Run

**You asked:**

> ${instruction}

This is deterministic mock output so the full run loop works with zero API keys. ChadNext runs in mock mode because no AI provider key is configured.

In real mode, the finished artifact would appear here: a concise, well-structured markdown answer produced by the configured model (Vercel AI Gateway → OpenAI → Anthropic priority). Everything else behaves identically in both modes — the status machine (queued → running → succeeded/failed), token and cost metering, the artifact viewer, retry, and credits.

Add \`VERCEL_AI_GATEWAY_API_KEY\` (or \`OPENAI_API_KEY\` / \`ANTHROPIC_API_KEY\`) to your deployment env to switch future runs to a real model.`;
}

export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(runValidator),
  handler: async (ctx, args) => {
    const { workspaceId } = await requireWorkspace(ctx);

    return await ctx.db
      .query("runs")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
      .order("desc")
      .paginate(args.paginationOpts);
  },
});

export const get = query({
  args: { runId: v.id("runs") },
  returns: v.union(runValidator, v.null()),
  handler: async (ctx, args): Promise<Doc<"runs"> | null> => {
    const { _id: userId } = await requireViewer(ctx);
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    const scope = { workspaceId: run.workspaceId, userId };
    if (!(await isMember(ctx, scope))) return null;
    return await ctx.runQuery(internal.runs.getRunInternal, {
      ...scope,
      caller: person,
      ...args,
    });
  },
});

export const getStats = query({
  args: {},
  returns: statsValidator,
  handler: async (ctx): Promise<Infer<typeof statsValidator>> => {
    return await ctx.runQuery(internal.runs.getStatsInternal, {
      ...(await requireWorkspace(ctx)),
      caller: person,
    });
  },
});

export const createRun = mutation({
  args: {
    instruction: v.string(),
    /** Any unique string; sending it again returns the same run. */
    requestId: v.optional(v.string()),
  },
  returns: outcomeValidator,
  handler: async (ctx, args): Promise<Outcome> => {
    return await ctx.runMutation(internal.runs.createRunInternal, {
      ...(await requireWorkspace(ctx)),
      caller: person,
      ...args,
    });
  },
});

export const retryRun = mutation({
  args: { runId: v.id("runs") },
  returns: outcomeValidator,
  handler: async (ctx, args): Promise<Outcome> => {
    const actor = await viewerOfRun(ctx, args.runId);
    return await ctx.runMutation(internal.runs.retryRunInternal, {
      ...actor,
      ...args,
    });
  },
});

export const deleteRun = mutation({
  args: { runId: v.id("runs") },
  returns: outcomeValidator,
  handler: async (ctx, args): Promise<Outcome> => {
    const actor = await viewerOfRun(ctx, args.runId);
    return await ctx.runMutation(internal.runs.deleteRunInternal, {
      ...actor,
      ...args,
    });
  },
});

/**
 * Shared run loop: claim the run (queued → running, compare-and-set), then
 * generate and persist the outcome. The loser of the claim (another
 * dispatcher already won) aborts BEFORE any LLM call, so double dispatch
 * never doubles spend; completeRun/failRun ignore non-running runs so the
 * reaper's terminal states can never be overwritten by a late finisher.
 */
async function runRunLoop(ctx: ActionCtx, runId: Id<"runs">): Promise<null> {
  const run = await ctx.runQuery(internal.runs.loadRun, { runId });
  if (!run || run.status !== "queued") {
    return null; // Deleted, or already claimed/finished — nothing to do.
  }

  const attempt: number | null = await ctx.runMutation(
    internal.runs.setRunRunning,
    { runId },
  );
  if (attempt === null) {
    return null; // Lost the claim race; the winner owns this run.
  }

  const provider = aiProvider();
  try {
    let output: string;
    let tokensUsed: number;
    let costCents = 0;

    if (provider === "mock") {
      output = mockArtifact(run.instruction);
      tokensUsed = estimateTokens(`${run.instruction} ${output}`);
    } else {
      const result = await generateText({
        model: resolveLanguageModel(provider, defaultModelId()),
        system: SYSTEM_PROMPT,
        prompt: run.instruction,
      });
      output = result.text;
      tokensUsed =
        result.usage?.totalTokens ??
        estimateTokens(`${run.instruction} ${output}`);
      costCents = Math.ceil(
        (tokensUsed / 1000) * ESTIMATED_COST_CENTS_PER_1K_TOKENS,
      );
    }

    await ctx.runMutation(internal.runs.completeRun, {
      runId,
      attempt,
      output,
      tokensUsed,
      costCents,
    });
  } catch (error) {
    await ctx.runMutation(internal.runs.failRun, {
      runId,
      attempt,
      errorMessage:
        error instanceof Error ? error.message : "Run processing failed.",
    });
  }

  return null;
}

/** UI path: a signed-in member fires processing for a run they can see. */
export const processRun = action({
  args: { runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const run: unknown = await ctx.runQuery(api.runs.get, args);
    if (!run) {
      throw new ConvexError("Run not found");
    }

    return await runRunLoop(ctx, args.runId);
  },
});

/**
 * Scheduler path (new and retried runs, the stuck-run reaper):
 * no viewer context — the run document itself identifies the owner, and the
 * claim in runRunLoop makes concurrent invocations safe.
 */
export const processRunInternal = internalAction({
  args: { runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args) => {
    return await runRunLoop(ctx, args.runId);
  },
});

// ---------------------------------------------------------------------------
// Actions: the website, Sigma and outside agents all call these. The rules are
// in convex/actions.ts.
// ---------------------------------------------------------------------------

export const getStatsInternal = readAction({
  args: {},
  handler: async (ctx, { workspaceId }): Promise<Infer<typeof statsValidator>> => {
    const runs = await ctx.db
      .query("runs")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
      .collect();

    const monthStart = startOfUtcMonth();
    const dayStart = startOfUtcDay();

    return {
      totalRuns: runs.length,
      runsToday: runs.filter((run) => run.createdAt >= dayStart).length,
      tokensThisMonth: runs
        .filter((run) => run.createdAt >= monthStart)
        .reduce((sum, run) => sum + run.tokensUsed, 0),
    };
  },
});

export const listRecentInternal = readAction({
  args: { limit: v.number() },
  handler: (ctx, { workspaceId, limit }): Promise<Doc<"runs">[]> =>
    ctx.db
      .query("runs")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
      .order("desc")
      .take(limit),
});

export const getRunInternal = readAction({
  args: { runId: v.string() },
  handler: (ctx, args): Promise<Doc<"runs">> => requireRun(ctx, args),
});

export const createRunInternal = writeAction({
  action: "createRun",
  args: { instruction: v.string() },
  credits: creditCosts.run,
  check: async (ctx, { workspaceId, instruction }) => {
    const length = instruction.trim().length;
    if (length < 1 || length > MAX_INSTRUCTION_LENGTH) {
      throw new ConvexError(
        `Instruction must be between 1 and ${MAX_INSTRUCTION_LENGTH} characters.`,
      );
    }
    // Abuse guard independent of credits (30/hour).
    const { ok } = await limiter.check(ctx, "runCreation", { key: workspaceId });
    if (!ok) {
      throw new ConvexError(
        "Too many runs created in the last hour — try again a bit later.",
      );
    }
  },
  write: async (ctx, { workspaceId, userId, ...args }) => {
    await limiter.limit(ctx, "runCreation", { key: workspaceId, throws: true });
    const instruction = args.instruction.trim();
    const runId = await ctx.db.insert("runs", {
      workspaceId,
      userId,
      instruction,
      status: "queued",
      tokensUsed: 0,
      costCents: 0,
      model: defaultModelId(),
      createdAt: Date.now(),
      attempt: 1,
    });
    await chargeCredits(ctx, {
      workspaceId,
      amount: creditCosts.run,
      key: chargeKey({ _id: runId, attempt: 1 }),
      description: `Run: ${instruction.slice(0, 80)}`,
      runId,
    });
    await ctx.scheduler.runAfter(0, internal.runs.processRunInternal, { runId });
    return runId;
  },
});

export const retryRunInternal = writeAction({
  action: "retryRun",
  args: { runId: v.string() },
  credits: creditCosts.run,
  target: ({ runId }) => runId,
  check: async (ctx, args) => {
    const run = await requireRun(ctx, args);
    if (run.status !== "failed") {
      throw new ConvexError("Only failed runs can be retried.");
    }
    return run;
  },
  describe: (run) => run.instruction,
  write: async (ctx, _args, run) => {
    // The failed attempt was refunded, so this one is charged like a new run.
    const attempt = run.attempt + 1;
    await chargeCredits(ctx, {
      workspaceId: run.workspaceId,
      amount: creditCosts.run,
      key: chargeKey({ _id: run._id, attempt }),
      description: `Retry: ${run.instruction.slice(0, 80)}`,
      runId: run._id,
    });
    await ctx.db.patch(run._id, {
      status: "queued",
      attempt,
      errorMessage: undefined,
    });
    await ctx.scheduler.runAfter(0, internal.runs.processRunInternal, {
      runId: run._id,
    });
    return run._id;
  },
});

/** Deleting a run does not give its credits back; only failing does. */
export const deleteRunInternal = writeAction({
  action: "deleteRun",
  args: { runId: v.string() },
  target: ({ runId }) => runId,
  check: requireRun,
  describe: (run) => run.instruction,
  write: async (ctx, _args, run) => {
    await ctx.db.delete(run._id);
    return run._id;
  },
});

/** For the run loop itself, which works for no user. */
export const loadRun = internalQuery({
  args: { runId: v.id("runs") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.runId);
  },
});

/**
 * Compare-and-set claim: transitions queued → running and returns the attempt
 * THIS caller won, or null. Losers must abort before any LLM work.
 */
export const setRunRunning = internalMutation({
  args: { runId: v.id("runs") },
  returns: v.union(v.number(), v.null()),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "queued") {
      return null;
    }
    await ctx.db.patch(args.runId, { status: "running", startedAt: Date.now() });
    return run.attempt;
  },
});

/**
 * Terminal-state guard: only the claimed ("running") attempt can finish. An
 * earlier attempt that finishes late must not settle a retry.
 */
export const completeRun = internalMutation({
  args: {
    runId: v.id("runs"),
    attempt: v.number(),
    output: v.string(),
    tokensUsed: v.number(),
    costCents: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "running" || run.attempt !== args.attempt) {
      return null; // E.g. the reaper already failed it; never overwrite.
    }
    await ctx.db.patch(args.runId, {
      status: "succeeded",
      output: args.output,
      tokensUsed: args.tokensUsed,
      costCents: args.costCents,
      errorMessage: undefined,
      completedAt: Date.now(),
    });
    return null;
  },
});

/** The only way a run becomes "failed": its credits go back with it. */
async function markFailed(
  ctx: MutationCtx,
  run: Doc<"runs">,
  errorMessage: string,
) {
  await ctx.db.patch(run._id, {
    status: "failed",
    errorMessage,
    completedAt: Date.now(),
  });
  await refundCredits(ctx, chargeKey(run));
}

/** Same guard as completeRun. */
export const failRun = internalMutation({
  args: { runId: v.id("runs"), attempt: v.number(), errorMessage: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (run && run.status === "running" && run.attempt === args.attempt) {
      await markFailed(ctx, run, args.errorMessage);
    }
    return null;
  },
});

/**
 * Stuck-run reaper, driven by the cron in convex/crons.ts. (a) Fails runs
 * whose action died mid-flight (running > 10 min) — the guarded
 * completeRun/failRun above make this safe even if the original action is
 * somehow still alive. (b) Re-dispatches queued runs older than 2 min so a
 * dropped client trigger or missed schedule self-heals.
 */
export const reapStuckRuns = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    const MINUTE = 60 * 1000;

    const staleRunning = await ctx.db
      .query("runs")
      .withIndex("by_status_and_createdAt", (q) =>
        q.eq("status", "running").lt("createdAt", now - 10 * MINUTE),
      )
      .collect();
    for (const run of staleRunning) {
      // A retried run can be old but only just started.
      if ((run.startedAt ?? run.createdAt) < now - 10 * MINUTE) {
        await markFailed(ctx, run, "Timed out");
      }
    }

    const staleQueued = await ctx.db
      .query("runs")
      .withIndex("by_status_and_createdAt", (q) =>
        q.eq("status", "queued").lt("createdAt", now - 2 * MINUTE),
      )
      .collect();
    for (const run of staleQueued) {
      await ctx.scheduler.runAfter(0, internal.runs.processRunInternal, {
        runId: run._id,
      });
    }

    return null;
  },
});
