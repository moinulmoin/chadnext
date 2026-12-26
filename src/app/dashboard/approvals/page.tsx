"use client";

import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";

import { api } from "../../../../convex/_generated/api";
import {
  ApprovalCard,
  ApprovalOutcome,
  ApprovalRequest,
  askedFor,
  callerName,
} from "@/components/shared/approval-card";
import { LoadingTile, Notice, Page, Tile } from "@/components/shared/page";
import { approvalExpiryHours } from "@/config/actions";
import { timeAgo } from "@/lib/utils";

export default function ApprovalsPage() {
  const pending = useQuery(convexQuery(api.approvals.listPending, {}));
  const decided = useQuery(convexQuery(api.approvals.listDecided, {}));

  return (
    <Page
      title="Approvals"
      description={`Sigma and your connected agents ask here before they change anything. A request you do not answer expires after ${approvalExpiryHours} hours.`}
    >
      {pending.isError ? (
        <Notice>Your requests could not be loaded. Reload to try again.</Notice>
      ) : pending.isPending ? (
        <LoadingTile label="Loading requests" />
      ) : pending.data.length === 0 ? (
        <Tile>
          <h2 className="text-lg font-semibold">Nothing is waiting</h2>
          <p className="mt-1 text-muted-foreground">
            When Sigma or an agent wants to change something, its request shows
            up here.
          </p>
        </Tile>
      ) : (
        pending.data.map((approval) => (
          <ApprovalCard key={approval._id} approval={approval} />
        ))
      )}
      {decided.data?.length ? (
        <Tile>
          <h2 className="text-lg font-semibold">Answered</h2>
          <ul className="divide-y">
            {decided.data.map((approval) => (
              <li key={approval._id} className="space-y-1 py-3.5 last:pb-0">
                <ApprovalRequest approval={approval} className="font-medium" />
                <p className="text-[13px] text-muted-foreground wrap-anywhere">
                  {callerName(approval.caller)} asked to {askedFor(approval)}{" "}
                  {timeAgo(approval.requestedAt)}
                </p>
                <ApprovalOutcome approval={approval} />
              </li>
            ))}
          </ul>
        </Tile>
      ) : null}
    </Page>
  );
}
