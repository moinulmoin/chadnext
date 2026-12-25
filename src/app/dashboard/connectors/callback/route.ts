import type { NextRequest } from "next/server";

import { fetchAuthAction } from "@/lib/auth-server";
import { api } from "../../../../../convex/_generated/api";

/** Where a service sends the browser back to after someone signs in to it. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  // The backend checks that the person signed in here is the one who started.
  const isTheirs = await fetchAuthAction(api.connectors.finishConnecting, {
    state: params.get("state") ?? "",
    code: params.get("code") ?? undefined,
    issuer: params.get("iss") ?? undefined,
  }).catch(() => false);
  return new Response(null, {
    status: 303,
    headers: {
      Location: `/dashboard/connectors${isTheirs ? "" : "?expired=1"}`,
      // The address holds the sign-in code.
      "Referrer-Policy": "no-referrer",
    },
  });
}
