import type { RegisteredMutation } from "convex/server";
import {
  compareValues,
  ConvexError,
  type Infer,
  type ObjectType,
  type PropertyValidators,
  v,
} from "convex/values";

import {
  approvalExpiryHours,
  writeActions,
  type WriteActionName,
} from "../src/config/actions";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalMutation,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireCredits } from "./credits";
import {
  actorArgs,
  requireCaller,
  type Actor,
  type Scope,
} from "./membership";

/**
 * How an action that writes is made. Each one is a single internal function,
 * and everyone calls that same function: the website, Sigma and outside agents.
 * The rules are applied here, inside it, so no caller can leave one out:
 * membership, credits, approval and the activity log.
 *
 * See deleteRunInternal in convex/runs.ts. Reads use `readAction` (membership.ts).
 */

export const outcomeValidator = v.union(
  // `id` is the record the action wrote.
  v.object({ status: v.literal("done"), id: v.string() }),
  v.object({
    status: v.literal("needs_approval"),
    approvalId: v.id("approvals"),
    message: v.string(),
  }),
  v.object({
    status: v.literal("refused"),
    message: v.string(),
    code: v.optional(v.string()),
  }),
);

/**
 * What a write returns. A refusal is returned and not thrown, because throwing
 * would also undo its entry in the activity log.
 */
export type Outcome = Infer<typeof outcomeValidator>;

const requestArgs = {
  ...actorArgs,
  /** Any string unique to this request; sending it again never writes twice. */
  requestId: v.optional(v.string()),
  /** Set by approvals.decide when it runs what was approved. */
  approvalId: v.optional(v.id("approvals")),
};

type Request = Actor & { requestId?: string; approvalId?: Id<"approvals"> };

export function writeAction<Args extends PropertyValidators, State>(spec: {
  /** Its entry in src/config/actions.ts, which says who needs approval. */
  action: WriteActionName;
  args: Args;
  /** The credits `write` will charge. */
  credits?: number;
  /** The record the request is about, for the activity log. */
  target?: (args: ObjectType<Args>) => string;
  /** Throw a ConvexError to refuse. Runs before asking and before writing. */
  check: (ctx: QueryCtx, args: Scope & ObjectType<Args>) => Promise<State>;
  /** Tells the person approving what an id in the arguments stands for. */
  describe?: (state: State) => string;
  /** Does the work and returns the id of the record it wrote. */
  write: (
    ctx: MutationCtx,
    args: Scope & ObjectType<Args>,
    state: State,
  ) => Promise<string>;
}): RegisteredMutation<
  "internal",
  Request & ObjectType<Args>,
  Promise<Outcome>
> {
  const { action } = spec;
  const registered = internalMutation({
    args: { ...spec.args, ...requestArgs },
    returns: outcomeValidator,
    handler: async (ctx, call): Promise<Outcome> => {
      const { workspaceId, userId, caller, requestId, approvalId, ...rest } =
        call as unknown as Request & Record<string, unknown>;
      const args = rest as ObjectType<Args>;
      const actor: Actor = { workspaceId, userId, caller };
      const entry = {
        ...actor,
        action,
        requestId,
        approvalId,
        target: spec.target?.(args).slice(0, 64),
      };

      // Not logged: the log belongs to a workspace they are not in.
      await requireCaller(ctx, actor);

      const approval = approvalId ? await ctx.db.get(approvalId) : null;
      const approved =
        approval !== null && covers(approval, actor, action, args);

      const refuse = async (refusal: Refusal): Promise<Outcome> => {
        if (approved) {
          await ctx.db.patch(approval._id, {
            status: "refused",
            reason: refusal.message,
          });
        }
        await logRefusal(ctx, { ...entry, reason: refusal.message });
        return { status: "refused", ...refusal };
      };

      if (caller.kind === "agent") {
        const connection = await ctx.db.get(caller.connectionId);
        if (connection?.access !== "write") {
          return await refuse({ message: "This connection can only read." });
        }
      }

      if (approvalId) {
        if (!approved) {
          return await refuse({ message: "No approval covers this request." });
        }
      } else if (requestId) {
        const earlier = await earlierOutcome(ctx, actor, action, args, requestId);
        if (earlier === "different") {
          return await refuse({
            message: "This request id was already used for something else.",
          });
        }
        if (earlier) return earlier;
      }

      const scope = { workspaceId, userId, ...args };
      let state: State;
      try {
        state = await spec.check(ctx, scope);
        if (spec.credits) await requireCredits(ctx, workspaceId, spec.credits);
      } catch (error) {
        if (!(error instanceof ConvexError)) throw error;
        return await refuse(toRefusal(error));
      }

      if (!approved && writeActions[action].needsApproval[caller.kind]) {
        return await askForApproval(ctx, entry, args, spec.describe?.(state));
      }

      const id = await spec.write(ctx, scope, state);
      if (approved) {
        await ctx.db.patch(approval._id, { status: "done", resultId: id });
      }
      await ctx.db.insert("activity", { ...entry, target: id, result: "done" });
      return { status: "done", id };
    },
  });
  // tests/actions.test.ts tells these apart from other mutations by this mark.
  return Object.assign(registered, {
    writeAction: action,
  }) as unknown as RegisteredMutation<
    "internal",
    Request & ObjectType<Args>,
    Promise<Outcome>
  >;
}

type Refusal = { message: string; code?: string };

/** The user-facing text of a ConvexError is in `data`. */
export function toRefusal(error: ConvexError<Refusal | string>): Refusal {
  return typeof error.data === "string" ? { message: error.data } : error.data;
}

const same = (a: unknown, b: unknown) =>
  compareValues(a as never, b as never) === 0;

export const isFrom = (record: Actor, actor: Actor) =>
  record.workspaceId === actor.workspaceId &&
  record.userId === actor.userId &&
  same(record.caller, actor.caller);

/** An approval is for one exact request, from one caller, once, for a while. */
function covers(
  approval: Doc<"approvals">,
  actor: Actor,
  action: string,
  args: unknown,
): boolean {
  return (
    approval.status === "approved" &&
    approval.expiresAt > Date.now() &&
    approval.action === action &&
    isFrom(approval, actor) &&
    same(approval.args, args)
  );
}

export async function findApproval(
  ctx: QueryCtx,
  actor: Actor,
  requestId: string,
): Promise<Doc<"approvals"> | undefined> {
  const approvals = await ctx.db
    .query("approvals")
    .withIndex("by_workspaceId_and_requestId", (q) =>
      q.eq("workspaceId", actor.workspaceId).eq("requestId", requestId),
    )
    .collect();
  return approvals.find((approval) => isFrom(approval, actor));
}

/** What became of the same request, if this caller has sent it before. */
async function earlierOutcome(
  ctx: QueryCtx,
  actor: Actor,
  action: WriteActionName,
  args: unknown,
  requestId: string,
): Promise<Outcome | "different" | null> {
  const approval = await findApproval(ctx, actor, requestId);
  if (approval) {
    if (approval.action !== action || !same(approval.args, args)) {
      return "different";
    }
    return approvalOutcome(approval);
  }
  const done = (await entriesFor(ctx, actor, requestId)).find(
    (entry) => entry.result === "done",
  );
  if (!done) return null;
  return done.action === action
    ? { status: "done", id: done.target! }
    : "different";
}

async function entriesFor(ctx: QueryCtx, actor: Actor, requestId: string) {
  const entries = await ctx.db
    .query("activity")
    .withIndex("by_workspaceId_and_requestId", (q) =>
      q.eq("workspaceId", actor.workspaceId).eq("requestId", requestId),
    )
    .collect();
  return entries.filter((entry) => isFrom(entry, actor));
}

export function approvalOutcome(approval: Doc<"approvals">): Outcome {
  switch (approval.status) {
    case "pending":
    case "approved":
      return approval.expiresAt > Date.now()
        ? {
            status: "needs_approval",
            approvalId: approval._id,
            message: `"${writeActions[approval.action].label}" is waiting for a person to approve it on the Approvals page. Nothing has been changed.`,
          }
        : { status: "refused", code: "expired", message: EXPIRED };
    case "done":
      return { status: "done", id: approval.resultId! };
    case "denied":
      return {
        status: "refused",
        code: "denied",
        message: "The request was denied, so nothing was changed.",
      };
    case "expired":
      return { status: "refused", code: "expired", message: EXPIRED };
    case "refused":
      return { status: "refused", message: approval.reason! };
  }
}

const EXPIRED = `Nobody approved the request within ${approvalExpiryHours} hours, so nothing was changed.`;

type Entry = Omit<
  Doc<"activity">,
  "_id" | "_creationTime" | "result" | "action"
> & { action: WriteActionName };

async function logRefusal(ctx: MutationCtx, entry: Entry) {
  if (entry.requestId) {
    // Sigma sends each request twice: to see if it has to ask, and to run it.
    const last = (await entriesFor(ctx, entry, entry.requestId)).at(-1);
    if (last?.result === "refused" && last.reason === entry.reason) return;
  }
  await ctx.db.insert("activity", { ...entry, result: "refused" });
}

async function askForApproval(
  ctx: MutationCtx,
  { target, ...request }: Entry,
  args: Record<string, unknown>,
  summary?: string,
): Promise<Outcome> {
  if (!request.requestId) {
    // Without a request id, asking for the same thing again is one request.
    const pending = await ctx.db
      .query("approvals")
      .withIndex("by_workspaceId_and_userId_and_status", (q) =>
        q
          .eq("workspaceId", request.workspaceId)
          .eq("userId", request.userId)
          .eq("status", "pending"),
      )
      .collect();
    const repeated = pending.find(
      (approval) =>
        approval.expiresAt > Date.now() &&
        approval.action === request.action &&
        isFrom(approval, request) &&
        same(approval.args, args),
    );
    if (repeated) return approvalOutcome(repeated);
  }
  const expiresAt = Date.now() + approvalExpiryHours * 60 * 60 * 1000;
  const approvalId = await ctx.db.insert("approvals", {
    ...request,
    args,
    summary: summary?.slice(0, 200),
    target,
    status: "pending",
    expiresAt,
  });
  await ctx.scheduler.runAt(expiresAt, internal.approvals.expire, {
    approvalId,
  });
  await ctx.db.insert("activity", {
    ...request,
    target,
    approvalId,
    result: "waiting",
  });
  return approvalOutcome((await ctx.db.get(approvalId))!);
}
