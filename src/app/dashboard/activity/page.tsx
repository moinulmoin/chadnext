"use client";

import Link from "next/link";
import { usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { api } from "../../../../convex/_generated/api";
import { callerName } from "@/components/shared/approval-card";
import { LoadingTile, Page, Tile } from "@/components/shared/page";
import { Button } from "@/components/ui/button";
import { writeActions } from "@/config/actions";
import { connectorActions } from "@/config/connectors"; // connectors
import { cn, runTitle } from "@/lib/utils";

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
  deleteRun: "/dashboard/runs",
  addFile: "/dashboard/files", // file-chat
  deleteFile: "/dashboard/files", // file-chat
};

const RESULTS: Record<Entry["result"], string> = {
  done: "Done",
  waiting: "Asked you first",
  denied: "You said no",
  expired: "Not answered in time",
  refused: "Not possible",
  failed: "Did not work", // connectors
};

/** What it was about, by name. Something deleted has no name any more. */
function Target({ entry }: { entry: Entry }) {
  const { action, target, targetName } = entry;
  const page = PAGES[action];
  if (!target) return null;
  if (!page) return <>{target}</>;
  if (!targetName) return <>since deleted</>;
  return (
    <Link
      href={`${page}/${encodeURIComponent(target)}`}
      className="underline underline-offset-4 hover:text-foreground"
    >
      {runTitle(targetName)}
    </Link>
  );
}

export default function ActivityPage() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.activity.list,
    {},
    { initialNumItems: PAGE_SIZE },
  );

  return (
    <Page
      title="Activity"
      description="Who did what in this workspace, and everything that was asked for and not done."
    >
      {status === "LoadingFirstPage" ? (
        <LoadingTile label="Loading activity" />
      ) : results.length === 0 ? (
        <Tile>
          <h2 className="text-lg font-semibold">Nothing yet</h2>
          <p className="mt-1 text-muted-foreground">
            Everything you, Sigma or an agent changes is listed here.
          </p>
        </Tile>
      ) : (
        <Tile className="py-2 sm:py-3">
          <ul className="divide-y">
            {results.map((entry) => (
              <li
                key={entry._id}
                className="flex flex-wrap items-baseline gap-x-6 gap-y-1 py-3.5"
              >
                <div className="min-w-0 flex-1 basis-64">
                  <p className="wrap-anywhere">
                    <span className="font-medium">{labelOf(entry.action)}</span>
                    {entry.target ? (
                      <span className="text-muted-foreground">
                        {": "}
                        <Target entry={entry} />
                      </span>
                    ) : null}
                  </p>
                  <p className="text-[13px] text-muted-foreground wrap-anywhere">
                    {callerName(entry.caller, entry.userName)}
                    {entry.caller.kind === "person"
                      ? null
                      : ` for ${entry.userName}`}
                    {", "}
                    {new Date(entry.at).toLocaleString("en-US", {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                  </p>
                </div>
                <div className="text-sm sm:max-w-60 sm:text-right">
                  <p
                    className={cn(
                      entry.result === "done"
                        ? "text-muted-foreground"
                        : "font-medium",
                    )}
                  >
                    {RESULTS[entry.result]}
                    {entry.result === "done" && entry.hadApproval
                      ? `, approved by ${entry.userName}`
                      : null}
                  </p>
                  {entry.reason ? (
                    <p className="text-[13px] text-muted-foreground">
                      {entry.reason}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Tile>
      )}
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <Button
          variant="outline"
          disabled={status === "LoadingMore"}
          onClick={() => loadMore(PAGE_SIZE)}
        >
          Show more
        </Button>
      ) : null}
    </Page>
  );
}
