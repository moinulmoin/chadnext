import { ExternalLink } from "lucide-react";

import type { Lookup } from "../../../convex/connectors";
import { Step } from "@/components/sigma/step";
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
  const isDone = output !== undefined || failed;
  return (
    <div className="space-y-1">
      <Step state={!isDone ? "working" : note ? "problem" : "done"} note={note}>
        {isDone ? `Looked in ${service}` : `Looking in ${service}…`}
      </Step>
      {links.map(({ title, url }) => (
        <a
          key={url}
          href={url}
          target="_blank"
          rel="noreferrer"
          className="ml-5.5 flex max-w-full items-center gap-1.5 text-[13px] underline underline-offset-4"
        >
          <ExternalLink className="size-3.5 shrink-0" />
          <span className="truncate">{title}</span>
        </a>
      ))}
    </div>
  );
}
