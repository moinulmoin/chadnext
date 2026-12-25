"use client";

import Link from "next/link";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";

import { api } from "../../../../convex/_generated/api";
import {
  ActionResultBadge,
  type ActionResult,
} from "@/components/shared/action-result-badge";
import {
  ApprovalCard,
  ApprovalRequest,
  callerName,
} from "@/components/shared/approval-card";
import { Card, CardContent } from "@/components/ui/card";
import { approvalExpiryHours, writeActions } from "@/config/actions";
import { timeAgo } from "@/lib/utils";

function Note({ children }: { children: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="py-10 text-center text-sm text-muted-foreground">
        {children}
      </CardContent>
    </Card>
  );
}

export default function ApprovalsPage() {
  const pending = useQuery(convexQuery(api.approvals.listPending, {}));
  const decided = useQuery(convexQuery(api.approvals.listDecided, {}));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Approvals</h1>
        <p className="text-sm text-muted-foreground">
          What Sigma and other agents want to do for you. Approving does it once,
          exactly as shown. Requests expire after {approvalExpiryHours} hours.
        </p>
      </div>

      <section className="space-y-3">
        <h2 className="text-sm font-medium">Waiting for you</h2>
        {pending.isError ? (
          <Note>Failed to load approvals. Please try again.</Note>
        ) : pending.isPending ? (
          <Note>Loading approvals...</Note>
        ) : pending.data.length === 0 ? (
          <Note>Nothing is waiting for your approval.</Note>
        ) : (
          pending.data.map((approval) => (
            <ApprovalCard key={approval._id} approval={approval} />
          ))
        )}
      </section>

      {decided.data?.length ? (
        <section className="space-y-3">
          <h2 className="text-sm font-medium">Recent</h2>
          {decided.data.map((approval) => (
            <Card key={approval._id}>
              <CardContent className="space-y-3 py-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">
                    {writeActions[approval.action].label}
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · {callerName(approval.caller)} ·{" "}
                      {timeAgo(approval.requestedAt)}
                    </span>
                  </span>
                  <ActionResultBadge result={approval.status as ActionResult} />
                </div>
                <ApprovalRequest approval={approval} />
                {approval.reason ? (
                  <p className="text-sm text-destructive">{approval.reason}</p>
                ) : null}
                {approval.status === "done" && approval.action !== "deleteRun" ? (
                  <Link
                    href={`/dashboard/runs/${approval.resultId}`}
                    className="text-sm underline underline-offset-4"
                  >
                    Open the run
                  </Link>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </section>
      ) : null}
    </div>
  );
}
