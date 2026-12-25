import { api } from "../convex/_generated/api";
import type { setup, signIn } from "./convex";

type Test = ReturnType<typeof setup>;
type User = Awaited<ReturnType<typeof signIn>>;

export const SITE_URL = "https://test.convex.site";
const REDIRECT_URI = "http://localhost:9999/callback";
const VERIFIER = "v".repeat(43);

export type Tokens = { access_token: string; refresh_token: string };

const form = (fields: Record<string, string>) => ({
  method: "POST",
  body: new URLSearchParams(fields).toString(),
});

async function challenge() {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(VERIFIER),
  );
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

/** What a client does up to the connect screen. */
export async function startConnecting(t: Test, name: string, scope?: string) {
  const registered = await t.fetch("/mcp/oauth/register", {
    method: "POST",
    body: JSON.stringify({ client_name: name, redirect_uris: [REDIRECT_URI] }),
  });
  const { client_id: clientId } = await registered.json();
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    code_challenge: await challenge(),
    code_challenge_method: "S256",
    state: "state-1",
    ...(scope ? { scope } : {}),
  });
  const { headers } = await t.fetch(`/mcp/oauth/authorize?${query}`, {
    redirect: "manual",
  });
  const screen = new URL(headers.get("location")!);
  return { clientId, screen, requestId: screen.searchParams.get("request")! };
}

export async function getTokens(
  t: Test,
  clientId: string,
  fields: Record<string, string>,
) {
  return await t.fetch(
    "/mcp/oauth/token",
    form({ client_id: clientId, ...fields }),
  );
}

/** The whole way in: the client asks, the person approves, it gets tokens. */
export async function connect(
  t: Test,
  user: User,
  {
    name = "Claude",
    access = "read",
    scope,
  }: { name?: string; access?: "read" | "write"; scope?: string } = {},
) {
  const { clientId, requestId } = await startConnecting(t, name, scope);
  const back = new URL(
    await user.as.action(api.connections.decideRequest, { requestId, access }),
  );
  const response = await getTokens(t, clientId, {
    grant_type: "authorization_code",
    code: back.searchParams.get("code")!,
    code_verifier: VERIFIER,
    redirect_uri: REDIRECT_URI,
  });
  const tokens: Tokens = await response.json();
  const { connections } = await user.as.query(api.connections.list, {});
  return { clientId, tokens, token: tokens.access_token, connection: connections[0] };
}

export const send = (t: Test, token: string | null, body: unknown) =>
  t.fetch("/mcp", {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(body),
  });

export const rpc = (method: string, params: object = {}) => ({
  jsonrpc: "2.0",
  id: 1,
  method,
  params,
});

export const callTool = (name: string, args: object = {}) =>
  rpc("tools/call", { name, arguments: args });

/** The result of a tool call: its data, or the error the agent reads. */
export async function call(
  t: Test,
  token: string,
  name: string,
  args: object = {},
): Promise<Record<string, unknown>> {
  const response = await send(t, token, callTool(name, args));
  if (response.status !== 200) return { httpStatus: response.status };
  const { result } = await response.json();
  return result.isError
    ? { error: result.content[0].text }
    : result.structuredContent;
}
