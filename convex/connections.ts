import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { ConvexError, v } from "convex/values";

import type { WriteActionName } from "../src/config/actions";
import { agentAccess } from "../src/config/agents";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireViewer, requireWorkspace } from "./access";
import { approvalOutcome, isFrom, type Outcome } from "./actions";
import { close } from "./approvals";
import { mcp } from "./mcp";
import { readAction, type Actor } from "./membership";
import { agentAccessValidator } from "./schema";

/**
 * Outside agents a person has connected, and their API keys. Each connection is
 * a row in `agentConnections`; its tokens are in the mcp component, issued to
 * the row's id. The component would grant whatever an agent asks for, so what
 * the person chose is kept here and applied to every call by `admit`.
 */

export const DISCONNECTED = "The agent that asked was disconnected.";

const { maxConnections, requestsPerMinute } = agentAccess;

const limiter = new RateLimiter(components.rateLimiter, {
  mcpConnection: {
    kind: "token bucket",
    rate: requestsPerMinute.connection,
    period: MINUTE,
  },
  mcpWorkspace: {
    kind: "token bucket",
    rate: requestsPerMinute.workspace,
    period: MINUTE,
  },
});

const grantsOf = (ctx: QueryCtx, id: Id<"agentConnections">) =>
  ctx.runQuery(components.mcp.grants.list, { userId: id });

function requireEnabled() {
  if (!agentAccess.enabled) throw new ConvexError("Agent access is turned off.");
}

/**
 * False once an agent was disconnected, also when it signed itself out, which
 * only the component knows. Other callers have no connection to lose.
 */
export async function isConnected(
  ctx: QueryCtx,
  caller: Actor["caller"],
): Promise<boolean> {
  if (caller.kind !== "agent") return true;
  return (
    agentAccess.enabled &&
    (await ctx.db.get(caller.connectionId)) !== null &&
    (await grantsOf(ctx, caller.connectionId)).length > 0
  );
}

/**
 * Called once for every MCP request with a valid token: who it acts for and
 * what it may do. Null when it was disconnected.
 */
export const admit = internalMutation({
  args: { connectionId: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<
    | { ok: true; actor: Actor; access: Doc<"agentConnections">["access"] }
    | { ok: false; retryAfter: number }
    | null
  > => {
    const id = ctx.db.normalizeId("agentConnections", args.connectionId);
    const connection = id && (await ctx.db.get(id));
    if (!connection) return null;
    const { workspaceId, userId, name, access } = connection;
    for (const limit of [
      await limiter.limit(ctx, "mcpConnection", { key: connection._id }),
      await limiter.limit(ctx, "mcpWorkspace", { key: workspaceId }),
    ]) {
      if (!limit.ok) return { ok: false, retryAfter: limit.retryAfter };
    }
    return {
      ok: true,
      access,
      actor: {
        workspaceId,
        userId,
        caller: { kind: "agent", connectionId: connection._id, name },
      },
    };
  },
});

// ---------------------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------------------

/** What the connect screen shows. Null when the request expired or was used. */
export const getRequest = query({
  args: { requestId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      /** Chosen by the agent, so it proves nothing. */
      clientName: v.string(),
      /** Where approving sends the browser. */
      redirectUri: v.string(),
      canAskToWrite: v.boolean(),
      email: v.string(),
      workspaceName: v.string(),
    }),
  ),
  handler: async (ctx, { requestId }) => {
    const { email } = await requireViewer(ctx);
    const { workspaceId } = await requireWorkspace(ctx);
    const request = agentAccess.enabled
      ? await ctx.runQuery(components.mcp.oauth.getAuthRequest, { requestId })
      : null;
    if (request?.status !== "pending" || !request.redirectUri) return null;
    return {
      clientName: cleanName(request.clientName, "Unnamed agent"),
      redirectUri: request.redirectUri,
      canAskToWrite: request.scopes.includes("write"),
      email,
      workspaceName: (await ctx.db.get(workspaceId))!.name,
    };
  },
});

/** Returns the address that sends the browser back to the agent. */
export const decideRequest = action({
  args: {
    requestId: v.string(),
    /** What to allow, or null to deny. */
    access: v.union(agentAccessValidator, v.null()),
  },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    const code = await secret("mcp_ac_");
    const { redirectUri, state } = await ctx.runMutation(
      internal.connections.settleRequest,
      { ...args, codeHash: code.hash },
    );
    const url = new URL(redirectUri);
    if (args.access) url.searchParams.set("code", code.value);
    else url.searchParams.set("error", "access_denied");
    if (state !== undefined) url.searchParams.set("state", state);
    url.searchParams.set("iss", mcp.issuer);
    return url.toString();
  },
});

export const settleRequest = internalMutation({
  args: {
    requestId: v.string(),
    access: v.union(agentAccessValidator, v.null()),
    codeHash: v.string(),
  },
  handler: async (
    ctx,
    { requestId, access, codeHash },
  ): Promise<{ redirectUri: string; state?: string }> => {
    const { userId } = await requireWorkspace(ctx);
    const request = await ctx.runQuery(components.mcp.oauth.getAuthRequest, {
      requestId,
    });
    const settled = await ctx.runMutation(
      components.mcp.oauth.decideAuthRequest,
      {
        requestId,
        approved: access !== null,
        userId: access
          ? await addConnection(ctx, {
              kind: "agent",
              name: cleanName(request?.clientName, "Unnamed agent"),
              access: request?.scopes.includes("write") ? access : "read",
            })
          : userId,
        codeHash,
        codeTtlMs: MINUTE,
      },
    );
    // Throwing also undoes the new connection.
    if (settled?.kind !== "redirect") {
      throw new ConvexError(
        "This request has expired. Start again from your agent.",
      );
    }
    return settled;
  },
});

/** The key is returned here once; only its hash is stored. */
export const createApiKey = action({
  args: { name: v.string(), access: agentAccessValidator },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    const key = await secret("mcp_sk_");
    await ctx.runMutation(internal.connections.addApiKey, {
      ...args,
      hash: key.hash,
    });
    return key.value;
  },
});

export const addApiKey = internalMutation({
  args: { name: v.string(), access: agentAccessValidator, hash: v.string() },
  returns: v.null(),
  handler: async (ctx, { hash, access, ...args }) => {
    const name = cleanName(args.name);
    if (!name) throw new ConvexError("Give the key a name.");
    await ctx.runMutation(components.mcp.grants.createApiKey, {
      userId: await addConnection(ctx, { kind: "apiKey", name, access }),
      name,
      scopes: access === "write" ? ["read", "write"] : ["read"],
      resource: mcp.resource,
      hash,
    });
    return null;
  },
});

async function addConnection(
  ctx: MutationCtx,
  fields: Pick<Doc<"agentConnections">, "kind" | "name" | "access">,
): Promise<Id<"agentConnections">> {
  requireEnabled();
  const scope = await requireWorkspace(ctx);
  let count = 0;
  for (const connection of await connectionsOf(ctx, scope.userId)) {
    // An agent collects its token within a minute of being approved, or never.
    const abandoned =
      connection._creationTime < Date.now() - 10 * MINUTE &&
      (await grantsOf(ctx, connection._id)).length === 0;
    if (abandoned) await disconnectRow(ctx, connection);
    else count++;
  }
  if (count >= maxConnections) {
    throw new ConvexError(
      `You have ${maxConnections} connections, which is the most you can have. Disconnect one first.`,
    );
  }
  return await ctx.db.insert("agentConnections", { ...scope, ...fields });
}

// ---------------------------------------------------------------------------
// The "Connected agents" page
// ---------------------------------------------------------------------------

const connectionsOf = (ctx: QueryCtx, userId: Id<"users">) =>
  ctx.db
    .query("agentConnections")
    .withIndex("by_userId", (q) => q.eq("userId", userId))
    .order("desc")
    .collect();

export const list = query({
  args: {},
  returns: v.object({
    /** What a person gives their agent to connect. */
    serverUrl: v.string(),
    connections: v.array(
      v.object({
        _id: v.id("agentConnections"),
        kind: v.union(v.literal("agent"), v.literal("apiKey")),
        name: v.string(),
        access: agentAccessValidator,
        connectedAt: v.number(),
        lastUsedAt: v.optional(v.number()),
      }),
    ),
  }),
  handler: async (ctx) => {
    const { _id: userId } = await requireViewer(ctx);
    const connections = [];
    for (const row of await connectionsOf(ctx, userId)) {
      const [grant] = await grantsOf(ctx, row._id);
      if (!grant) continue;
      connections.push({
        _id: row._id,
        kind: row.kind,
        name: row.name,
        access: row.access,
        connectedAt: row._creationTime,
        lastUsedAt: grant.lastUsedAt,
      });
    }
    return { serverUrl: mcp.resource, connections };
  },
});

export const disconnect = mutation({
  args: { connectionId: v.id("agentConnections") },
  returns: v.null(),
  handler: async (ctx, { connectionId }) => {
    const { _id: userId } = await requireViewer(ctx);
    const connection = await ctx.db.get(connectionId);
    if (connection?.userId !== userId) {
      throw new ConvexError("Connection not found");
    }
    await disconnectRow(ctx, connection);
    return null;
  },
});

async function disconnectRow(
  ctx: MutationCtx,
  connection: Doc<"agentConnections">,
) {
  for (const grant of await grantsOf(ctx, connection._id)) {
    await ctx.runMutation(components.mcp.grants.revoke, {
      userId: connection._id,
      grantId: grant._id,
    });
  }
  await ctx.db.delete(connection._id);
  await closeRequestsOf(ctx, connection);
}

// ---------------------------------------------------------------------------
// Requests that wait for approval
// ---------------------------------------------------------------------------

/**
 * What became of a request. Only the caller that made it can ask: an agent does
 * not see the requests of another one with the same name.
 */
export const getRequestInternal = readAction({
  args: { approvalId: v.string() },
  handler: async (
    ctx,
    { approvalId, ...actor },
  ): Promise<{ action: WriteActionName; outcome: Outcome }> => {
    const id = ctx.db.normalizeId("approvals", approvalId);
    const approval = id && (await ctx.db.get(id));
    if (!approval || !isFrom(approval, actor)) {
      throw new ConvexError("Request not found");
    }
    return { action: approval.action, outcome: approvalOutcome(approval) };
  },
});

/** Ends everything a connection is still waiting for. */
async function closeRequestsOf(
  ctx: MutationCtx,
  { _id, workspaceId, userId }: Doc<"agentConnections">,
) {
  const pending = await ctx.db
    .query("approvals")
    .withIndex("by_workspaceId_and_userId_and_status", (q) =>
      q
        .eq("workspaceId", workspaceId)
        .eq("userId", userId)
        .eq("status", "pending"),
    )
    .collect();
  for (const approval of pending) {
    const { caller } = approval;
    if (caller.kind === "agent" && caller.connectionId === _id) {
      await close(ctx, approval, "refused", DISCONNECTED);
    }
  }
}

// ---------------------------------------------------------------------------

function cleanName(name: string | undefined, fallback = ""): string {
  const clean = name?.replace(/[^\p{L}\p{N}\p{P}\p{S} ]/gu, "").trim().slice(0, 60);
  return clean || fallback;
}

/** In the form the component looks tokens up by. */
async function secret(prefix: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const value = prefix + hex(bytes);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return { value, hash: hex(new Uint8Array(digest)) };
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
