import { expect, test, vi } from "vitest";

import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { connectAgent, setup, signIn } from "./convex";
import { rpc, send } from "./mcp";

vi.mock("../src/config/agents", async (original) => {
  const { agentAccess } =
    await original<typeof import("../src/config/agents")>();
  return { agentAccess: { ...agentAccess, enabled: false } };
});

test("turned off, there is no way in and nothing to approve", async () => {
  const t = setup();
  const alice = await signIn(t, "alice");
  expect((await send(t, "any", rpc("tools/list"))).status).toBe(404);
  await expect(
    alice.as.action(api.connections.createApiKey, { name: "Key", access: "read" }),
  ).rejects.toThrow("turned off");

  // Asked for before it was turned off.
  const caller = await connectAgent(t, alice, "Claude");
  const approvalId: Id<"approvals"> = await t.run((ctx) =>
    ctx.db.insert("approvals", {
      workspaceId: alice.workspaceId,
      userId: alice.userId,
      caller,
      action: "createRun",
      args: { instruction: "Do it" },
      status: "pending",
      expiresAt: Date.now() + 60_000,
    }),
  );
  expect(
    await alice.as.mutation(api.approvals.decide, { approvalId, approve: true }),
  ).toMatchObject({ status: "refused" });
});
