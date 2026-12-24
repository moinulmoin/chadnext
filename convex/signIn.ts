/**
 * Which sign-in methods work on this deployment, decided from its env vars.
 */

export type EmailDelivery = "email" | "terminal" | "off";

export const EMAIL_NOT_CONFIGURED =
  "Email is not configured on this deployment, so email sign-in is unavailable.";

const PLACEHOLDERS = new Set([
  "your-github-client-id",
  "your-github-client-secret",
  "re_your-resend-api-key",
]);

function setting(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value && !PLACEHOLDERS.has(value) ? value : undefined;
}

function isLoopback(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * "terminal" writes sign-in codes to the function logs, so it needs all of:
 * the opt-in that `pnpm dev` sets on local deployments, and a loopback address
 * for both the backend and the app. CONVEX_SITE_URL is set by Convex itself,
 * so a cloud deployment can never qualify, whatever its env vars say.
 */
export function emailDelivery(): EmailDelivery {
  if (setting("RESEND_API_KEY")) return "email";
  const appUrl =
    process.env.BETTER_AUTH_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "http://localhost:3000";
  const local =
    process.env.LOCAL_SIGN_IN_CODES === "true" &&
    isLoopback(process.env.CONVEX_SITE_URL) &&
    isLoopback(appUrl);
  return local ? "terminal" : "off";
}

export function githubCredentials() {
  const clientId = setting("GITHUB_CLIENT_ID");
  const clientSecret = setting("GITHUB_CLIENT_SECRET");
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}
