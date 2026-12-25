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
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{children}</CardDescription>
      </CardHeader>
    </Card>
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
      <Message title={decided === "connected" ? "Connected" : "Denied"}>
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
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle className="break-words text-xl">
          Connect “{request.clientName}” to {siteConfig.name}?
        </CardTitle>
        <CardDescription>
          The agent chose this name itself. Only continue if you just started
          connecting it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <dl className="space-y-1 text-sm">
          {[
            ["Sends you back to", destination(request.redirectUri)],
            ["Signed in as", request.email],
            ["Workspace", request.workspaceName],
          ].map(([term, detail]) => (
            <div key={term} className="flex justify-between gap-4">
              <dt className="shrink-0 text-muted-foreground">{term}</dt>
              <dd className="min-w-0 break-words text-right">{detail}</dd>
            </div>
          ))}
        </dl>
        <AccessChoice
          value={access}
          onChange={setAccess}
          canWrite={request.canAskToWrite}
        />
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={isBusy}
            onClick={() => handleDecision(null)}
          >
            Deny
          </Button>
          <Button disabled={isBusy} onClick={() => handleDecision(access)}>
            Connect
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          You can disconnect it at any time under Connected agents.
        </p>
      </CardContent>
    </Card>
  );
}
