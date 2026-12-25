import {
  auth,
  createMCPClient,
  MCPClientError,
  MCPClientOAuthError,
  type MCPClient,
  type OAuthClientInformation,
  type OAuthTokens,
} from "@ai-sdk/mcp";

import {
  connectorLimits,
  connectorServices,
  type ConnectorService,
} from "../src/config/connectors";
import { siteConfig } from "../src/config/site";
import { siteUrl } from "./auth";

/**
 * Talking to a service: signing in, looking something up, signing out. Nothing
 * here reads the database; the rules are in convex/connectors.ts.
 *
 * Errors from a service, and from the libraries that talk to it, can contain
 * tokens and page text. They are never logged or passed on: everything thrown
 * here is a ServiceError with text of our own.
 */

export class ServiceError extends Error {
  constructor(
    message: string,
    /** The service no longer accepts what we hold: only signing in helps. */
    readonly signInAgain = false,
  ) {
    super(message);
  }
}

export function getService(key: string): ConnectorService | null {
  if (!Object.keys(connectorServices).includes(key)) return null;
  const service = connectorServices[key];
  return service.ownApp && !ownAppOf(key, service) ? null : service;
}

function ownAppOf(
  key: string,
  { ownApp }: ConnectorService,
): OAuthClientInformation | undefined {
  const prefix = `CONNECTOR_${key.toUpperCase()}_CLIENT`;
  const client_id = process.env[`${prefix}_ID`];
  const client_secret = process.env[`${prefix}_SECRET`];
  if (!ownApp || !client_id || !client_secret) return undefined;
  return { client_id, client_secret, issuer: ownApp.issuer };
}

// ---------------------------------------------------------------------------
// Limits, and errors people can read
// ---------------------------------------------------------------------------

type Fetch = typeof globalThis.fetch;

/** Runs `work` within the limits, and turns what goes wrong into a ServiceError. */
async function reach<Result>(
  { name }: ConnectorService,
  work: (fetch: Fetch) => Promise<Result>,
): Promise<Result> {
  const controller = new AbortController();
  let tooLarge = false;
  const limitedFetch: Fetch = async (input, init) => {
    const { signal } = controller;
    const response = await fetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    });
    if (!response.body) return response;
    let bytes = 0;
    const body = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, stream) {
          bytes += chunk.byteLength;
          if (bytes > connectorLimits.bytes) {
            tooLarge = true;
            stream.error(new Error("Response too large"));
          } else {
            stream.enqueue(chunk);
          }
        },
      }),
    );
    const { status, statusText, headers } = response;
    return new Response(body, { status, statusText, headers });
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new ServiceError(`${name} did not answer in time.`));
      controller.abort();
    }, connectorLimits.seconds * 1000);
  });
  try {
    return await Promise.race([work(limitedFetch), timeout]);
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    if (tooLarge) {
      throw new ServiceError(`${name} sent more than Sigma can read.`);
    }
    if (MCPClientOAuthError.isInstance(error)) {
      throw new ServiceError(`${name} did not accept the sign-in. Try again.`);
    }
    const status = MCPClientError.isInstance(error) ? error.statusCode : undefined;
    if (status === 401) {
      throw new ServiceError(`${name} no longer accepts this connection.`, true);
    }
    if (status === 429) {
      throw new ServiceError(`${name} is getting too many requests. Try again in a minute.`);
    }
    if (status !== undefined && status < 500) {
      throw new ServiceError(`${name} did not accept the request.`);
    }
    throw new ServiceError(`${name} could not be reached. Try again later.`);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------

/** Everything secret about a connection. Only ever stored encrypted. */
export type Secrets = { client: OAuthClientInformation; tokens: OAuthTokens };

/** Where a service sends the browser back to. */
export const callbackUrl = `${siteUrl}/dashboard/connectors/callback`;

type OAuthState = {
  client?: OAuthClientInformation;
  tokens?: OAuthTokens;
  verifier?: string;
  state?: string;
};

/** Runs one step of OAuth and returns what came of it. */
async function oauth(
  service: ConnectorService,
  held: OAuthState,
  fetchFn: Fetch,
  callback?: { code: string; issuer?: string },
) {
  const result: OAuthState & { url?: string; rejected?: boolean } = { ...held };
  await auth(
    {
      redirectUrl: callbackUrl,
      clientMetadata: {
        client_name: siteConfig.name,
        client_uri: siteUrl,
        redirect_uris: [callbackUrl],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      },
      state: () => held.state ?? "",
      clientInformation: () => result.client,
      saveClientInformation: (client) => void (result.client = client),
      codeVerifier: () => held.verifier ?? "",
      saveCodeVerifier: (verifier) => void (result.verifier = verifier),
      tokens: () => result.tokens,
      saveTokens: (tokens) => void (result.tokens = tokens),
      invalidateCredentials: () => {
        result.rejected = true;
        result.tokens = undefined;
      },
      redirectToAuthorization: (url) => void (result.url = url.toString()),
    },
    {
      serverUrl: service.url,
      scope: service.scope,
      authorizationCode: callback?.code,
      callbackIssuer: callback?.issuer,
      fetchFn,
    },
  );
  return result;
}

const CLIENT_REFUSED = ["invalid_client", "unauthorized_client"];

const oauthCode = (error: unknown) =>
  (error as { constructor?: { errorCode?: unknown } })?.constructor?.errorCode;

/** Starts a sign-in: the address to send the person to, and what to keep. */
export async function startSignIn(
  key: string,
  service: ConnectorService,
  state: string,
  registered: OAuthClientInformation | undefined,
) {
  return await reach(service, async (fetchFn) => {
    const { url, verifier, client } = await oauth(
      service,
      { state, client: ownAppOf(key, service) ?? registered },
      fetchFn,
    );
    if (!url || !verifier || !client) throw new Error("Sign-in did not start");
    return { url, verifier, client };
  });
}

export async function finishSignIn(
  service: ConnectorService,
  held: { client: OAuthClientInformation; verifier: string },
  callback: { code: string; issuer?: string },
): Promise<Secrets> {
  return await reach(service, async (fetchFn) => {
    const { client, tokens } = await oauth(service, held, fetchFn, callback);
    if (!client || !tokens) throw new Error("No tokens");
    return { client, tokens };
  });
}

export async function refreshTokens(
  service: ConnectorService,
  { client, tokens }: Secrets,
): Promise<Secrets> {
  const expired = new ServiceError(
    `Your sign-in to ${service.name} has expired.`,
    true,
  );
  if (!tokens.refresh_token) throw expired;
  return await reach(service, async (fetchFn) => {
    let result;
    try {
      result = await oauth(service, { client, tokens }, fetchFn);
    } catch (error) {
      if (CLIENT_REFUSED.includes(oauthCode(error) as string)) throw expired;
      throw error;
    }
    if (result.rejected) throw expired;
    // Without new tokens it went on to start a new sign-in: it was unreachable.
    if (result.url || !result.tokens) throw new Error("Not refreshed");
    return { client, tokens: result.tokens };
  });
}

/** Tells the service to forget the tokens, where it has a way to. */
export async function revokeTokens(
  service: ConnectorService,
  { client, tokens }: Secrets,
): Promise<void> {
  const issuer = new URL(tokens.authorization_server ?? service.url);
  const path = issuer.pathname.replace(/\/$/, "");
  await reach(service, async (fetchFn) => {
    for (const wellKnown of [
      `/.well-known/oauth-authorization-server${path}`,
      `${path}/.well-known/openid-configuration`,
    ]) {
      const response = await fetchFn(new URL(wellKnown, issuer.origin), {
        redirect: "error",
      });
      if (!response.ok) continue;
      const { revocation_endpoint: endpoint } = await response.json();
      if (typeof endpoint !== "string") continue;
      // The same place the tokens came from, so they are not sent elsewhere.
      const home = new URL(tokens.token_endpoint ?? issuer).origin;
      if (new URL(endpoint).origin !== home) return;
      for (const kind of ["refresh_token", "access_token"] as const) {
        const token = tokens[kind];
        if (!token) continue;
        await fetchFn(endpoint, {
          method: "POST",
          redirect: "error",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token,
            token_type_hint: kind,
            client_id: client.client_id,
            ...(client.client_secret
              ? { client_secret: client.client_secret }
              : {}),
          }).toString(),
        });
      }
      return;
    }
  });
}

// ---------------------------------------------------------------------------
// Looking things up
// ---------------------------------------------------------------------------

/** One of a service's tools as the model sees it. */
export type LookupTool = {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
};

async function withClient<Result>(
  service: ConnectorService,
  { tokens }: Secrets,
  work: (client: MCPClient) => Promise<Result>,
): Promise<Result> {
  return await reach(service, async (fetchFn) => {
    const client = await createMCPClient({
      transport: {
        type: "http",
        url: service.url,
        headers: { Authorization: `Bearer ${tokens.access_token}` },
        fetch: fetchFn,
        // Ending the session would make every answer wait for one more request.
        terminateSessionOnClose: false,
      },
      onUncaughtError: () => {},
    });
    try {
      return await work(client);
    } finally {
      await client.close();
    }
  });
}

/** The tools Sigma may use, and no others, whatever the server offers. */
export async function listLookups(
  service: ConnectorService,
  secrets: Secrets,
): Promise<LookupTool[]> {
  const found = await withClient(service, secrets, async (client) => {
    const tools: LookupTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const result = await client.listTools({ params: { cursor } });
      for (const { name, description, inputSchema } of result.tools) {
        if (service.lookups.includes(name)) {
          tools.push({ name, description, inputSchema });
        }
      }
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return tools;
  });
  if (found.length === 0) {
    throw new ServiceError(
      `${service.name} does not offer the lookups this app uses.`,
    );
  }
  if (JSON.stringify(found).length > 300_000) {
    throw new ServiceError(`${service.name} sent more than Sigma can read.`);
  }
  return found;
}

export type Link = { title: string; url: string };
export type Found = {
  text: string;
  links: Link[];
  /** The service answered that it could not do this. */
  failed: boolean;
  cut: boolean;
};

/** JSON-RPC: invalid arguments, and not found. */
const NOT_POSSIBLE = [-32602, -32002];

export async function callLookup(
  service: ConnectorService,
  secrets: Secrets,
  tool: string,
  input: Record<string, unknown>,
): Promise<Found> {
  const { text, failed } = await withClient(service, secrets, async (client) => {
    try {
      const result = await client.callTool({ name: tool, arguments: input });
      return { text: textOf(result), failed: result.isError === true };
    } catch (error) {
      // An answer such as "no such issue", which can help Sigma to try again.
      if (MCPClientError.isInstance(error) && NOT_POSSIBLE.includes(error.code!)) {
        return { text: error.message, failed: true };
      }
      throw error;
    }
  });
  const { characters } = connectorLimits;
  return {
    text: text.slice(0, characters),
    links: findLinks(text, service.linksTo),
    failed,
    cut: text.length > characters,
  };
}

type Content = { type: string; text?: string; resource?: { text?: string } };

function textOf(result: Awaited<ReturnType<MCPClient["callTool"]>>): string {
  const { content, structuredContent } = result as {
    content?: Content[];
    structuredContent?: unknown;
  };
  const text = (content ?? [])
    .map((part) => part.text ?? part.resource?.text ?? "")
    .filter(Boolean)
    .join("\n\n");
  return text || (structuredContent ? JSON.stringify(structuredContent) : "");
}

const MAX_LINKS = 10;

/** Addresses of pages in the service, with their titles where it gives them. */
export function findLinks(text: string, sites: string[]): Link[] {
  const links = new Map<string, string>();
  const add = (address: string, title?: unknown) => {
    if (!URL.canParse(address)) return;
    const { protocol, hostname, username, href } = new URL(address);
    const isTheirs = sites.some(
      (site) => hostname === site || hostname.endsWith(`.${site}`),
    );
    if (protocol !== "https:" || username || !isTheirs) return;
    if (links.has(href) || links.size >= MAX_LINKS) return;
    const name = typeof title === "string" ? title.trim().slice(0, 120) : "";
    links.set(href, name || hostname);
  };
  const walk = (value: unknown) => {
    if (typeof value !== "object" || value === null) return;
    const { url, title, name } = value as Record<string, unknown>;
    if (typeof url === "string") add(url, title ?? name);
    Object.values(value).forEach(walk);
  };
  try {
    walk(JSON.parse(text));
  } catch {
    // Not JSON.
  }
  for (const [address] of text.matchAll(/https:\/\/[^\s"'<>()[\]{}\\|]+/g)) {
    add(address.replace(/[.,;:!?]+$/, ""));
  }
  return [...links].map(([url, title]) => ({ url, title }));
}

// ---------------------------------------------------------------------------
// Encryption
// ---------------------------------------------------------------------------

const bytesOf = (text: string) => new TextEncoder().encode(text);

async function encryptionKey() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET is not set");
  const material = await crypto.subtle.importKey(
    "raw",
    bytesOf(secret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(),
      info: bytesOf("connector-secrets"),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** `owner` is needed again to open it, so a copy is useless to anyone else. */
export async function seal(value: unknown, owner: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: bytesOf(owner) },
    await encryptionKey(),
    bytesOf(JSON.stringify(value)),
  );
  const bytes = [...iv, ...new Uint8Array(sealed)];
  return btoa(bytes.map((byte) => String.fromCharCode(byte)).join(""));
}

/** Null when it cannot be opened, such as after the secret was changed. */
export async function unseal<Value>(
  sealed: string,
  owner: string,
): Promise<Value | null> {
  const bytes = Uint8Array.from(atob(sealed), (char) => char.charCodeAt(0));
  try {
    const opened = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes.slice(0, 12),
        additionalData: bytesOf(owner),
      },
      await encryptionKey(),
      bytes.slice(12),
    );
    return JSON.parse(new TextDecoder().decode(opened));
  } catch {
    return null;
  }
}
