/// <reference types="vite/client" />
import agent from "@convex-dev/agent/test"; // sigma
import betterAuth from "@convex-dev/better-auth/test";
import mcp from "@convex-dev/mcp/test"; // agent-access
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";

import { api, components } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { chargeCredits, refreshCredits } from "../convex/credits";
import type { Actor, Scope } from "../convex/membership";
import schema from "../convex/schema";
import { createPersonalWorkspace } from "../convex/workspaces";

const modules = import.meta.glob("../convex/**/*.{ts,js}");

/** The app's real schema, functions and components, in memory. */
export function setup() {
  const t = convexTest(schema, modules);
  agent.register(t); // sigma
  betterAuth.register(t);
  mcp.register(t); // agent-access
  rateLimiter.register(t);
  return t;
}

/**
 * A signed-in user: better-auth user and session rows plus the app `users`
 * row and personal workspace, so functions resolve the viewer exactly as they do in production.
 */
export async function signIn(t: ReturnType<typeof setup>, name: string) {
  const email = `${name}@example.com`;
  const now = Date.now();
  const row = { createdAt: now, updatedAt: now };
  const authUser = await t.mutation(components.betterAuth.adapter.create, {
    input: {
      model: "user",
      data: { name, email, emailVerified: true, ...row },
    },
  });
  const session = await t.mutation(components.betterAuth.adapter.create, {
    input: {
      model: "session",
      data: {
        userId: authUser._id,
        token: `token-${name}`,
        // Far enough ahead for tests that move the clock.
        expiresAt: Date.UTC(2100, 0, 1),
        ...row,
      },
    },
  });
  const { userId, workspaceId } = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      name,
      email,
      emailVerified: true,
      ...row,
    });
    return {
      userId,
      workspaceId: await createPersonalWorkspace(ctx, { userId, name }),
    };
  });
  const as = t.withIdentity({ subject: authUser._id, sessionId: session._id });
  // Fails loudly here if the fake session stops matching what auth expects.
  if ((await as.query(api.auth.getCurrentUserId, {})) !== userId) {
    throw new Error("Test sign-in did not resolve to the user");
  }
  return { userId, workspaceId, as };
}

/** A connected outside agent acting for a user in a workspace. */
export async function connectAgent(
  t: ReturnType<typeof setup>,
  scope: Scope,
  name: string,
  access: "read" | "write" = "write",
): Promise<Actor["caller"]> {
  const { userId, workspaceId } = scope;
  const connectionId = await t.run((ctx) =>
    ctx.db.insert("agentConnections", {
      userId,
      workspaceId,
      name,
      access,
      kind: "agent",
    }),
  );
  // agent-access: start
  await t.mutation(components.mcp.grants.createApiKey, {
    userId: connectionId,
    name,
    scopes: ["read", "write"],
    resource: "http://test",
    hash: connectionId,
  });
  // agent-access: end
  return { kind: "agent", connectionId, name };
}

/** A workspace's balance, after checking that its ledger adds up to it. */
export async function balance(
  t: ReturnType<typeof setup>,
  workspaceId: Id<"workspaces">,
) {
  const { account, entries } = await t.run(async (ctx) => ({
    account: await ctx.db
      .query("creditAccounts")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
      .unique(),
    entries: await ctx.db
      .query("creditLedger")
      .withIndex("by_workspaceId", (q) => q.eq("workspaceId", workspaceId))
      .collect(),
  }));
  const sum = entries.reduce((total, entry) => total + entry.amount, 0);
  if (account?.balance !== sum || entries.at(-1)?.balanceAfter !== sum) {
    throw new Error(`Balance ${account?.balance}, but the ledger says ${sum}`);
  }
  return sum;
}

/** Leaves a workspace with `left` credits, through the ledger. */
export const spendAll = (
  t: ReturnType<typeof setup>,
  workspaceId: Id<"workspaces">,
  left = 0,
) =>
  t.run(async (ctx) => {
    const { account } = await refreshCredits(ctx, workspaceId);
    await chargeCredits(ctx, {
      workspaceId,
      amount: account.balance - left,
      key: `spend-all:${Math.random()}`,
      description: "Spent by a test",
    });
  });
