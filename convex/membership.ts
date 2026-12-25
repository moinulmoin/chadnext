import type { RegisteredQuery } from "convex/server";
import {
  ConvexError,
  type Infer,
  type ObjectType,
  type PropertyValidators,
  v,
} from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalQuery, type QueryCtx } from "./_generated/server";
import { callerValidator } from "./schema";

/**
 * Which workspace may a caller touch? Every record belongs to a workspace, and
 * `isMember` is the only place that decides access to one. Who is signed in is
 * in convex/access.ts, which this file must not import: credits.ts, and with it
 * auth.ts, needs this one while it loads.
 */

/** A user acting in a workspace. */
export type Scope = { workspaceId: Id<"workspaces">; userId: Id<"users"> };

/** Arguments of every internal function that acts for a user. */
export const scopeArgs = {
  workspaceId: v.id("workspaces"),
  userId: v.id("users"),
};

/** Who is calling: a user in a workspace, and what is acting for them. */
export type Actor = Scope & { caller: Infer<typeof callerValidator> };

export const actorArgs = { ...scopeArgs, caller: callerValidator };

export async function isMember(
  ctx: QueryCtx,
  { workspaceId, userId }: Scope,
): Promise<boolean> {
  const membership = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_workspaceId_and_userId", (q) =>
      q.eq("workspaceId", workspaceId).eq("userId", userId),
    )
    .unique();
  return membership !== null;
}

export async function requireMember(ctx: QueryCtx, scope: Scope): Promise<void> {
  if (!(await isMember(ctx, scope))) {
    throw new ConvexError("Workspace not found");
  }
}

/**
 * `requireMember`, and an outside agent must also still be connected, for this
 * user and in this workspace.
 */
export async function requireCaller(ctx: QueryCtx, actor: Actor): Promise<void> {
  await requireMember(ctx, actor);
  if (actor.caller.kind !== "agent") return;
  const connection = await ctx.db.get(actor.caller.connectionId);
  if (
    connection?.userId !== actor.userId ||
    connection.workspaceId !== actor.workspaceId
  ) {
    throw new ConvexError("This agent is not connected.");
  }
}

/**
 * An action that only reads. Every caller uses the same one, and access is
 * checked first. Actions that write use `writeAction` (convex/actions.ts).
 */
export function readAction<Args extends PropertyValidators, Result>(spec: {
  args: Args;
  handler: (ctx: QueryCtx, args: Actor & ObjectType<Args>) => Promise<Result>;
}): RegisteredQuery<"internal", Actor & ObjectType<Args>, Promise<Result>> {
  return internalQuery({
    args: { ...spec.args, ...actorArgs },
    handler: async (ctx, args) => {
      const call = args as unknown as Actor & ObjectType<Args>;
      await requireCaller(ctx, call);
      return await spec.handler(ctx, call);
    },
  }) as unknown as RegisteredQuery<
    "internal",
    Actor & ObjectType<Args>,
    Promise<Result>
  >;
}
