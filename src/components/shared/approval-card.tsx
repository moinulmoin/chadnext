"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useMutation } from "convex/react";
import { Check, X } from "lucide-react";
import { toast } from "sonner";

import { writeActions } from "@/config/actions";
import { creditCosts } from "@/config/subscription";
import { api } from "../../../convex/_generated/api";
import type { Approval } from "../../../convex/approvals";
import { Button } from "@/components/ui/button";
import { cn, errorMessage } from "@/lib/utils";

/** Tells apart two connections with the same name. */
export const shortId = (connectionId: string) => connectionId.slice(4, 8);

/** What is acting for the user, as the approval and activity pages name it. */
export function callerName(caller: Approval["caller"], userName = "You") {
  switch (caller.kind) {
    case "person":
      return userName;
    case "sigma":
      return "Sigma";
    case "agent":
      return `${caller.name} #${shortId(caller.connectionId)}`;
  }
}

/** "Sigma wants to start a run" */
export const askedFor = (approval: Approval) =>
  writeActions[approval.action].label.toLowerCase();

const COSTS: Partial<Record<Approval["action"], number>> = {
  createRun: creditCosts.run,
  retryRun: creditCosts.run,
};

/** What saying yes does, and what it costs. */
function effectOf(action: Approval["action"]) {
  const { effect } = writeActions[action];
  const cost = COSTS[action];
  return cost
    ? `Uses ${cost} credit${cost === 1 ? "" : "s"}. ${effect}`
    : effect;
}

/**
 * Exactly what will run. An id is left out when there is a name for what it
 * stands for; anything else an action was given is listed under it.
 */
export function ApprovalRequest({
  approval,
  className,
}: {
  approval: Approval;
  className?: string;
}) {
  const { instruction, ...rest } = approval.args;
  const main =
    typeof instruction === "string" ? instruction : approval.summary;
  const details = Object.entries(rest).filter(
    ([name]) => !(approval.summary && name.endsWith("Id")),
  );
  return (
    <>
      {main ? (
        <p className={cn("whitespace-pre-wrap wrap-anywhere", className)}>
          {main}
        </p>
      ) : null}
      {details.map(([name, value]) => (
        <p key={name} className="mt-1 text-sm whitespace-pre-wrap wrap-anywhere">
          {name}: {typeof value === "string" ? value : JSON.stringify(value)}
        </p>
      ))}
    </>
  );
}

/** What became of a request, once it has been answered. */
export function ApprovalOutcome({ approval }: { approval: Approval }) {
  const { action, status, reason, resultId } = approval;
  const isDone = status === "done";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="inline-flex items-center gap-1.5 font-medium">
        {isDone ? (
          <Check className="size-4 text-brand-text" />
        ) : (
          <X className="size-4 text-muted-foreground" />
        )}
        {isDone
          ? writeActions[action].done
          : status === "denied"
            ? "You said no. Nothing changed."
            : status === "expired"
              ? "Not answered in time. Nothing changed."
              : `Could not be done. ${reason ?? ""}`}
      </span>
      {isDone && (action === "createRun" || action === "retryRun") ? (
        <Link
          href={`/dashboard/runs/${resultId}`}
          className="font-medium text-brand-text underline underline-offset-4"
        >
          Open the run
        </Link>
      ) : null}
    </div>
  );
}

/**
 * Something is waiting for the person. The brand colour marks this and the
 * main button, and nothing else.
 */
export function ApprovalCard({
  approval,
  compact = false,
}: {
  approval: Approval;
  /** For the narrow column next to the page. */
  compact?: boolean;
}) {
  const decide = useMutation(api.approvals.decide);
  const [isBusy, setIsBusy] = useState(false);
  const { yes, no, done } = writeActions[approval.action];
  const who = callerName(approval.caller);
  const title = useId();

  const handleDecision = async (approve: boolean) => {
    setIsBusy(true);
    try {
      const { status, reason } = await decide({
        approvalId: approval._id,
        approve,
      });
      if (status === "refused") {
        toast.error("That could not be done", { description: reason });
      } else if (status === "expired") {
        toast.error("This request had expired. Nothing changed.");
      } else if (!compact) {
        // The chat says it itself.
        toast.success(status === "done" ? done : "Nothing changed");
      }
    } catch (error) {
      toast.error(errorMessage(error, "Your answer could not be saved."));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <section
      aria-labelledby={title}
      className={cn(
        "flex flex-col rounded-2xl bg-primary text-primary-foreground",
        compact ? "p-4" : "p-5 sm:p-6",
      )}
    >
      <div id={title}>
        <p className="text-sm wrap-anywhere">
          {who} wants to {askedFor(approval)}
        </p>
        <ApprovalRequest
          approval={approval}
          className={cn(
            "mt-1 font-heading leading-snug font-semibold",
            (approval.args.instruction ?? approval.summary ?? "").length > 160
              ? "text-base"
              : compact
                ? "text-lg"
                : "text-xl sm:text-2xl",
          )}
        />
      </div>
      <p className="mt-1.5 text-sm">
        {effectOf(approval.action)} Expires{" "}
        {new Date(approval.expiresAt).toLocaleString("en-US", {
          weekday: "short",
          hour: "numeric",
          minute: "2-digit",
        })}
        .
      </p>
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <Button
          size="lg"
          className="bg-primary-foreground px-5 text-(--brand) hover:bg-primary-foreground/85"
          disabled={isBusy}
          onClick={() => handleDecision(true)}
        >
          {yes}
        </Button>
        <Button
          size="lg"
          variant="ghost"
          className="hover:bg-primary-foreground/12 hover:text-primary-foreground dark:hover:bg-primary-foreground/12"
          disabled={isBusy}
          onClick={() => handleDecision(false)}
        >
          {no}
        </Button>
      </div>
    </section>
  );
}
