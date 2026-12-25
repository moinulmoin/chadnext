import { AlertTriangle, ExternalLink, Loader2, Search } from "lucide-react";

import type { Lookup } from "../../../convex/connectors";
import { Card, CardContent } from "@/components/ui/card";
import { connectorServices } from "@/config/connectors";

/** The service a tool belongs to, or null for Sigma's own tools. */
export function lookupService(toolName: string): string | null {
  const key = Object.keys(connectorServices).find((service) =>
    toolName.startsWith(`${service}_`),
  );
  return key ? connectorServices[key].name : null;
}

/** Where Sigma looked, with links the backend has checked. */
export function LookupCard({
  service,
  output,
  failed,
}: {
  service: string;
  output?: Lookup;
  failed: boolean;
}) {
  const links = output && "links" in output ? output.links : [];
  const note = failed ? `${service} could not be used.` : output?.note;
  return (
    <Card className="border-dashed bg-muted/40">
      <CardContent className="space-y-1.5 py-3 text-sm">
        <p className="flex items-center gap-2 text-xs font-medium">
          {output || failed ? (
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
          )}
          {output || failed ? `Looked in ${service}` : `Looking in ${service}…`}
        </p>
        {links.map(({ title, url }) => (
          <a
            key={url}
            href={url}
            target="_blank"
            rel="noreferrer"
            className="flex max-w-full items-center gap-1.5 underline underline-offset-4"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{title}</span>
          </a>
        ))}
        {note ? (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0 text-amber-500" />
            {note}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
