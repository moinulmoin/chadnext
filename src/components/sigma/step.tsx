import type { ReactNode } from "react";
import { AlertCircle, Check, Loader2 } from "lucide-react";

/** One quiet line about something Sigma did on the way to an answer. */
export function Step({
  state,
  note,
  children,
}: {
  state: "working" | "done" | "problem";
  note?: string;
  children: ReactNode;
}) {
  const Icon =
    state === "working" ? Loader2 : state === "done" ? Check : AlertCircle;
  return (
    <div className="flex items-start gap-2 text-[13px] text-muted-foreground">
      <Icon
        className={`mt-0.5 size-3.5 shrink-0 ${state === "working" ? "animate-spin" : ""}`}
      />
      <div className="min-w-0 wrap-anywhere">
        {children}
        {note ? <p className="text-foreground">{note}</p> : null}
      </div>
    </div>
  );
}
