/**
 * Services people can link so that Sigma can look things up in them. The app
 * and the backend (convex/) both read this file, so keep it free of imports.
 * How to add one: content/docs/connectors.mdx.
 */
export type ConnectorService = {
  name: string;
  /** What Sigma can find there, shown on the Connectors page. */
  finds: string;
  /** The service's own hosted MCP server. */
  url: string;
  /** What to ask for when signing in. Left out: whatever the service suggests. */
  scope?: string;
  /**
   * The server's tools that Sigma may use. List only ones that change nothing,
   * and check that in the service's documentation: what the server says about
   * its own tools is not taken into account.
   */
  lookups: string[];
  /** Sites that results may link to, subdomains included. */
  linksTo: string[];
  /**
   * Only for a service that does not let apps register themselves. It stays
   * hidden until CONNECTOR_<KEY>_CLIENT_ID and CONNECTOR_<KEY>_CLIENT_SECRET
   * are set. `issuer` is the one in its OAuth metadata.
   */
  ownApp?: { issuer: string };
};

/** Keys are lowercase letters and digits, and are stored with a connection. */
export const connectorServices: Record<string, ConnectorService> = {
  notion: {
    name: "Notion",
    finds: "Pages and databases",
    url: "https://mcp.notion.com/mcp",
    lookups: ["notion-search", "notion-fetch"],
    linksTo: ["notion.so", "notion.com"],
  },
  linear: {
    name: "Linear",
    finds: "Issues, comments and projects",
    url: "https://mcp.linear.app/mcp",
    scope: "read",
    lookups: [
      "list_issues",
      "get_issue",
      "list_comments",
      "list_projects",
      "get_project",
    ],
    linksTo: ["linear.app"],
  },
};

export const connectorLimits = {
  /** For each step: starting or finishing a sign-in, renewing it, a lookup. */
  seconds: 20,
  /** Of a result that Sigma gets to read. */
  characters: 20_000,
  /** Of any response; a larger one is an error. */
  bytes: 2_000_000,
};

/** What the activity log calls these. None of them can need approval. */
export const connectorActions = {
  connectService: "Connect a service",
  disconnectService: "Disconnect a service",
  lookUp: "Look something up",
} as const;
