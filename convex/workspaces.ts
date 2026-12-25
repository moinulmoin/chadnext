import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { refreshCredits } from "./credits";

/** Every user gets one of these on sign-up, with the Free plan's credits. */
export async function createPersonalWorkspace(
  ctx: MutationCtx,
  user: { userId: Id<"users">; name: string },
): Promise<Id<"workspaces">> {
  const workspaceId = await ctx.db.insert("workspaces", {
    name: user.name ? `${user.name}'s workspace` : "Personal workspace",
    personalUserId: user.userId,
  });
  await ctx.db.insert("workspaceMembers", { workspaceId, userId: user.userId });
  await refreshCredits(ctx, workspaceId);
  return workspaceId;
}
