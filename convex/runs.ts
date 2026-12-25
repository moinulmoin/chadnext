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
import {
  isMember,
  requireMember,
  requireViewer,
  requireWorkspace,
  scopeArgs,
  type Scope,
} from "./access";
import {
  aiProvider,
  defaultModelId,
  resolveLanguageModel,
} from "./aiConfig";
import { chargeCredits, refundCredits } from "./credits";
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
  requestId: v.optional(v.string()),
  isSeed: v.optional(v.boolean()),
});

const statsValidator = v.object({
  totalRuns: v.number(),
  runsToday: v.number(),
  tokensThisMonth: v.number(),
});

type RunScope = Scope & { runId: Id<"runs"> };

/** A run in this workspace, for a member of it. */
async function requireRun(ctx: QueryCtx, { runId, ...scope }: RunScope) {
  const run = await ctx.db.get(runId);
  if (
    !run ||
    run.workspaceId !== scope.workspaceId ||
    !(await isMember(ctx, scope))
  ) {
    throw new ConvexError("Run not found");
  }
  return run;
}

/** Where the signed-in user reaches this run, or null if they may not. */
async function viewerRunScope(
  ctx: QueryCtx,
  runId: Id<"runs">,
): Promise<RunScope | null> {
  const { _id: userId } = await requireViewer(ctx);
  const run = await ctx.db.get(runId);
  if (!run) return null;
  const scope = { workspaceId: run.workspaceId, userId };
  return (await isMember(ctx, scope)) ? { ...scope, runId } : null;
}

async function requireViewerRunScope(ctx: QueryCtx, runId: Id<"runs">) {
  const scope = await viewerRunScope(ctx, runId);
  if (!scope) {
    throw new ConvexError("Run not found");
  }
  return scope;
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
  handler: async (ctx, args) => {
    const scope = await viewerRunScope(ctx, args.runId);
    return scope && (await ctx.db.get(scope.runId));
  },
});

export const getStats = query({
  args: {},
  returns: statsValidator,
  handler: async (ctx): Promise<Infer<typeof statsValidator>> => {
    const scope = await requireWorkspace(ctx);
    return await ctx.runQuery(internal.runs.getStatsInternal, scope);
  },
});

export const createRun = mutation({
  args: {
    instruction: v.string(),
    /** Any unique string; sending it again returns the same run. */
    requestId: v.optional(v.string()),
  },
  returns: v.id("runs"),
  handler: async (ctx, args): Promise<Id<"runs">> => {
    const scope = await requireWorkspace(ctx);

    // Abuse guard independent of credits (30/hour).
    const status = await limiter.limit(ctx, "runCreation", {
      key: scope.workspaceId,
      throws: false,
    });
    if (!status.ok) {
      throw new ConvexError(
        "Too many runs created in the last hour — try again a bit later.",
      );
    }

    return await ctx.runMutation(internal.runs.createRunInternal, {
      ...scope,
      ...args,
    });
  },
});

export const retryRun = mutation({
  args: { runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const scope = await requireViewerRunScope(ctx, args.runId);
    return await ctx.runMutation(internal.runs.retryRunInternal, scope);
  },
});

export const deleteRun = mutation({
  args: { runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const scope = await requireViewerRunScope(ctx, args.runId);
    return await ctx.runMutation(internal.runs.deleteRunInternal, scope);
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
  const run = await ctx.runQuery(internal.runs.getRunInternal, { runId });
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
 * Scheduler path (Sigma's gated createRun/retryRun, the stuck-run reaper):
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

/**
 * Business logic below is owned by runs.ts and takes an explicit scope so
 * both the UI path (auth-derived) and the Sigma path (Confirm-Gate-approved,
 * scheduler-invoked) reuse it without duplication.
 */

export const getStatsInternal = internalQuery({
  args: scopeArgs,
  returns: statsValidator,
  handler: async (ctx, scope) => {
    await requireMember(ctx, scope);
    const runs = await ctx.db
      .query("runs")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", scope.workspaceId))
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

export const listRecentInternal = internalQuery({
  args: { ...scopeArgs, limit: v.number() },
  returns: v.array(runValidator),
  handler: async (ctx, { limit, ...scope }) => {
    await requireMember(ctx, scope);
    return await ctx.db
      .query("runs")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", scope.workspaceId))
      .order("desc")
      .take(limit);
  },
});

export const createRunInternal = internalMutation({
  args: {
    ...scopeArgs,
    instruction: v.string(),
    requestId: v.optional(v.string()),
  },
  returns: v.id("runs"),
  handler: async (ctx, { workspaceId, userId, requestId, ...args }) => {
    await requireMember(ctx, { workspaceId, userId });

    if (requestId !== undefined) {
      const existing = await ctx.db
        .query("runs")
        .withIndex("by_workspaceId_and_requestId", (q) =>
          q.eq("workspaceId", workspaceId).eq("requestId", requestId),
        )
        .unique();
      if (existing) return existing._id;
    }

    const instruction = args.instruction.trim();
    if (instruction.length < 1 || instruction.length > MAX_INSTRUCTION_LENGTH) {
      throw new ConvexError(
        `Instruction must be between 1 and ${MAX_INSTRUCTION_LENGTH} characters.`,
      );
    }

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
      requestId,
    });
    // Throws when there are not enough credits, which undoes the insert.
    await chargeCredits(ctx, {
      workspaceId,
      amount: creditCosts.run,
      key: chargeKey({ _id: runId, attempt: 1 }),
      description: `Run: ${instruction.slice(0, 80)}`,
      runId,
    });
    return runId;
  },
});

export const retryRunInternal = internalMutation({
  args: { ...scopeArgs, runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args);
    if (run.status !== "failed") {
      throw new ConvexError("Only failed runs can be retried.");
    }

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

    // Self-healing: schedule processing so the retry never sits queued
    // waiting for a client trigger or the reaper.
    await ctx.scheduler.runAfter(0, internal.runs.processRunInternal, {
      runId: run._id,
    });
    return null;
  },
});

/** Deleting a run does not give its credits back; only failing does. */
export const deleteRunInternal = internalMutation({
  args: { ...scopeArgs, runId: v.id("runs") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const run = await requireRun(ctx, args);
    await ctx.db.delete(run._id);
    return null;
  },
});

export const getRunInternal = internalQuery({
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
