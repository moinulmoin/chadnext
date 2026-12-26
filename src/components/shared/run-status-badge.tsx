import { AlertCircle, Check, Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";

import type { Doc } from "../../../convex/_generated/dataModel";

type RunStatus = Doc<"runs">["status"];

const RUN_STATUS: Record<
  RunStatus,
  { label: string; icon: typeof Check; className: string; spins?: boolean }
> = {
  queued: {
    label: "Waiting to start",
    icon: Loader2,
    className: "text-muted-foreground",
    spins: true,
  },
  running: {
    label: "Writing",
    icon: Loader2,
    className: "text-brand-text",
    spins: true,
  },
  succeeded: { label: "Done", icon: Check, className: "text-muted-foreground" },
  failed: {
    label: "Did not finish",
    icon: AlertCircle,
    className: "text-destructive",
  },
};

export function RunStatusBadge({ status }: { status: RunStatus }) {
  const { label, icon: Icon, className, spins } = RUN_STATUS[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-[13px] whitespace-nowrap",
        className,
      )}
    >
      <Icon className={cn("size-3.5", spins && "animate-spin")} />
      {label}
    </span>
  );
}
