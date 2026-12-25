import { ConvexError, v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { internalQuery, type QueryCtx } from "./_generated/server";
import { authComponent } from "./auth";

/**
 * Who is calling, and which workspace may they touch? Every record belongs to
 * a workspace, and `isMember` is the only place that decides access to one.
 */

/** A user acting in a workspace. */
export type Scope = { workspaceId: Id<"workspaces">; userId: Id<"users"> };

/** Arguments of every internal function that acts for a user. */
export const scopeArgs = {
  workspaceId: v.id("workspaces"),
  userId: v.id("users"),
};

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

/** The signed-in user, or null. */
export async function getViewer(ctx: QueryCtx): Promise<Doc<"users"> | null> {
  const authUser = await authComponent.safeGetAuthUser(ctx);
  if (!authUser) return null;
  return await ctx.db
    .query("users")
    .withIndex("by_email", (q) => q.eq("email", authUser.email))
    .first();
}

export async function requireViewer(ctx: QueryCtx): Promise<Doc<"users">> {
  const user = await getViewer(ctx);
  if (!user) {
    throw new ConvexError("Unauthorized");
  }
  return user;
}

/** The signed-in user in the workspace they are working in. */
export async function requireWorkspace(ctx: QueryCtx): Promise<Scope> {
  const user = await requireViewer(ctx);
  // Everyone works in their personal workspace until there is a switcher.
  const workspace = await ctx.db
    .query("workspaces")
    .withIndex("by_personalUserId", (q) => q.eq("personalUserId", user._id))
    .unique();
  if (!workspace) {
    throw new ConvexError("Workspace not found");
  }
  const scope = { workspaceId: workspace._id, userId: user._id };
  await requireMember(ctx, scope);
  return scope;
}

/** `requireWorkspace` for actions, which cannot read the database. */
export const currentScope = internalQuery({
  args: {},
  returns: v.object({ ...scopeArgs, email: v.string() }),
  handler: async (ctx) => {
    const { email } = await requireViewer(ctx);
    return { ...(await requireWorkspace(ctx)), email };
  },
});
