"use client";

import { useState } from "react";
import Link from "next/link";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { siteConfig } from "@/config/site";
import { errorMessage, timeAgo } from "@/lib/utils";

type Service = FunctionReturnType<typeof api.connectors.list>["services"][number];

const STATUS = {
  off: { label: "Not connected", className: "text-muted-foreground" },
  connected: {
    label: "Connected",
    className:
      "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  },
  reconnect: {
    label: "Needs reconnecting",
    className:
      "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  },
  failed: {
    label: "Failed",
    className: "border-destructive/40 bg-destructive/10 text-destructive",
  },
};

function ServiceRow({ service }: { service: Service }) {
  const connect = useAction(api.connectors.connect);
  const disconnect = useAction(api.connectors.disconnect);
  const [isBusy, setIsBusy] = useState(false);
  const { key, name, finds, status, problem, connectedAt, lastUsedAt } = service;
  const isConnected = status === "connected";

  const handleConnect = async () => {
    setIsBusy(true);
    try {
      const url = await connect({ service: key });
      if (url) {
        // Stays busy until the browser has left.
        window.location.assign(url);
        return;
      }
    } catch (error) {
      toast.error(errorMessage(error, `Failed to connect ${name}.`));
    }
    setIsBusy(false);
  };

  const handleDisconnect = async () => {
    setIsBusy(true);
    try {
      await disconnect({ service: key });
      toast.success(`${name} disconnected`);
    } catch (error) {
      toast.error(errorMessage(error, `Failed to disconnect ${name}.`));
    }
    setIsBusy(false);
  };

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="min-w-0 flex-1 basis-60 space-y-1 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{name}</span>
          <Badge variant="outline" className={STATUS[status].className}>
            {STATUS[status].label}
          </Badge>
        </p>
        <p className="text-muted-foreground">{finds}</p>
        {problem ? (
          <p className="flex items-start gap-1.5 text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {isConnected ? `Last attempt: ${problem}` : problem}
          </p>
        ) : null}
        {isConnected && connectedAt ? (
          <p className="text-xs text-muted-foreground">
            Connected {timeAgo(connectedAt)} ·{" "}
            {lastUsedAt ? `last used ${timeAgo(lastUsedAt)}` : "never used"}
          </p>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        {isBusy ? (
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        ) : null}
        {isConnected ? null : (
          <Button size="sm" disabled={isBusy} onClick={handleConnect}>
            {status === "off"
              ? "Connect"
              : status === "failed"
                ? "Try again"
                : "Reconnect"}
          </Button>
        )}
        {isConnected || status === "reconnect" ? (
          <Button
            size="sm"
            variant="outline"
            disabled={isBusy}
            onClick={handleDisconnect}
          >
            Disconnect
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function Connectors({ expired }: { expired: boolean }) {
  const { data, isError } = useQuery(convexQuery(api.connectors.list, {}));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Connectors</h1>
        <p className="text-sm text-muted-foreground">
          Services that Sigma can look things up in for you. Sigma cannot change
          anything there, and nobody else can use your connection.
        </p>
        <p className="text-sm text-muted-foreground">
          To let Claude, Cursor or a script use {siteConfig.name}, see{" "}
          <Link href="/dashboard/agents" className="underline underline-offset-4">
            Connected agents
          </Link>
          .
        </p>
      </div>

      {expired ? (
        <p className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          That sign-in was too old, already used, or started by someone else.
          Nothing was connected. Press Connect to start again.
        </p>
      ) : null}

      {data && !data.canLookUp ? (
        <p className="rounded-md border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
          You can connect services now, but Sigma needs an AI key to look things
          up in them.
        </p>
      ) : null}

      <Card>
        <CardContent className="py-1">
          {data?.services.length ? (
            <ul className="divide-y">
              {data.services.map((service) => (
                <ServiceRow key={service.key} service={service} />
              ))}
            </ul>
          ) : (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {data
                ? "No services are set up."
                : isError
                  ? "Failed to load connectors. Please try again."
                  : "Loading connectors..."}
            </p>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Disconnecting works at once and deletes the saved sign-in. Chats that
        already quoted a service keep the quote.
      </p>
    </div>
  );
}
