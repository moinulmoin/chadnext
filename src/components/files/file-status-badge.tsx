import type { FileInfo } from "../../../convex/files";
import { Badge } from "@/components/ui/badge";

const STATUS = {
  reading: {
    label: "Reading",
    className:
      "animate-pulse border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400",
  },
  ready: {
    label: "Ready",
    className:
      "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  },
  failed: {
    label: "Failed",
    className: "border-destructive/40 bg-destructive/10 text-destructive",
  },
};

export function FileStatusBadge({ status }: { status: FileInfo["status"] }) {
  const { label, className } = STATUS[status];
  return (
    <Badge variant="outline" className={className}>
      {label}
    </Badge>
  );
}
