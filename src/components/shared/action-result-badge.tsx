import { Badge } from "@/components/ui/badge";

const RESULTS = {
  done: {
    label: "Done",
    className:
      "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  },
  waiting: {
    label: "Waiting for approval",
    className:
      "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400",
  },
  refused: {
    label: "Refused",
    className: "border-destructive/40 bg-destructive/10 text-destructive",
  },
  // connectors: start
  failed: {
    label: "Failed",
    className: "border-destructive/40 bg-destructive/10 text-destructive",
  },
  // connectors: end
  denied: { label: "Denied", className: "" },
  expired: { label: "Expired", className: "" },
};

export type ActionResult = keyof typeof RESULTS;

export function ActionResultBadge({ result }: { result: ActionResult }) {
  const { label, className } = RESULTS[result];
  return (
    <Badge variant="outline" className={className}>
      {label}
    </Badge>
  );
}
