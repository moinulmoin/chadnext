"use client";

import { useState } from "react";
import Link from "next/link"; // connectors
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import {
  AccessChoice,
  type AgentAccess,
} from "@/components/agents/access-choice";
import { shortId } from "@/components/shared/approval-card";
import { LoadingTile, Notice, Page, Tile } from "@/components/shared/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { siteConfig } from "@/config/site";
import { errorMessage, timeAgo } from "@/lib/utils";

type Connection = FunctionReturnType<
  typeof api.connections.list
>["connections"][number];

function CopyLine({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 overflow-x-auto rounded-lg bg-muted px-3 py-2.5 font-mono text-[13px] whitespace-nowrap">
        {text}
      </code>
      <Button
        type="button"
        variant="outline"
        size="icon-lg"
        aria-label={label}
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        }}
      >
        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      </Button>
    </div>
  );
}

function ConnectionRow({ connection }: { connection: Connection }) {
  const disconnect = useMutation(api.connections.disconnect);
  const [isBusy, setIsBusy] = useState(false);
  const isKey = connection.kind === "apiKey";

  const handleDisconnect = async () => {
    setIsBusy(true);
    try {
      await disconnect({ connectionId: connection._id });
      toast.success(isKey ? "Key revoked" : "Disconnected");
    } catch (error) {
      toast.error(errorMessage(error, "Failed to disconnect."));
      setIsBusy(false);
    }
  };

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3.5">
      <div className="min-w-0 flex-1 basis-52">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium break-all">{connection.name}</span>
          <span className="text-[13px] text-muted-foreground">
            #{shortId(connection._id)}
          </span>
        </p>
        <p className="text-sm text-muted-foreground">
          {connection.access === "write" ? "Read and write" : "Read only"}.{" "}
          {isKey ? "Created" : "Connected"} {timeAgo(connection.connectedAt)},{" "}
          {connection.lastUsedAt
            ? `last used ${timeAgo(connection.lastUsedAt)}`
            : "not used yet"}
        </p>
      </div>
      <Button
        size="lg"
        variant="outline"
        disabled={isBusy}
        onClick={handleDisconnect}
      >
        {isKey ? "Revoke" : "Disconnect"}
      </Button>
    </li>
  );
}

function ConnectionList({
  connections,
  empty,
}: {
  connections: Connection[];
  empty: string;
}) {
  if (connections.length === 0) {
    return <p className="mt-2 text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="divide-y">
      {connections.map((connection) => (
        <ConnectionRow key={connection._id} connection={connection} />
      ))}
    </ul>
  );
}

function NewApiKey() {
  const createApiKey = useAction(api.connections.createApiKey);
  const [name, setName] = useState("");
  const [access, setAccess] = useState<AgentAccess>("read");
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsBusy(true);
    try {
      setApiKey(await createApiKey({ name, access }));
      setName("");
      setAccess("read");
    } catch (error) {
      toast.error(errorMessage(error, "Failed to create the key."));
    } finally {
      setIsBusy(false);
    }
  };

  if (apiKey) {
    return (
      <div className="space-y-3 rounded-xl bg-primary p-4 text-primary-foreground [&_code]:bg-background [&_code]:text-foreground [&_button]:text-foreground">
        <p className="font-medium">Copy your key now. It is not shown again.</p>
        <CopyLine text={apiKey} label="Copy the API key" />
        <Button variant="outline" onClick={() => setApiKey(null)}>
          Done
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleCreate} className="max-w-xl space-y-4 border-t pt-5">
      <div className="space-y-2">
        <Label htmlFor="key-name">Name of the new key</Label>
        <Input
          id="key-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Nightly script"
          maxLength={60}
          required
          className="h-10"
        />
      </div>
      <AccessChoice value={access} onChange={setAccess} />
      <Button type="submit" size="lg" disabled={isBusy || !name.trim()}>
        Create key
      </Button>
    </form>
  );
}

export function ConnectedAgents() {
  const { data, isError } = useQuery(convexQuery(api.connections.list, {}));

  return (
    <Page
      title="Connected agents"
      description={`Agents and scripts that can use ${siteConfig.name} for you. Disconnecting one works at once, and cancels what it is waiting for you to answer.`}
    >
      {!data ? (
        isError ? (
          <Notice>Your connections could not be loaded. Reload to try again.</Notice>
        ) : (
          <LoadingTile label="Loading connections" />
        )
      ) : (
        <>
          <Tile>
            <h2 className="text-lg font-semibold">Connect an agent</h2>
            <p className="mt-1 max-w-prose text-muted-foreground">
              Add this address to your agent as a remote MCP server. It opens a
              page here where you choose what it may do.
            </p>
            <div className="mt-4 space-y-3">
              <CopyLine text={data.serverUrl} label="Copy the server address" />
              <p className="text-sm text-muted-foreground">In Claude Code:</p>
              <CopyLine
                text={`claude mcp add --transport http ${siteConfig.name.toLowerCase()} ${data.serverUrl}`}
                label="Copy the Claude Code command"
              />
            </div>
          </Tile>
          <Tile>
            <h2 className="text-lg font-semibold">Agents</h2>
            <ConnectionList
              connections={data.connections.filter(({ kind }) => kind === "agent")}
              empty="No agents are connected."
            />
          </Tile>
          <Tile className="space-y-5">
            <div>
              <h2 className="text-lg font-semibold">API keys</h2>
              <p className="mt-1 max-w-prose text-muted-foreground">
                For scripts. Send a key to the same address as{" "}
                <code className="font-mono text-[0.85em]">
                  Authorization: Bearer
                </code>
                . It works until you revoke it.
              </p>
              <ConnectionList
                connections={data.connections.filter(({ kind }) => kind === "apiKey")}
                empty="You have no keys."
              />
            </div>
            <NewApiKey />
          </Tile>
        </>
      )}
      {/* connectors: start */}
      <p className="px-1 text-sm text-muted-foreground">
        To let Sigma look things up in a service you use, see{" "}
        <Link
          href="/dashboard/connectors"
          className="text-foreground underline underline-offset-4"
        >
          Connectors
        </Link>
        .
      </p>
      {/* connectors: end */}
    </Page>
  );
}
