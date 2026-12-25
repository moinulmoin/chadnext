"use client";

import Link from "next/link";
import { usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ArrowDown } from "lucide-react";

import { api } from "../../../../convex/_generated/api";
import { ActionResultBadge } from "@/components/shared/action-result-badge";
import { callerName } from "@/components/shared/approval-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { writeActions } from "@/config/actions";
import { connectorActions } from "@/config/connectors"; // connectors

const PAGE_SIZE = 25;

type Entry = FunctionReturnType<typeof api.activity.list>["page"][number];

const labelOf = (action: Entry["action"]) => {
  if (action in connectorActions) return connectorActions[action as keyof typeof connectorActions]; // connectors
  return writeActions[action as keyof typeof writeActions].label;
};

/** Where to see what an action wrote; deleted things have no page. */
const PAGES: Partial<Record<Entry["action"], string>> = {
  createRun: "/dashboard/runs",
  retryRun: "/dashboard/runs",
  addFile: "/dashboard/files", // file-chat
};

export default function ActivityPage() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.activity.list,
    {},
    { initialNumItems: PAGE_SIZE },
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Activity</h1>
        <p className="text-sm text-muted-foreground">
          Who created, retried or deleted something in this workspace, and every
          attempt that was denied or refused.
        </p>
      </div>

      {results.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {status === "LoadingFirstPage" ? "Loading activity..." : "No activity yet."}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="px-0 pb-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4">When</TableHead>
                  <TableHead className="px-4">Who</TableHead>
                  <TableHead className="px-4">Action</TableHead>
                  <TableHead className="px-4">On</TableHead>
                  <TableHead className="px-4">Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {results.map((entry) => (
                  <TableRow key={entry._id}>
                    <TableCell className="px-4 text-muted-foreground">
                      {new Date(entry.at).toLocaleString("en-US", {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </TableCell>
                    <TableCell className="px-4">
                      {callerName(entry.caller, entry.userName)}
                      {entry.caller.kind === "person" ? null : (
                        <span className="text-muted-foreground">
                          {" "}
                          for {entry.userName}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="px-4">
                      {labelOf(entry.action)}
                    </TableCell>
                    <TableCell className="px-4 font-mono text-xs">
                      {!entry.target ? (
                        "—"
                      ) : !PAGES[entry.action] ? (
                        entry.target
                      ) : (
                        <Link
                          href={`${PAGES[entry.action]}/${encodeURIComponent(entry.target)}`}
                          className="underline underline-offset-4"
                        >
                          {entry.target}
                        </Link>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-normal px-4">
                      <ActionResultBadge result={entry.result} />
                      {entry.result === "done" && entry.hadApproval ? (
                        <span className="ml-2 text-xs text-muted-foreground">
                          approved by {entry.userName}
                        </span>
                      ) : null}
                      {entry.reason ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {entry.reason}
                        </p>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {status === "CanLoadMore" ? (
              <div className="flex justify-end border-t px-4 py-3">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => loadMore(PAGE_SIZE)}
                >
                  Load more
                  <ArrowDown className="ml-2 h-4 w-4" />
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
