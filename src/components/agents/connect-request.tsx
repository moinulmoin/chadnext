"use client";

import { useState } from "react";
import Link from "next/link";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { useAction } from "convex/react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import {
  AccessChoice,
  type AgentAccess,
} from "@/components/agents/access-choice";
import { Tile } from "@/components/shared/page";
import { Button } from "@/components/ui/button";
import { siteConfig } from "@/config/site";
import { errorMessage } from "@/lib/utils";

/** Says where approving leads, which an agent cannot fake like its name. */
function destination(redirectUri: string) {
  const { protocol, hostname, host } = new URL(redirectUri);
  if (["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
    return "an app on this computer";
  }
  return protocol === "https:" ? host : `an app that opens ${protocol}// links`;
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Tile className="w-full max-w-lg sm:p-8">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="mt-2 text-muted-foreground">{children}</p>
    </Tile>
  );
}

export function ConnectRequest({ requestId }: { requestId: string }) {
  const { data: request, isPending, isError } = useQuery(
    convexQuery(api.connections.getRequest, { requestId }),
  );
  const decide = useAction(api.connections.decideRequest);
  const [access, setAccess] = useState<AgentAccess>("read");
  const [decided, setDecided] = useState<"connected" | "denied" | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const handleDecision = async (choice: AgentAccess | null) => {
    setIsBusy(true);
    try {
      const url = await decide({ requestId, access: choice });
      setDecided(choice ? "connected" : "denied");
      window.location.assign(url);
    } catch (error) {
      toast.error(errorMessage(error, "Could not record your decision."));
      setIsBusy(false);
    }
  };

  if (decided) {
    return (
      <Message title={decided === "connected" ? "Connected" : "Not connected"}>
        Go back to your agent. You can manage connections on the{" "}
        <Link href="/dashboard/agents" className="underline underline-offset-4">
          Connected agents
        </Link>{" "}
        page.
      </Message>
    );
  }
  if (isPending) return <Message title="Loading...">One moment.</Message>;
  if (isError) {
    return <Message title="Something went wrong">Reload the page to try again.</Message>;
  }
  // Settling the request empties it a moment before the action returns.
  if (!request) {
    return isBusy ? (
      <Message title="Connecting...">One moment.</Message>
    ) : (
      <Message title="This request has expired">
        Nothing was connected. Start again from your agent.
      </Message>
    );
  }

  return (
    <Tile className="w-full max-w-lg space-y-6 sm:p-8">
      <div>
        <h1 className="text-2xl leading-tight font-semibold wrap-anywhere sm:text-3xl">
          Connect “{request.clientName}” to {siteConfig.name}?
        </h1>
        <p className="mt-2 text-muted-foreground">
          The agent chose this name itself. Only continue if you just started
          connecting it.
        </p>
      </div>
      <dl className="space-y-1.5 border-y py-4 text-sm">
        {[
          ["Sends you back to", destination(request.redirectUri)],
          ["Signed in as", request.email],
          ["Workspace", request.workspaceName],
        ].map(([term, detail]) => (
          <div key={term} className="flex justify-between gap-4">
            <dt className="shrink-0 text-muted-foreground">{term}</dt>
            <dd className="min-w-0 text-right font-medium wrap-anywhere">
              {detail}
            </dd>
          </div>
        ))}
      </dl>
      <AccessChoice
        value={access}
        onChange={setAccess}
        canWrite={request.canAskToWrite}
      />
      <div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="lg"
            disabled={isBusy}
            onClick={() => handleDecision(access)}
          >
            Connect
          </Button>
          <Button
            size="lg"
            variant="ghost"
            disabled={isBusy}
            onClick={() => handleDecision(null)}
          >
            Don&apos;t connect
          </Button>
        </div>
        <p className="mt-3 text-[13px] text-muted-foreground">
          You can disconnect it at any time under Connected agents.
        </p>
      </div>
    </Tile>
  );
}
