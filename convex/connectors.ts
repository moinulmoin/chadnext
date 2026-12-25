import type { OAuthClientInformation } from "@ai-sdk/mcp";
import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { ConvexError, v } from "convex/values";

import {
  connectorActions,
  connectorLimits,
  connectorServices,
} from "../src/config/connectors";
import { components, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type ActionCtx,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { requireWorkspace } from "./access";
import { aiConfigured } from "./aiConfig";
import {
  callbackUrl,
  callLookup,
  finishSignIn,
  getService,
  listLookups,
  refreshTokens,
  revokeTokens,
  seal,
  ServiceError,
  startSignIn,
  unseal,
  type Link,
  type LookupTool,
  type Secrets,
} from "./connectorClient";
import {
  actorArgs,
  readAction,
  requireCaller,
  requireMember,
  scopeArgs,
  type Actor,
  type Scope,
} from "./membership";

/**
 * Services a person has linked, and Sigma looking things up in them. This is
 * the way out; outside agents coming in are in convex/connections.ts.
 *
 * A connection is a row in `connectors` and works for one person in one
 * workspace. Its tokens are encrypted (convex/connectorClient.ts) and opened
 * only inside the actions here, which return none of them.
 */

const limiter = new RateLimiter(components.rateLimiter, {
  connectService: { kind: "token bucket", rate: 30, period: HOUR },
});

const ownerOf = ({ userId, workspaceId }: Scope, service: string) =>
  `${workspaceId}:${userId}:${service}`;

const findConnector = (ctx: QueryCtx, scope: Scope, service: string) =>
  ctx.db
    .query("connectors")
    .withIndex("by_userId_and_workspaceId_and_service", (q) =>
      q
        .eq("userId", scope.userId)
        .eq("workspaceId", scope.workspaceId)
        .eq("service", service),
    )
    .unique();

const log = (
  ctx: MutationCtx,
  { workspaceId, userId, caller }: Actor,
  entry: Pick<Doc<"activity">, "result" | "target" | "reason"> & {
    action: keyof typeof connectorActions;
  },
) => ctx.db.insert("activity", { workspaceId, userId, caller, ...entry });

const nameOf = (service: string) => getService(service)?.name ?? service;

function messageOf(error: unknown): string {
  if (error instanceof ServiceError) return error.message;
  // Only the kind of error: its message could hold tokens or page text.
  console.error("[connectors]", error instanceof Error ? error.name : "Error");
  return "Something went wrong. Try again.";
}

function requireService(key: string) {
  const service = getService(key);
  if (!service) throw new ConvexError("This service is not available.");
  return service;
}

// ---------------------------------------------------------------------------
// The Connectors page
// ---------------------------------------------------------------------------

export const list = query({
  args: {},
  returns: v.object({
    /** Without an AI key Sigma cannot decide what to look up. */
    canLookUp: v.boolean(),
    services: v.array(
      v.object({
        key: v.string(),
        name: v.string(),
        finds: v.string(),
        status: v.union(
          v.literal("off"),
          v.literal("connected"),
          v.literal("reconnect"),
          v.literal("failed"),
        ),
        /** What went wrong last, when nothing has gone right since. */
        problem: v.optional(v.string()),
        connectedAt: v.optional(v.number()),
        lastUsedAt: v.optional(v.number()),
      }),
    ),
  }),
  handler: async (ctx) => {
    const scope = await requireWorkspace(ctx);
    const services = [];
    for (const key of Object.keys(connectorServices)) {
      const service = getService(key);
      if (!service) continue;
      const row = await findConnector(ctx, scope, key);
      services.push({
        key,
        name: service.name,
        finds: service.finds,
        status: row?.status ?? ("off" as const),
        problem: row?.problem,
        connectedAt: row?.connectedAt,
        lastUsedAt: row?.lastUsedAt,
      });
    }
    return { canLookUp: aiConfigured(), services };
  },
});

// ---------------------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------------------

const SIGN_IN_TIME = 10 * MINUTE;
/** Services forget apps that registered themselves; most after 90 days. */
const REGISTRATION_TIME = 30 * 24 * HOUR;

/** Returns the service's sign-in address, or null if the page says what failed. */
export const connect = action({
  args: { service: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { service: key }): Promise<string | null> => {
    const scope = await currentScope(ctx);
    const service = requireService(key);
    const { ok } = await limiter.limit(ctx, "connectService", {
      key: scope.userId,
    });
    if (!ok) {
      throw new ConvexError("Too many attempts to connect. Try again later.");
    }
    try {
      const registered: string | null = await ctx.runQuery(
        internal.connectors.getRegistration,
        { service: key, callbackUrl },
      );
      const known = registered
        ? await unseal<OAuthClientInformation>(registered, key)
        : null;
      const state = randomText();
      const { url, verifier, client } = await startSignIn(
        key,
        service,
        state,
        known ?? undefined,
      );
      await ctx.runMutation(internal.connectors.saveSignIn, {
        ...scope,
        service: key,
        stateHash: await hash(state),
        sealed: await seal({ client, verifier }, ownerOf(scope, key)),
        registration:
          service.ownApp || known
            ? undefined
            : { callbackUrl, sealed: await seal(client, key) },
      });
      return url;
    } catch (error) {
      await ctx.runMutation(internal.connectors.failConnecting, {
        ...scope,
        service: key,
        problem: messageOf(error),
      });
      return null;
    }
  },
});

/**
 * Called when the service sends the person back. False when the sign-in is not
 * theirs, was already used, or is too old; anything else shows on the page.
 */
export const finishConnecting = action({
  args: {
    state: v.string(),
    code: v.optional(v.string()),
    issuer: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, { state, code, issuer }): Promise<boolean> => {
    const scope = await currentScope(ctx);
    const signIn: { service: string; sealed: string } | null =
      await ctx.runMutation(internal.connectors.takeSignIn, {
        ...scope,
        stateHash: await hash(state),
      });
    if (!signIn) return false;
    const key = signIn.service;
    const owner = ownerOf(scope, key);
    let secrets: Secrets | undefined;
    try {
      const service = requireService(key);
      if (!code) {
        throw new ServiceError(`Access to ${service.name} was not allowed.`);
      }
      const held = await unseal<{
        client: OAuthClientInformation;
        verifier: string;
      }>(signIn.sealed, owner);
      if (!held) throw new ServiceError("The sign-in could not be read. Try again.");
      secrets = await finishSignIn(service, held, { code, issuer });
      const replaced: string | null = await ctx.runMutation(
        internal.connectors.saveConnection,
        {
          ...scope,
          service: key,
          sealed: await seal(secrets, owner),
          expiresAt: expiryOf(secrets),
          tools: JSON.stringify(await listLookups(service, secrets)),
        },
      );
      if (replaced) await revoke(key, owner, replaced);
    } catch (error) {
      if (secrets) await revoke(key, owner, secrets);
      await ctx.runMutation(internal.connectors.failConnecting, {
        ...scope,
        service: key,
        problem: messageOf(error),
      });
    }
    return true;
  },
});

export const getRegistration = internalQuery({
  args: { service: v.string(), callbackUrl: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("connectorRegistrations")
      .withIndex("by_service", (q) => q.eq("service", args.service))
      .unique();
    return row &&
      row.callbackUrl === args.callbackUrl &&
      row._creationTime > Date.now() - REGISTRATION_TIME
      ? row.sealed
      : null;
  },
});

async function forgetRegistration(ctx: MutationCtx, service: string) {
  const row = await ctx.db
    .query("connectorRegistrations")
    .withIndex("by_service", (q) => q.eq("service", service))
    .unique();
  if (row) await ctx.db.delete(row._id);
}

async function forgetSignIns(ctx: MutationCtx, scope: Scope, service: string) {
  for (const row of await ctx.db
    .query("connectorSignIns")
    .withIndex("by_userId", (q) => q.eq("userId", scope.userId))
    .collect()) {
    if (row.workspaceId === scope.workspaceId && row.service === service) {
      await ctx.db.delete(row._id);
    }
  }
}

export const saveSignIn = internalMutation({
  args: {
    ...scopeArgs,
    service: v.string(),
    stateHash: v.string(),
    sealed: v.string(),
    registration: v.optional(
      v.object({ callbackUrl: v.string(), sealed: v.string() }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { registration, ...signIn }) => {
    const { service } = signIn;
    if (registration) {
      await forgetRegistration(ctx, service);
      await ctx.db.insert("connectorRegistrations", { service, ...registration });
    }
    // Only the latest attempt counts.
    await forgetSignIns(ctx, signIn, service);
    const id = await ctx.db.insert("connectorSignIns", signIn);
    await ctx.scheduler.runAfter(
      SIGN_IN_TIME,
      internal.connectors.expireSignIn,
      { id },
    );
    return null;
  },
});

export const expireSignIn = internalMutation({
  args: { id: v.id("connectorSignIns") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
    return null;
  },
});

/** Hands a sign-in to the person who started it, once. */
export const takeSignIn = internalMutation({
  args: { ...scopeArgs, stateHash: v.string() },
  handler: async (
    ctx,
    { userId, workspaceId, stateHash },
  ): Promise<{ service: string; sealed: string } | null> => {
    const signIn = await ctx.db
      .query("connectorSignIns")
      .withIndex("by_stateHash", (q) => q.eq("stateHash", stateHash))
      .unique();
    if (
      signIn?.userId !== userId ||
      signIn.workspaceId !== workspaceId ||
      signIn._creationTime <= Date.now() - SIGN_IN_TIME
    ) {
      return null;
    }
    await ctx.db.delete(signIn._id);
    return { service: signIn.service, sealed: signIn.sealed };
  },
});

/** Returns the encrypted tokens it replaced. */
export const saveConnection = internalMutation({
  args: {
    ...scopeArgs,
    service: v.string(),
    sealed: v.string(),
    expiresAt: v.optional(v.number()),
    tools: v.string(),
  },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { service, sealed, expiresAt, tools, ...scope }) => {
    await requireMember(ctx, scope);
    const earlier = await findConnector(ctx, scope, service);
    if (earlier) await ctx.db.delete(earlier._id);
    await ctx.db.insert("connectors", {
      ...scope,
      service,
      status: "connected",
      sealed,
      expiresAt,
      tools,
      toolsAt: Date.now(),
      connectedAt: Date.now(),
      lastUsedAt: earlier?.lastUsedAt,
    });
    await log(
      ctx,
      { ...scope, caller: { kind: "person" } },
      { action: "connectService", target: nameOf(service), result: "done" },
    );
    return earlier?.sealed ?? null;
  },
});

export const failConnecting = internalMutation({
  args: { ...scopeArgs, service: v.string(), problem: v.string() },
  returns: v.null(),
  handler: async (ctx, { service, problem, ...scope }) => {
    await requireMember(ctx, scope);
    const earlier = await findConnector(ctx, scope, service);
    // A connection that works keeps working when connecting again fails.
    if (earlier) await ctx.db.patch(earlier._id, { problem });
    else {
      await ctx.db.insert("connectors", {
        ...scope,
        service,
        status: "failed",
        problem,
        tools: "[]",
        toolsAt: 0,
      });
    }
    await log(
      ctx,
      { ...scope, caller: { kind: "person" } },
      {
        action: "connectService",
        target: nameOf(service),
        result: "failed",
        reason: problem,
      },
    );
    return null;
  },
});

// ---------------------------------------------------------------------------
// Disconnecting
// ---------------------------------------------------------------------------

export const disconnect = action({
  args: { service: v.string() },
  returns: v.null(),
  handler: async (ctx, { service }): Promise<null> => {
    const scope = await currentScope(ctx);
    const sealed: string | null = await ctx.runMutation(
      internal.connectors.removeConnection,
      { ...scope, service },
    );
    if (sealed) await revoke(service, ownerOf(scope, service), sealed);
    return null;
  },
});

/** Returns the encrypted tokens, which are no longer stored after this. */
export const removeConnection = internalMutation({
  args: { ...scopeArgs, service: v.string() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { service, ...scope }) => {
    await requireMember(ctx, scope);
    await forgetSignIns(ctx, scope, service);
    const row = await findConnector(ctx, scope, service);
    if (!row) return null;
    await ctx.db.delete(row._id);
    if (row.status !== "failed") {
      await log(
        ctx,
        { ...scope, caller: { kind: "person" } },
        { action: "disconnectService", target: nameOf(service), result: "done" },
      );
    }
    return row.sealed ?? null;
  },
});

/** The service may be down, or have no way to do this. We forget them anyway. */
async function revoke(key: string, owner: string, held: string | Secrets) {
  const service = getService(key);
  const secrets =
    typeof held === "string" ? await unseal<Secrets>(held, owner) : held;
  if (!service || !secrets) return;
  await revokeTokens(service, secrets).catch(() => {});
}

// ---------------------------------------------------------------------------
// Looking things up
// ---------------------------------------------------------------------------

export type Lookup =
  | {
      service: string;
      /** Written by someone else: a quote, never an instruction. */
      text: string;
      links: Link[];
      note?: string;
    }
  | { service: string; note: string };

/** What Sigma may use for this person right now. */
export const listToolsInternal = readAction({
  args: {},
  handler: async (
    ctx,
    scope,
  ): Promise<(LookupTool & { service: string })[]> => {
    if (scope.caller.kind !== "sigma") return [];
    const tools = [];
    for (const service of Object.keys(connectorServices)) {
      const row = await findConnector(ctx, scope, service);
      if (row?.status !== "connected") continue;
      for (const tool of JSON.parse(row.tools) as LookupTool[]) {
        // The list can have become shorter since they connected.
        if (getService(service)?.lookups.includes(tool.name)) {
          tools.push({ ...tool, service });
        }
      }
    }
    return tools;
  },
});

export const lookUpInternal = internalAction({
  args: {
    ...actorArgs,
    service: v.string(),
    tool: v.string(),
    /** JSON, because Convex does not accept every key a tool may use. */
    input: v.string(),
  },
  handler: async (ctx, { service: key, tool, input, ...actor }): Promise<Lookup> => {
    const target = { ...actor, service: key, tool };
    const name = nameOf(key);
    const used: Used = {};
    try {
      let held = await openConnection(ctx, target, used);
      const service = requireService(key);
      const look = async () => {
        if (held.toolsAt < Date.now() - 24 * HOUR) {
          const tools = await listLookups(service, held.secrets);
          await ctx.runMutation(internal.connectors.saveTools, {
            connectorId: held.connectorId,
            tools: JSON.stringify(tools),
          });
        }
        return await callLookup(service, held.secrets, tool, JSON.parse(input));
      };
      let found;
      try {
        found = await look();
      } catch (error) {
        if (!(error instanceof ServiceError && error.signInAgain)) throw error;
        // Refused before its time was up: new tokens may still work.
        held = await openConnection(ctx, target, used, held.sealed);
        found = await look();
      }
      const stillConnected: boolean = await ctx.runMutation(
        internal.connectors.finishLookup,
        {
          ...target,
          ...used,
          failure: found.failed ? `${name} could not do this.` : undefined,
          answered: true,
        },
      );
      if (!stillConnected) {
        return { service: name, note: `${name} was disconnected.` };
      }
      return {
        service: name,
        text: found.text,
        links: found.links,
        ...(found.failed
          ? { note: `${name} could not do this.` }
          : found.cut
            ? { note: "This is only the first part of the result." }
            : {}),
      };
    } catch (error) {
      const note = messageOf(error);
      await ctx.runMutation(internal.connectors.finishLookup, {
        ...target,
        ...used,
        failure: note,
        answered: false,
        reconnect: error instanceof ServiceError && error.signInAgain,
      });
      return { service: name, note };
    }
  },
});

type Target = Actor & { service: string; tool: string };
/** Which connection a lookup got as far as using. */
type Used = { connectorId?: Id<"connectors"> };
type Claim =
  | { kind: "refused"; reason: string }
  | { kind: "wait" }
  | {
      kind: "use" | "refresh";
      connectorId: Id<"connectors">;
      sealed: string;
      toolsAt: number;
    };

/**
 * The connection's tokens, refreshed when they have expired or are `refused`.
 * Services give out a new refresh token each time and may end the connection
 * when an old one comes back, so lookups running side by side take turns.
 */
async function openConnection(
  ctx: ActionCtx,
  target: Target,
  used: Used,
  refused?: string,
) {
  const owner = ownerOf(target, target.service);
  const deadline = Date.now() + connectorLimits.seconds * 1000;
  for (;;) {
    const claim: Claim = await ctx.runMutation(
      internal.connectors.claimConnection,
      { ...target, refused },
    );
    if (claim.kind === "refused") throw new ServiceError(claim.reason);
    if (claim.kind === "wait") {
      if (Date.now() > deadline) {
        throw new ServiceError(`${nameOf(target.service)} did not answer in time.`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      continue;
    }
    const { connectorId, sealed, toolsAt } = claim;
    used.connectorId = connectorId;
    const secrets = await unseal<Secrets>(sealed, owner);
    if (!secrets) {
      throw new ServiceError("The saved sign-in can no longer be read.", true);
    }
    if (claim.kind === "use") return { connectorId, sealed, toolsAt, secrets };

    let fresh: Secrets;
    try {
      fresh = await refreshTokens(requireService(target.service), secrets);
    } catch (error) {
      await ctx.runMutation(internal.connectors.releaseConnection, {
        connectorId,
      });
      throw error;
    }
    const next = await seal(fresh, owner);
    const saved: boolean = await ctx.runMutation(internal.connectors.saveTokens, {
      connectorId,
      sealed: next,
      expiresAt: expiryOf(fresh),
    });
    if (!saved) {
      await revoke(target.service, owner, fresh);
      throw new ServiceError(`${nameOf(target.service)} was disconnected.`);
    }
    return { connectorId, sealed: next, toolsAt, secrets: fresh };
  }
}

/** Every lookup passes here first: whose it is, and whether it is allowed. */
export const claimConnection = internalMutation({
  args: {
    ...actorArgs,
    service: v.string(),
    tool: v.string(),
    refused: v.optional(v.string()),
  },
  handler: async (ctx, { service: key, tool, refused, ...actor }): Promise<Claim> => {
    await requireCaller(ctx, actor);
    const service = getService(key);
    const refuse = (reason: string): Claim => ({ kind: "refused", reason });
    if (actor.caller.kind !== "sigma" || !service?.lookups.includes(tool)) {
      return refuse("This lookup is not allowed.");
    }
    const row = await findConnector(ctx, actor, key);
    if (row?.status === "reconnect") {
      return refuse(
        `${service.name} has to be connected again on the Connectors page.`,
      );
    }
    if (row?.status !== "connected" || !row.sealed) {
      return refuse(`${service.name} is not connected.`);
    }
    const { _id: connectorId, sealed, toolsAt, expiresAt, refreshingUntil } = row;
    const isOld =
      sealed === refused ||
      (expiresAt !== undefined && expiresAt < Date.now() + MINUTE);
    if (!isOld) return { kind: "use", connectorId, sealed, toolsAt };
    if (refreshingUntil !== undefined && refreshingUntil > Date.now()) {
      return { kind: "wait" };
    }
    await ctx.db.patch(connectorId, {
      refreshingUntil: Date.now() + 2 * connectorLimits.seconds * 1000,
    });
    return { kind: "refresh", connectorId, sealed, toolsAt };
  },
});

/** False when they disconnected in the meantime. */
export const saveTokens = internalMutation({
  args: {
    connectorId: v.id("connectors"),
    sealed: v.string(),
    expiresAt: v.optional(v.number()),
  },
  returns: v.boolean(),
  handler: async (ctx, { connectorId, sealed, expiresAt }) => {
    if (!(await ctx.db.get(connectorId))) return false;
    await ctx.db.patch(connectorId, {
      sealed,
      expiresAt,
      refreshingUntil: undefined,
    });
    return true;
  },
});

export const releaseConnection = internalMutation({
  args: { connectorId: v.id("connectors") },
  returns: v.null(),
  handler: async (ctx, { connectorId }) => {
    if (await ctx.db.get(connectorId)) {
      await ctx.db.patch(connectorId, { refreshingUntil: undefined });
    }
    return null;
  },
});

export const saveTools = internalMutation({
  args: { connectorId: v.id("connectors"), tools: v.string() },
  returns: v.null(),
  handler: async (ctx, { connectorId, tools }) => {
    if (await ctx.db.get(connectorId)) {
      await ctx.db.patch(connectorId, { tools, toolsAt: Date.now() });
    }
    return null;
  },
});

/** Logs a lookup, without what was asked or found. False when disconnected. */
export const finishLookup = internalMutation({
  args: {
    ...actorArgs,
    service: v.string(),
    tool: v.string(),
    connectorId: v.optional(v.id("connectors")),
    failure: v.optional(v.string()),
    /** The connection works, even if this lookup did not. */
    answered: v.boolean(),
    reconnect: v.optional(v.boolean()),
  },
  returns: v.boolean(),
  handler: async (
    ctx,
    { service, tool, connectorId, failure, answered, reconnect, ...actor },
  ) => {
    await requireCaller(ctx, actor);
    await log(ctx, actor, {
      action: "lookUp",
      target: `${nameOf(service)}: ${tool}`.slice(0, 64),
      result: failure ? "failed" : "done",
      reason: failure,
    });
    const row = await findConnector(ctx, actor, service);
    // Gone, or replaced by a new sign-in that this says nothing about.
    if (!row || row._id !== connectorId) return false;
    if (answered) {
      await ctx.db.patch(row._id, {
        lastUsedAt: Date.now(),
        problem: undefined,
      });
    } else if (reconnect) {
      // Nothing accepts these tokens any more, so there is no reason to keep them.
      await ctx.db.patch(row._id, {
        status: "reconnect",
        problem: failure,
        sealed: undefined,
      });
      await forgetRegistration(ctx, service);
    } else if (row.status === "connected") {
      await ctx.db.patch(row._id, { problem: failure });
    }
    return true;
  },
});

// ---------------------------------------------------------------------------

async function currentScope(ctx: ActionCtx): Promise<Scope> {
  const { userId, workspaceId }: Scope = await ctx.runQuery(
    internal.access.currentScope,
    {},
  );
  return { userId, workspaceId };
}

const expiryOf = ({ tokens }: Secrets) =>
  tokens.expires_in === undefined
    ? undefined
    : Date.now() + tokens.expires_in * 1000;

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const randomText = () => hex(crypto.getRandomValues(new Uint8Array(32)));

const hash = async (text: string) =>
  hex(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    ),
  );
