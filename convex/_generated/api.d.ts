/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as actions from "../actions.js";
import type * as activity from "../activity.js";
import type * as aiConfig from "../aiConfig.js";
import type * as approvals from "../approvals.js";
import type * as auth from "../auth.js";
import type * as billing from "../billing.js";
import type * as connections from "../connections.js";
import type * as connectorClient from "../connectorClient.js";
import type * as connectors from "../connectors.js";
import type * as credits from "../credits.js";
import type * as crons from "../crons.js";
import type * as email from "../email.js";
import type * as fileText from "../fileText.js";
import type * as files from "../files.js";
import type * as http from "../http.js";
import type * as mcp from "../mcp.js";
import type * as membership from "../membership.js";
import type * as polarWebhook from "../polarWebhook.js";
import type * as rateLimiter from "../rateLimiter.js";
import type * as runs from "../runs.js";
import type * as seed from "../seed.js";
import type * as sigma from "../sigma.js";
import type * as signIn from "../signIn.js";
import type * as users from "../users.js";
import type * as workspaces from "../workspaces.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  actions: typeof actions;
  activity: typeof activity;
  aiConfig: typeof aiConfig;
  approvals: typeof approvals;
  auth: typeof auth;
  billing: typeof billing;
  connections: typeof connections;
  connectorClient: typeof connectorClient;
  connectors: typeof connectors;
  credits: typeof credits;
  crons: typeof crons;
  email: typeof email;
  fileText: typeof fileText;
  files: typeof files;
  http: typeof http;
  mcp: typeof mcp;
  membership: typeof membership;
  polarWebhook: typeof polarWebhook;
  rateLimiter: typeof rateLimiter;
  runs: typeof runs;
  seed: typeof seed;
  sigma: typeof sigma;
  signIn: typeof signIn;
  users: typeof users;
  workspaces: typeof workspaces;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  agent: import("@convex-dev/agent/_generated/component.js").ComponentApi<"agent">;
  betterAuth: import("@convex-dev/better-auth/_generated/component.js").ComponentApi<"betterAuth">;
  mcp: import("@convex-dev/mcp/_generated/component.js").ComponentApi<"mcp">;
  polar: import("@convex-dev/polar/_generated/component.js").ComponentApi<"polar">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  resend: import("@convex-dev/resend/_generated/component.js").ComponentApi<"resend">;
};
