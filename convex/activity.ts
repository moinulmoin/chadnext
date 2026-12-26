import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { requireWorkspace } from "./access";
import { activityFields } from "./schema";

/** Looked up while reading, because the log itself never holds prompts. */
async function nameOf(
  ctx: QueryCtx,
  workspaceId: Id<"workspaces">,
  target: string | undefined,
): Promise<string | undefined> {
  if (!target) return undefined;
  const runId = ctx.db.normalizeId("runs", target);
  const run = runId && (await ctx.db.get(runId));
  if (run?.workspaceId === workspaceId) return run.instruction.slice(0, 200);
  // file-chat: start
  const fileId = ctx.db.normalizeId("files", target);
  const file = fileId && (await ctx.db.get(fileId));
  if (file?.workspaceId === workspaceId) return file.name;
  // file-chat: end
  return undefined;
}

/**
 * The workspace's activity log. Entries are written by convex/actions.ts,
 * convex/approvals.ts and convex/connectors.ts, only ever added, and never hold prompts or outputs.
 */
export const list = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      _id: v.id("activity"),
      at: v.number(),
      /** The person who acted, or whom Sigma or the agent acted for. */
      userName: v.string(),
      caller: activityFields.caller,
      action: activityFields.action,
      target: activityFields.target,
      /** What the target is called now; missing once it is deleted. */
      targetName: v.optional(v.string()),
      result: activityFields.result,
      reason: activityFields.reason,
      hadApproval: v.boolean(),
    }),
  ),
  handler: async (ctx, { paginationOpts }) => {
    const { workspaceId } = await requireWorkspace(ctx);
    const { page, ...rest } = await ctx.db
      .query("activity")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
      .order("desc")
      .paginate(paginationOpts);
    return {
      ...rest,
      page: await Promise.all(
        page.map(async (entry) => {
          const user = await ctx.db.get(entry.userId);
          return {
            _id: entry._id,
            at: entry._creationTime,
            userName: user?.name || user?.email || "Former member",
            caller: entry.caller,
            action: entry.action,
            target: entry.target,
            targetName: await nameOf(ctx, workspaceId, entry.target),
            result: entry.result,
            reason: entry.reason,
            hadApproval: entry.approvalId !== undefined,
          };
        }),
      ),
    };
  },
});
