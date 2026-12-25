import { httpRouter } from "convex/server";

import { authComponent, createAuth } from "./auth";
import { receivePolarEvent } from "./polarWebhook";

const http = httpRouter();

authComponent.registerRoutes(http, createAuth);

http.route({
  path: "/polar/events",
  method: "POST",
  handler: receivePolarEvent,
});

export default http;
