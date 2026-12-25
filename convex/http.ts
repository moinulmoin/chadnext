import { httpRouter } from "convex/server";

import { authComponent, createAuth } from "./auth";
import { registerAgentRoutes } from "./mcp"; // agent-access
import { receivePolarEvent } from "./polarWebhook";

const http = httpRouter();

authComponent.registerRoutes(http, createAuth);

registerAgentRoutes(http); // agent-access

http.route({
  path: "/polar/events",
  method: "POST",
  handler: receivePolarEvent,
});

export default http;
