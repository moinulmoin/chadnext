import { omit } from "remeda";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, components, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { mcp } from "../convex/mcp";
import { writeActions } from "../src/config/actions";
import { agentAccess } from "../src/config/agents";
import { setup, signIn, spendAll } from "./convex";
import { storeFile } from "./files"; // file-chat
import {
  call,
  callTool,
  connect,
  getTokens,
  rpc,
  send,
  SITE_URL,
  startConnecting,
} from "./mcp";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-01-15T10:00:00Z"));
  vi.stubEnv("CONVEX_SITE_URL", SITE_URL);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const MINUTE = 60 * 1000;
const FILE_TOOLS = ["list_files", "search_files", "read_file"]; // file-chat
const READ_TOOLS = [
  ...FILE_TOOLS, // file-chat
  "list_runs",
  "get_run",
  "get_usage",
  "check_request",
];
const WRITE_TOOLS = ["create_run", "retry_run", "delete_run"];
const NOT_CONNECTED = "The agent that asked was disconnected.";

async function world() {
  const t = setup();
  const alice = await signIn(t, "alice");
  const bob = await signIn(t, "bob");
  const runId = await t.run((ctx) =>
    ctx.db.insert("runs", {
      workspaceId: alice.workspaceId,
      userId: alice.userId,
      instruction: "Alice's private run",
      output: "Alice's private output",
      attempt: 1,
      status: "failed",
      tokensUsed: 0,
      costCents: 0,
      model: "mock",
      createdAt: Date.now(),
    }),
  );
  return {
    t,
    alice,
    bob,
    runId,
    runs: () => t.run((ctx) => ctx.db.query("runs").collect()),
    pending: () => alice.as.query(api.approvals.listPending, {}),
    decide: (requestId: unknown, approve: boolean) =>
      alice.as.mutation(api.approvals.decide, {
        approvalId: requestId as Id<"approvals">,
        approve,
      }),
    listTools: async (token: string): Promise<string[]> => {
      const { result } = await (await send(t, token, rpc("tools/list"))).json();
      return result.tools.map((tool: { name: string }) => tool.name);
    },
    argsOf: (tool: string) =>
      tool === "create_run" ? { instruction: "Do it" } : { run_id: runId },
  };
}

// ---------------------------------------------------------------------------
// Who gets in
// ---------------------------------------------------------------------------

test("without a valid token there is nothing but a way to sign in", async () => {
  const { t, alice } = await world();
  const { tokens } = await connect(t, alice);
  const invalid = [null, "wrong", `${tokens.access_token}x`, tokens.refresh_token];
  for (const token of invalid) {
    for (const body of [rpc("tools/list"), callTool("list_runs")]) {
      const response = await send(t, token, body);
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toContain(
        `${SITE_URL}/.well-known/oauth-protected-resource/mcp`,
      );
      expect(await response.text()).not.toContain("run");
    }
  }
});

test("an access token expires, and a refresh token replaces it", async () => {
  const { t, alice } = await world();
  const { clientId, token, tokens } = await connect(t, alice);
  vi.setSystemTime(Date.now() + 60 * MINUTE - 1);
  expect((await send(t, token, rpc("tools/list"))).status).toBe(200);
  vi.setSystemTime(Date.now() + 1);
  expect((await send(t, token, rpc("tools/list"))).status).toBe(401);

  const refreshed = await getTokens(t, clientId, {
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
  });
  const { access_token } = await refreshed.json();
  expect((await send(t, access_token, rpc("tools/list"))).status).toBe(200);
});

test("disconnecting takes effect on the next call, for good", async () => {
  const { t, alice } = await world();
  const { clientId, token, tokens, connection } = await connect(t, alice);
  expect((await send(t, token, rpc("tools/list"))).status).toBe(200);

  await alice.as.mutation(api.connections.disconnect, {
    connectionId: connection._id,
  });
  expect((await send(t, token, rpc("tools/list"))).status).toBe(401);
  const refreshed = await getTokens(t, clientId, {
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
  });
  expect(refreshed.status).toBe(400);
  expect((await alice.as.query(api.connections.list, {})).connections).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("agentConnections").collect())).toEqual([]);
});

test("a token whose connection is gone does not work", async () => {
  const { t, alice } = await world();
  const { token, connection } = await connect(t, alice);
  await t.run((ctx) => ctx.db.delete(connection._id));
  expect((await send(t, token, rpc("tools/list"))).status).toBe(401);
});

test("only the person who connected an agent sees or disconnects it", async () => {
  const { t, alice, bob } = await world();
  const { token, connection } = await connect(t, alice);
  const connectionId = connection._id;

  expect((await bob.as.query(api.connections.list, {})).connections).toEqual([]);
  await expect(
    bob.as.mutation(api.connections.disconnect, { connectionId }),
  ).rejects.toThrow("Connection not found");
  await expect(
    t.mutation(api.connections.disconnect, { connectionId }),
  ).rejects.toThrow("Unauthorized");
  await expect(t.query(api.connections.list, {})).rejects.toThrow("Unauthorized");
  expect((await send(t, token, rpc("tools/list"))).status).toBe(200);
});

// ---------------------------------------------------------------------------
// The connect screen
// ---------------------------------------------------------------------------

test("the connect screen shows who asks, and needs a signed-in person", async () => {
  const { t, alice } = await world();
  const { requestId, screen } = await startConnecting(t, "Claude\u202e\n");
  expect(screen.origin + screen.pathname).toBe("http://localhost:3000/connect");
  expect(await alice.as.query(api.connections.getRequest, { requestId })).toEqual({
    clientName: "Claude",
    redirectUri: "http://localhost:9999/callback",
    canAskToWrite: true,
    email: "alice@example.com",
    workspaceName: "alice's workspace",
  });

  await expect(
    t.query(api.connections.getRequest, { requestId }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    t.action(api.connections.decideRequest, { requestId, access: "read" }),
  ).rejects.toThrow("Unauthorized");
});

test("denying connects nothing, and a request is decided once", async () => {
  const { t, alice } = await world();
  const { requestId } = await startConnecting(t, "Claude");
  const decide = (access: "read" | null) =>
    alice.as.action(api.connections.decideRequest, { requestId, access });

  const back = new URL(await decide(null));
  expect(back.searchParams.get("error")).toBe("access_denied");
  expect(back.searchParams.get("state")).toBe("state-1");
  expect(back.searchParams.has("code")).toBe(false);
  await expect(decide("read")).rejects.toThrow("expired");
  expect(await alice.as.query(api.connections.getRequest, { requestId })).toBeNull();
  expect(await t.run((ctx) => ctx.db.query("agentConnections").collect())).toEqual([]);
});

test("a request to connect expires", async () => {
  const { t, alice } = await world();
  const { requestId } = await startConnecting(t, "Claude");
  vi.setSystemTime(Date.now() + 10 * MINUTE);
  await expect(
    alice.as.action(api.connections.decideRequest, { requestId, access: "read" }),
  ).rejects.toThrow("expired");
  expect(await t.run((ctx) => ctx.db.query("agentConnections").collect())).toEqual([]);
});

test("a person can have a limited number of connections", async () => {
  const { t, alice, bob } = await world();
  const create = (user = alice) =>
    user.as.action(api.connections.createApiKey, { name: "Key", access: "read" });
  for (let i = 0; i < agentAccess.maxConnections; i++) await create();
  await expect(create()).rejects.toThrow("Disconnect one first");
  await create(bob);

  // Approved, but the agent never came for its token: does not count for long.
  const [{ _id }] = (await alice.as.query(api.connections.list, {})).connections;
  const [grant] = await t.query(components.mcp.grants.list, { userId: _id });
  await t.mutation(components.mcp.grants.revoke, { userId: _id, grantId: grant._id });
  await expect(create()).rejects.toThrow("Disconnect one first");
  vi.setSystemTime(Date.now() + 11 * MINUTE);
  await create();
});

// ---------------------------------------------------------------------------
// Read-only unless the person chose otherwise
// ---------------------------------------------------------------------------

describe.each(["agent", "API key"])("%s", (kind) => {
  const open = async (
    w: Awaited<ReturnType<typeof world>>,
    access: "read" | "write",
  ) =>
    kind === "agent"
      ? (await connect(w.t, w.alice, { access })).token
      : await w.alice.as.action(api.connections.createApiKey, {
          name: "Script",
          access,
        });

  test("read-only cannot write, whatever it asked for", async () => {
    const w = await world();
    const token = await open(w, "read");
    expect(await w.listTools(token)).toEqual(READ_TOOLS);
    expect(await call(w.t, token, "list_runs")).toMatchObject({
      runs: [{ id: w.runId }],
    });
    const before = await w.runs();
    for (const tool of WRITE_TOOLS) {
      const response = await send(w.t, token, callTool(tool, w.argsOf(tool)));
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "insufficient_scope" });
    }
    expect(await w.runs()).toEqual(before);
    expect(await w.pending()).toEqual([]);
  });

  test("read and write still waits for approval", async () => {
    const w = await world();
    const token = await open(w, "write");
    expect(await w.listTools(token)).toEqual([...READ_TOOLS, ...WRITE_TOOLS]);
    const before = await w.runs();
    for (const tool of WRITE_TOOLS) {
      expect(await call(w.t, token, tool, w.argsOf(tool))).toMatchObject({
        status: "needs_approval",
        message: expect.stringContaining("nothing has happened yet"),
        approve_url: "http://localhost:3000/dashboard/approvals",
        request_id: expect.any(String),
      });
    }
    expect(await w.runs()).toEqual(before);
    expect(await w.pending()).toHaveLength(3);
  });

  test("only sees its own workspace", async () => {
    const w = await world();
    const token =
      kind === "agent"
        ? (await connect(w.t, w.bob, { access: "write" })).token
        : await w.bob.as.action(api.connections.createApiKey, {
            name: "Script",
            access: "write",
          });
    expect(await call(w.t, token, "list_runs")).toEqual({ runs: [] });
    expect(await call(w.t, token, "get_usage")).toMatchObject({ total_runs: 0 });
    expect(await call(w.t, token, "get_run", { run_id: w.runId })).toEqual({
      error: expect.stringContaining("Run not found"),
    });
    for (const tool of ["retry_run", "delete_run"]) {
      expect(await call(w.t, token, tool, { run_id: w.runId })).toEqual({
        status: "refused",
        message: "Run not found",
      });
    }
  });
});

test("an agent that asked to read cannot be given more", async () => {
  const w = await world();
  const { token, connection } = await connect(w.t, w.alice, {
    scope: "read",
    access: "write",
  });
  expect(connection.access).toBe("read");
  expect(await w.listTools(token)).toEqual(READ_TOOLS);
});

test("leaving the workspace ends an agent's access to it", async () => {
  const w = await world();
  const { token } = await connect(w.t, w.alice);
  await w.t.run(async (ctx) => {
    for (const row of await ctx.db.query("workspaceMembers").collect()) {
      if (row.userId === w.alice.userId) await ctx.db.delete(row._id);
    }
  });
  expect(await call(w.t, token, "list_runs")).toEqual({
    error: expect.stringContaining("Workspace not found"),
  });
});

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

test("a run is created once approved, and the agent collects the result", async () => {
  const w = await world();
  const { token } = await connect(w.t, w.alice, { access: "write" });
  const args = { instruction: "Do it", idempotency_key: "k1" };
  const asked = await call(w.t, token, "create_run", args);
  const check = () =>
    call(w.t, token, "check_request", { request_id: asked.request_id });

  expect(await check()).toEqual(asked);
  expect(await w.runs()).toHaveLength(1);
  await w.decide(asked.request_id, true);

  const done = await check();
  expect(done).toMatchObject({ status: "done", run_id: expect.any(String) });
  expect(await call(w.t, token, "create_run", args)).toEqual(done);
  expect(await w.runs()).toHaveLength(2);
  expect(await call(w.t, token, "get_run", { run_id: done.run_id })).toMatchObject({
    id: done.run_id,
    instruction: "Do it",
    status: "queued",
  });
});

test("the agent is told when its request is denied", async () => {
  const w = await world();
  const { token } = await connect(w.t, w.alice, { access: "write" });
  const asked = await call(w.t, token, "delete_run", { run_id: w.runId });
  await w.decide(asked.request_id, false);
  expect(
    await call(w.t, token, "check_request", { request_id: asked.request_id }),
  ).toMatchObject({ status: "refused", message: expect.stringContaining("denied") });
  expect(await w.runs()).toHaveLength(1);
});

test("an agent out of credits is refused before anyone is asked", async () => {
  const w = await world();
  const { token } = await connect(w.t, w.alice, { access: "write" });
  await spendAll(w.t, w.alice.workspaceId);
  expect(await call(w.t, token, "create_run", w.argsOf("create_run"))).toEqual({
    status: "refused",
    message: expect.stringContaining("out of credits"),
  });
  expect(await w.pending()).toEqual([]);
  expect(await w.runs()).toHaveLength(1);
});

test("two agents with the same name do not share requests", async () => {
  const w = await world();
  const first = await connect(w.t, w.alice, { access: "write" });
  const second = await connect(w.t, w.alice, { access: "write" });
  expect(first.connection.name).toBe(second.connection.name);

  const args = { run_id: w.runId, idempotency_key: "k1" };
  const asked = await call(w.t, first.token, "delete_run", args);
  const peek = { request_id: asked.request_id };
  expect(await call(w.t, second.token, "check_request", peek)).toEqual({
    error: expect.stringContaining("Request not found"),
  });
  const own = await call(w.t, second.token, "delete_run", args);
  expect(own.status).toBe("needs_approval");
  expect(own.request_id).not.toBe(asked.request_id);

  // Disconnecting one leaves the other's request alone.
  await w.alice.as.mutation(api.connections.disconnect, {
    connectionId: second.connection._id,
  });
  expect((await w.pending()).map(({ _id }) => _id)).toEqual([asked.request_id]);
});

// ---------------------------------------------------------------------------
// Requests of an agent that is gone
// ---------------------------------------------------------------------------

test("disconnecting cancels what the agent was waiting for", async () => {
  const w = await world();
  const { token, connection } = await connect(w.t, w.alice, { access: "write" });
  const asked = await call(w.t, token, "delete_run", { run_id: w.runId });
  await w.alice.as.mutation(api.connections.disconnect, {
    connectionId: connection._id,
  });

  expect(await w.pending()).toEqual([]);
  expect(await w.decide(asked.request_id, true)).toMatchObject({
    status: "refused",
    reason: NOT_CONNECTED,
  });
  expect(await w.runs()).toHaveLength(1);
  expect(
    (await w.t.run((ctx) => ctx.db.query("activity").collect())).at(-1),
  ).toMatchObject({ result: "refused", reason: NOT_CONNECTED });
});

test("a request cannot be approved after the agent signed itself out", async () => {
  const w = await world();
  const { token, tokens, clientId } = await connect(w.t, w.alice, {
    access: "write",
  });
  const asked = await call(w.t, token, "delete_run", { run_id: w.runId });
  await w.t.fetch("/mcp/oauth/revoke", {
    method: "POST",
    body: new URLSearchParams({
      token: tokens.refresh_token,
      client_id: clientId,
    }).toString(),
  });

  expect(await w.decide(asked.request_id, true)).toMatchObject({
    status: "refused",
    reason: NOT_CONNECTED,
  });
  expect(await w.runs()).toHaveLength(1);
});

// ---------------------------------------------------------------------------
// API keys
// ---------------------------------------------------------------------------

test("an API key is stored hashed, listed without it, and revocable", async () => {
  const { t, alice } = await world();
  const key = await alice.as.action(api.connections.createApiKey, {
    name: "  Nightly script ",
    access: "read",
  });
  expect((await send(t, key, rpc("tools/list"))).status).toBe(200);

  const { connections } = await alice.as.query(api.connections.list, {});
  expect(connections).toMatchObject([
    { kind: "apiKey", name: "Nightly script", access: "read" },
  ]);
  expect(connections[0].lastUsedAt).toBe(Date.now());
  const stored = await t.query(components.mcp.grants.list, {
    userId: connections[0]._id,
  });
  const secret = key.slice("mcp_sk_".length);
  expect(secret).toHaveLength(64);
  expect(JSON.stringify([connections, stored])).not.toContain(secret);
  // Its hash is the only thing that finds it.
  const verify = (hash: string) =>
    t.query(components.mcp.tokens.verify, { hash, now: Date.now() });
  expect(await verify(key)).toBeNull();

  await alice.as.mutation(api.connections.disconnect, {
    connectionId: connections[0]._id,
  });
  expect((await send(t, key, rpc("tools/list"))).status).toBe(401);
});

test("an API key needs a name and a signed-in person", async () => {
  const { t, alice } = await world();
  const key = { name: " ", access: "read" } as const;
  await expect(
    alice.as.action(api.connections.createApiKey, key),
  ).rejects.toThrow("Give the key a name");
  await expect(
    t.action(api.connections.createApiKey, { ...key, name: "Key" }),
  ).rejects.toThrow("Unauthorized");
});

// ---------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------

const { connection: PER_CONNECTION, workspace: PER_WORKSPACE } =
  agentAccess.requestsPerMinute;

test("each connection has a request limit", async () => {
  const { t, alice } = await world();
  const { token } = await connect(t, alice);
  const other = await connect(t, alice);
  const status = async (key = token) =>
    (await send(t, key, rpc("tools/list"))).status;
  for (let i = 0; i < PER_CONNECTION; i++) expect(await status()).toBe(200);

  const limited = await send(t, token, rpc("tools/list"));
  expect(limited.status).toBe(429);
  expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
  expect(await status(other.token)).toBe(200);
  vi.setSystemTime(Date.now() + MINUTE);
  expect(await status()).toBe(200);
});

test("connections of one workspace share a larger limit", async () => {
  const { t, alice, bob } = await world();
  const connections = Math.ceil(PER_WORKSPACE / PER_CONNECTION) + 1;
  const statuses: number[] = [];
  for (let i = 0; i < connections; i++) {
    const { token } = await connect(t, alice);
    for (let sent = 0; sent < PER_CONNECTION; sent++) {
      statuses.push((await send(t, token, rpc("tools/list"))).status);
    }
  }
  expect(statuses.filter((status) => status === 200)).toHaveLength(PER_WORKSPACE);
  expect(statuses.at(-1)).toBe(429);
  const { token } = await connect(t, bob);
  expect((await send(t, token, rpc("tools/list"))).status).toBe(200);
});

test("a batch cannot carry many calls past the limit", async () => {
  const { t, alice } = await world();
  const { token } = await connect(t, alice);
  const batch = [callTool("list_runs"), callTool("list_runs")];
  expect((await send(t, token, batch)).status).toBe(400);
});

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

test("results are small and hold only what is listed", async () => {
  const w = await world();
  const { token } = await connect(w.t, w.alice);
  await w.t.run((ctx) => ctx.db.patch(w.runId, { instruction: "x".repeat(2000) }));
  for (let i = 0; i < 60; i++) {
    await w.t.run(async (ctx) => {
      const run = (await ctx.db.get(w.runId))!;
      await ctx.db.insert("runs", omit(run, ["_id", "_creationTime"]));
    });
  }
  const listed = async (args: object) =>
    (await call(w.t, token, "list_runs", args)).runs as Record<string, string>[];
  expect(await listed({})).toHaveLength(10);
  expect(await listed({ limit: 1e9 })).toHaveLength(50);
  expect(await listed({ limit: -1 })).toHaveLength(1);
  const [run] = await listed({});
  expect(Object.keys(run).sort()).toEqual([
    "created_at",
    "id",
    "instruction",
    "status",
  ]);
  expect(run.instruction).toHaveLength(200);
  expect(await call(w.t, token, "get_run", { run_id: w.runId })).toEqual({
    id: w.runId,
    instruction: "x".repeat(2000),
    status: "failed",
    created_at: "2026-01-15T10:00:00.000Z",
    output: "Alice's private output",
  });
});

// file-chat: start
test("an agent can list, search and read files, of its workspace only", async () => {
  const w = await world();
  const { fileId } = await storeFile(
    w.t,
    w.alice,
    "handbook.pdf",
    "Refunds take 14 days.",
    { page: 3 },
  );
  const url = `http://localhost:3000/dashboard/files/${fileId}`;
  const { token } = await connect(w.t, w.alice);

  const file = {
    id: fileId,
    name: "handbook.pdf",
    status: "ready",
    uploaded_at: expect.any(String),
    url,
  };
  expect(await call(w.t, token, "list_files")).toEqual({ files: [file], total: 1 });
  expect(await call(w.t, token, "search_files", { query: "refund" })).toEqual({
    passages: [
      {
        file_id: fileId,
        file_name: "handbook.pdf",
        url: `${url}?passage=0`,
        page: 3,
        text: "Refunds take 14 days.",
      },
    ],
  });
  expect(await call(w.t, token, "read_file", { file_id: fileId })).toEqual({
    ...file,
    text: "Refunds take 14 days.",
  });

  const { token: bobs } = await connect(w.t, w.bob);
  expect(await call(w.t, bobs, "list_files")).toEqual({ files: [], total: 0 });
  expect(await call(w.t, bobs, "search_files", { query: "refund" })).toEqual({
    passages: [],
  });
  expect(await call(w.t, bobs, "read_file", { file_id: fileId })).toEqual({
    error: expect.stringContaining("File not found"),
  });
});
// file-chat: end

test("every action that writes is a tool that needs write access", () => {
  const tools = Object.entries(mcp.options.tools);
  const writing = tools.filter(([, tool]) => tool.scope === "write");
  expect(writing.map(([name]) => name)).toEqual(WRITE_TOOLS);
  expect(writing).toHaveLength(
    Object.values(writeActions).filter((action) => !("overMcp" in action)).length,
  );
  for (const [, tool] of tools) {
    expect(tool.annotations?.readOnlyHint).toBe(tool.scope === "read");
  }
  expect(mcp.lint()).toEqual([]);
});

test("agents' names are not used to tell them apart internally", async () => {
  const { t, alice } = await world();
  const { connection } = await connect(t, alice);
  expect(
    await t.mutation(internal.connections.admit, { connectionId: connection._id }),
  ).toMatchObject({
    actor: { caller: { kind: "agent", connectionId: connection._id } },
  });
});
