"use client";

import { useState } from "react";
import { useMutation } from "convex/react";
import { Check, Loader2, ShieldAlert, X } from "lucide-react";
import { toast } from "sonner";

import { writeActions } from "@/config/actions";
import { api } from "../../../convex/_generated/api";
import type { Approval } from "../../../convex/approvals";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { errorMessage, timeAgo } from "@/lib/utils";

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

/** Exactly what will run, with what an id in it stands for. */
export function ApprovalRequest({ approval }: { approval: Approval }) {
  return (
    <div className="space-y-1 rounded-md bg-background/60 px-3 py-2 text-sm">
      {Object.entries(approval.args).map(([name, value]) => (
        <p key={name} className="whitespace-pre-wrap break-words">
          <span className="text-muted-foreground">{name}: </span>
          {typeof value === "string" ? value : JSON.stringify(value)}
        </p>
      ))}
      {approval.summary ? (
        <p className="break-words text-muted-foreground">
          “{approval.summary}”
        </p>
      ) : null}
    </div>
  );
}

const RESULTS: Partial<Record<Approval["status"], string>> = {
  done: "Approved and done",
  denied: "Denied. Nothing was changed.",
  expired: "This request had expired. Nothing was changed.",
};

export function ApprovalCard({ approval }: { approval: Approval }) {
  const decide = useMutation(api.approvals.decide);
  const [isBusy, setIsBusy] = useState(false);

  const handleDecision = async (approve: boolean) => {
    setIsBusy(true);
    try {
      const { status, reason } = await decide({
        approvalId: approval._id,
        approve,
      });
      if (status === "refused") {
        toast.error("Approved, but it could not be done", {
          description: reason,
        });
      } else {
        toast.success(RESULTS[status]);
      }
    } catch (error) {
      toast.error(errorMessage(error, "Failed to record your decision."));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <Card className="border-amber-500/40 bg-amber-500/5">
      <CardContent className="space-y-3 py-4">
        <div className="flex items-center gap-2 text-sm font-medium">
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-500" />
          {callerName(approval.caller)} asks to:{" "}
          {writeActions[approval.action].label.toLowerCase()}
        </div>
        <ApprovalRequest approval={approval} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            Asked {timeAgo(approval.requestedAt)}. Expires{" "}
            {new Date(approval.expiresAt).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
            . Nothing happens until you approve.
          </p>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={isBusy}
              onClick={() => handleDecision(false)}
            >
              <X className="mr-1 h-3.5 w-3.5" />
              Deny
            </Button>
            <Button
              size="sm"
              disabled={isBusy}
              onClick={() => handleDecision(true)}
            >
              {isBusy ? (
                <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="mr-1 h-3.5 w-3.5" />
              )}
              Approve
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
