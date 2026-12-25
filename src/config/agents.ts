/**
 * Outside agents: MCP connections and API keys. The app and the backend
 * (convex/) both read this file, so keep it free of imports.
 */
export const agentAccess = {
  /** false turns off the MCP server, the connect screen and every API key. */
  enabled: true,
  /** MCP requests per minute. */
  requestsPerMinute: { connection: 60, workspace: 180 },
  /** Per person, API keys included. */
  maxConnections: 50,
};
