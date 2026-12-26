import type { FunctionReference } from "convex/server";
import { ConvexError, type Infer, v } from "convex/values";

import type { WriteActionName } from "../src/config/actions";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
} from "./_generated/server";
import { requireViewer, requireWorkspace } from "./access";
import type { Outcome } from "./actions";
import { DISCONNECTED, isConnected } from "./connections"; // agent-access
import { isMember } from "./membership";
import { approvalFields, approvalStatus, callerValidator } from "./schema";

/**
 * Deciding on requests that need approval. Actions ask (convex/actions.ts), a
 * person decides here, and approving runs the stored request in the same
 * transaction. No chat or agent has to be around for that.
 */

/** The function that runs each action once it is approved. */
const functions: Record<
  WriteActionName,
  FunctionReference<"mutation", "internal", any, Outcome> // eslint-disable-line @typescript-eslint/no-explicit-any
> = {
  createRun: internal.runs.createRunInternal,
  retryRun: internal.runs.retryRunInternal,
  deleteRun: internal.runs.deleteRunInternal,
  addFile: internal.files.addFileInternal, // file-chat
  deleteFile: internal.files.deleteFileInternal, // file-chat
};

const approvalValidator = v.object({
  _id: v.id("approvals"),
  requestedAt: v.number(),
  expiresAt: v.number(),
  caller: callerValidator,
  action: approvalFields.action,
  /** Exactly what will run. */
  args: v.record(v.string(), v.any()),
  summary: v.optional(v.string()),
  status: approvalStatus,
  resultId: v.optional(v.string()),
  reason: v.optional(v.string()),
});

export type Approval = Infer<typeof approvalValidator>;

export const toApproval = (approval: Doc<"approvals">): Approval => ({
  _id: approval._id,
  requestedAt: approval._creationTime,
  expiresAt: approval.expiresAt,
  caller: approval.caller,
  action: approval.action,
  args: approval.args,
  summary: approval.summary,
  status: approval.status,
  resultId: approval.resultId,
  reason: approval.reason,
});

/** Requests made for the signed-in user; only they can decide on them. */
export const listPending = query({
  args: {},
  returns: v.array(approvalValidator),
  handler: async (ctx) => {
    const { workspaceId, userId } = await requireWorkspace(ctx);
    const pending = await ctx.db
      .query("approvals")
      .withIndex("by_workspaceId_and_userId_and_status", (q) =>
        q
          .eq("workspaceId", workspaceId)
          .eq("userId", userId)
          .eq("status", "pending"),
      )
      .order("desc")
      .take(100);
    return pending.map(toApproval);
  },
});

export const listDecided = query({
  args: {},
  returns: v.array(approvalValidator),
  handler: async (ctx) => {
    const { workspaceId, userId } = await requireWorkspace(ctx);
    const recent = await ctx.db
      .query("approvals")
      .withIndex("by_workspaceId_and_userId", (q) =>
        q.eq("workspaceId", workspaceId).eq("userId", userId),
      )
      .order("desc")
      .take(30);
    return recent
      .filter((approval) => approval.status !== "pending")
      .map(toApproval);
  },
});

export const decide = mutation({
  args: { approvalId: v.id("approvals"), approve: v.boolean() },
  returns: approvalValidator,
  handler: async (ctx, { approvalId, approve }): Promise<Approval> => {
    const { _id: userId } = await requireViewer(ctx);
    const approval = await ctx.db.get(approvalId);
    if (
      !approval ||
      approval.userId !== userId ||
      !(await isMember(ctx, approval))
    ) {
      throw new ConvexError("Approval not found");
    }

    if (approval.status === "pending") {
      if (approval.expiresAt <= Date.now()) {
        await close(ctx, approval, "expired");
      } else if (!approve) {
        await close(ctx, approval, "denied");
      } else if (!(await isConnected(ctx, approval.caller))) { // agent-access
        await close(ctx, approval, "refused", DISCONNECTED); // agent-access
      } else {
        await ctx.db.patch(approvalId, { status: "approved" });
        const { workspaceId, caller, requestId, args } = approval;
        // Applies every rule again and settles the approval.
        await ctx.runMutation(functions[approval.action], {
          ...args,
          workspaceId,
          userId,
          caller,
          requestId,
          approvalId,
        });
        await tellCaller(ctx, approval); // sigma
      }
    }
    return toApproval((await ctx.db.get(approvalId))!);
  },
});

/** Scheduled for the moment a request expires. */
export const expire = internalMutation({
  args: { approvalId: v.id("approvals") },
  returns: v.null(),
  handler: async (ctx, { approvalId }) => {
    const approval = await ctx.db.get(approvalId);
    if (approval?.status === "pending") {
      await close(ctx, approval, "expired");
    }
    return null;
  },
});

/** Ends a request without running it. */
export async function close(
  ctx: MutationCtx,
  approval: Doc<"approvals">,
  status: "denied" | "expired" | "refused",
  reason?: string,
) {
  await ctx.db.patch(approval._id, { status, reason });
  await ctx.db.insert("activity", {
    workspaceId: approval.workspaceId,
    userId: approval.userId,
    caller: approval.caller,
    action: approval.action,
    target: approval.target,
    approvalId: approval._id,
    result: status,
    reason,
  });
  await tellCaller(ctx, approval); // sigma
}

// sigma: start
/** Outside agents find out by asking (convex/connections.ts). */
async function tellCaller(ctx: MutationCtx, approval: Doc<"approvals">) {
  if (approval.caller.kind !== "sigma") return;
  try {
    await ctx.runMutation(internal.sigma.approvalDecided, {
      approvalId: approval._id,
    });
  } catch (error) {
    // The decision stands even if the conversation cannot be continued.
    console.error("Could not tell Sigma about a decision", error);
  }
}
// sigma: end
