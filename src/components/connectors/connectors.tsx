"use client";

import { useState } from "react";
import Link from "next/link";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { useAction } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { AlertCircle, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import { LoadingTile, Notice, Page, Tile } from "@/components/shared/page";
import { Button } from "@/components/ui/button";
import { siteConfig } from "@/config/site";
import { errorMessage, timeAgo } from "@/lib/utils";

type Service = FunctionReturnType<typeof api.connectors.list>["services"][number];

const STATUS: Record<Service["status"], string> = {
  off: "Not connected",
  connected: "Connected",
  reconnect: "Needs reconnecting",
  failed: "Did not connect",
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
      toast.error(errorMessage(error, `${name} could not be connected.`));
    }
    setIsBusy(false);
  };

  const handleDisconnect = async () => {
    setIsBusy(true);
    try {
      await disconnect({ service: key });
      toast.success(`${name} disconnected`);
    } catch (error) {
      toast.error(errorMessage(error, `${name} could not be disconnected.`));
    }
    setIsBusy(false);
  };

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4">
      <span
        aria-hidden="true"
        className="grid size-11 shrink-0 place-items-center rounded-lg bg-muted font-heading text-lg font-semibold"
      >
        {name[0]}
      </span>
      <div className="min-w-0 flex-1 basis-52">
        <p className="flex flex-wrap items-baseline gap-x-2.5">
          <span className="font-medium">{name}</span>
          <span
            className={
              isConnected
                ? "inline-flex items-center gap-1 text-[13px] text-brand-text"
                : "text-[13px] text-muted-foreground"
            }
          >
            {isConnected ? <Check className="size-3.5" /> : null}
            {STATUS[status]}
          </span>
        </p>
        <p className="text-sm text-muted-foreground">
          {finds}
          {isConnected && connectedAt
            ? `. Connected ${timeAgo(connectedAt)}, ${
                lastUsedAt ? `last used ${timeAgo(lastUsedAt)}` : "not used yet"
              }`
            : null}
        </p>
        {problem ? (
          <p className="mt-1 flex items-start gap-1.5 text-sm">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
            {isConnected ? `Last attempt: ${problem}` : problem}
          </p>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        {isConnected ? null : (
          <Button
            size="lg"
            // Reconnecting is something that needs the person.
            variant={status === "off" ? "outline" : "default"}
            disabled={isBusy}
            onClick={handleConnect}
          >
            {isBusy ? <Loader2 className="animate-spin" /> : null}
            {status === "off"
              ? "Connect"
              : status === "failed"
                ? "Try again"
                : "Reconnect"}
          </Button>
        )}
        {isConnected || status === "reconnect" ? (
          <Button
            size="lg"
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
    <Page
      title="Connectors"
      description="Link a service you use, and Sigma can look things up in it. It cannot change anything there, and nobody else can use your connection."
    >
      {expired ? (
        <Notice>
          That sign-in was too old, already used, or started by someone else.
          Nothing was connected. Press Connect to start again.
        </Notice>
      ) : null}
      {data && !data.canLookUp ? (
        <Notice tone="info">
          You can connect services now, but Sigma needs an AI key to look
          things up in them.
        </Notice>
      ) : null}
      {data?.services.length ? (
        <Tile className="py-1 sm:py-2">
          <ul className="divide-y">
            {data.services.map((service) => (
              <ServiceRow key={service.key} service={service} />
            ))}
          </ul>
        </Tile>
      ) : data ? (
        <Tile>
          <p className="text-muted-foreground">No services are set up.</p>
        </Tile>
      ) : isError ? (
        <Notice>Your connections could not be loaded. Reload to try again.</Notice>
      ) : (
        <LoadingTile label="Loading connectors" />
      )}
      <p className="max-w-prose px-1 text-sm text-muted-foreground">
        Disconnecting works at once and deletes the saved sign-in. Chats that
        already quoted a service keep the quote. To let Claude, Cursor or a
        script use {siteConfig.name}, see{" "}
        <Link
          href="/dashboard/agents"
          className="text-foreground underline underline-offset-4"
        >
          Connected agents
        </Link>
        .
      </p>
    </Page>
  );
}
