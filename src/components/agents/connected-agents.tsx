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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
      <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md border bg-muted/50 px-3 py-2 text-xs">
        {text}
      </code>
      <Button
        type="button"
        variant="outline"
        size="icon"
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
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0 space-y-1 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          <span className="break-all font-medium">{connection.name}</span>
          <span className="font-mono text-xs text-muted-foreground">
            #{shortId(connection._id)}
          </span>
          <Badge variant="outline">
            {connection.access === "write" ? "Read and write" : "Read only"}
          </Badge>
        </p>
        <p className="text-xs text-muted-foreground">
          {isKey ? "Created" : "Connected"} {timeAgo(connection.connectedAt)} ·{" "}
          {connection.lastUsedAt
            ? `last used ${timeAgo(connection.lastUsedAt)}`
            : "never used"}
        </p>
      </div>
      <Button
        size="sm"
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
    return <p className="py-3 text-sm text-muted-foreground">{empty}</p>;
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
      <div className="space-y-3 rounded-md border border-amber-500/40 bg-amber-500/5 p-4 text-sm">
        <p className="font-medium">Copy your key now. It is not shown again.</p>
        <CopyLine text={apiKey} label="Copy the API key" />
        <Button size="sm" variant="outline" onClick={() => setApiKey(null)}>
          Done
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={handleCreate} className="space-y-4 rounded-md border p-4">
      <div className="space-y-2">
        <Label htmlFor="key-name">Name of the new key</Label>
        <Input
          id="key-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Nightly script"
          maxLength={60}
          required
        />
      </div>
      <AccessChoice value={access} onChange={setAccess} />
      <Button type="submit" size="sm" disabled={isBusy || !name.trim()}>
        Create key
      </Button>
    </form>
  );
}

export function ConnectedAgents() {
  const { data, isError } = useQuery(convexQuery(api.connections.list, {}));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Connected agents</h1>
        <p className="text-sm text-muted-foreground">
          Agents and scripts that can use {siteConfig.name} for you. Disconnecting
          one works at once, and cancels what it is waiting for you to approve.
        </p>
        {/* connectors: start */}
        <p className="text-sm text-muted-foreground">
          To let Sigma look things up in a service you use, see{" "}
          <Link href="/dashboard/connectors" className="underline underline-offset-4">
            Connectors
          </Link>
          .
        </p>
        {/* connectors: end */}
      </div>

      {!data ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {isError
              ? "Failed to load connections. Please try again."
              : "Loading connections..."}
          </CardContent>
        </Card>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Connect an agent</CardTitle>
              <CardDescription>
                Add this address to your agent as a remote MCP server. It opens
                a page here where you choose what it may do.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <CopyLine text={data.serverUrl} label="Copy the server address" />
              <p className="text-xs text-muted-foreground">In Claude Code:</p>
              <CopyLine
                text={`claude mcp add --transport http ${siteConfig.name.toLowerCase()} ${data.serverUrl}`}
                label="Copy the Claude Code command"
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Agents</CardTitle>
            </CardHeader>
            <CardContent>
              <ConnectionList
                connections={data.connections.filter(({ kind }) => kind === "agent")}
                empty="No agents are connected."
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>API keys</CardTitle>
              <CardDescription>
                For scripts. Send a key to the same address as{" "}
                <code>Authorization: Bearer</code>. It works until you revoke it.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <ConnectionList
                connections={data.connections.filter(({ kind }) => kind === "apiKey")}
                empty="No API keys."
              />
              <NewApiKey />
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
