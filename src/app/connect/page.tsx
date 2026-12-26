import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { ConnectRequest } from "@/components/agents/connect-request";
import { AppMark } from "@/components/shared/app-mark";
import { agentAccess } from "@/config/agents";
import { isAuthenticated } from "@/lib/auth-server";

export const metadata: Metadata = {
  title: "Connect an agent",
  robots: { index: false },
};

/** Where the MCP server sends a person to approve an agent. */
export default async function ConnectPage({
  searchParams,
}: {
  searchParams: Promise<{ request?: string | string[] }>;
}) {
  if (!agentAccess.enabled) notFound();
  const { request } = await searchParams;
  const requestId = typeof request === "string" ? request : "";
  if (!(await isAuthenticated())) {
    const next = `/connect?request=${encodeURIComponent(requestId)}`;
    redirect(`/login?next=${encodeURIComponent(next)}`);
  }
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-desk px-4 py-8">
      <AppMark />
      <ConnectRequest requestId={requestId} />
    </main>
  );
}
