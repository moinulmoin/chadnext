/// <reference types="vite/client" />
import agent from "@convex-dev/agent/test";
import betterAuth from "@convex-dev/better-auth/test";
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";

import { api, components } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = import.meta.glob("../convex/**/*.{ts,js}");

/** The app's real schema, functions and components, in memory. */
export function setup() {
  const t = convexTest(schema, modules);
  agent.register(t);
  betterAuth.register(t);
  rateLimiter.register(t);
  return t;
}

/**
 * A signed-in user: better-auth user and session rows plus the app `users`
 * row, so functions resolve the viewer exactly as they do in production.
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
  const userId = await t.run((ctx) =>
    ctx.db.insert("users", { name, email, emailVerified: true, ...row }),
  );
  const as = t.withIdentity({ subject: authUser._id, sessionId: session._id });
  // Fails loudly here if the fake session stops matching what auth expects.
  if ((await as.query(api.auth.getCurrentUserId, {})) !== userId) {
    throw new Error("Test sign-in did not resolve to the user");
  }
  return { userId, as };
}
