"use client";

import { useState, type ReactNode } from "react";
import { ConvexQueryClient } from "@convex-dev/react-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { convex } from "@/components/shared/convex-provider";

/**
 * TanStack Query is the default client data layer. Convex subscriptions
 * flow through it via the official `@convex-dev/react-query` adapter
 * (`convexQuery`), so live server data and any external API data share one
 * cache, one devtools story, and the suspense patterns React 19 users expect.
 */
export default function QueryProvider({ children }: { children: ReactNode }) {
  const [client] = useState(() => {
    const convexQueryClient = new ConvexQueryClient(convex);
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          queryKeyHashFn: convexQueryClient.hashFn(),
          queryFn: convexQueryClient.queryFn(),
          // Convex data is live-subscribed; nothing needs refetch windows.
          staleTime: Infinity,
          refetchOnWindowFocus: false,
        },
      },
    });
    convexQueryClient.connect(queryClient);
    return queryClient;
  });

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
