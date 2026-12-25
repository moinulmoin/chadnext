import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { v } from "convex/values";

import { query } from "./_generated/server";
import { requireWorkspace } from "./access";
import { activityFields } from "./schema";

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
            result: entry.result,
            reason: entry.reason,
            hadApproval: entry.approvalId !== undefined,
          };
        }),
      ),
    };
  },
});
