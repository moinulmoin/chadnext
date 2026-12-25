"use client";

import Link from "next/link";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { usePaginatedQuery } from "convex/react";
import { Plus } from "lucide-react";
import Markdown from "react-markdown";

import { api } from "../../../convex/_generated/api";
import type { Doc } from "../../../convex/_generated/dataModel";
import { CreditCells } from "@/components/dashboard/credit-cells";
import { GettingStarted } from "@/components/dashboard/getting-started";
import { NewRunDialog } from "@/components/dashboard/new-run-dialog";
import { OutOfCredits } from "@/components/dashboard/out-of-credits";
import { RetryRunButton } from "@/components/dashboard/retry-run-button";
import { ApprovalCard } from "@/components/shared/approval-card";
import { MARKDOWN_CLASSES } from "@/components/shared/markdown";
import { LoadingTile, Page, Tile } from "@/components/shared/page";
import { RunStatusBadge } from "@/components/shared/run-status-badge";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn, formatDay, runTitle, timeAgo } from "@/lib/utils";

const RUNS_LOOKED_AT = 20;
const APPROVALS_SHOWN = 2;
const FAILED_SHOWN = 2;

/** Null until the browser says what time it is there. */
function useGreeting(): string | null {
  // Any query will do: it is null on the server and never after that.
  if (useMediaQuery("all") === null) return null;
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  return "Good evening";
}

function LatestResult({ run }: { run: Doc<"runs"> }) {
  return (
    <Tile className="overflow-hidden pb-0 sm:pb-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">
            Latest result, {timeAgo(run.completedAt ?? run.createdAt)}
          </p>
          <h2 className="mt-0.5 text-xl font-semibold wrap-anywhere">
            {runTitle(run.instruction)}
          </h2>
        </div>
        <Button variant="outline" asChild>
          <Link href={`/dashboard/runs/${run._id}`}>Open</Link>
        </Button>
      </div>
      <div
        // Only a glimpse: its links would lead nowhere useful from here.
        inert
        className={cn(
          MARKDOWN_CLASSES,
          "mt-4 max-h-64 overflow-hidden mask-b-from-60% pb-5 text-[15px]",
        )}
      >
        <Markdown>{run.output ?? ""}</Markdown>
      </div>
    </Tile>
  );
}

export function Home() {
  const greeting = useGreeting();
  const { data: profile } = useQuery(convexQuery(api.users.getProfile, {}));
  const { data: credits } = useQuery(convexQuery(api.credits.getCredits, {}));
  const { data: waiting } = useQuery(
    convexQuery(api.approvals.listPending, {}),
  );
  const { results: runs, status } = usePaginatedQuery(
    api.runs.list,
    {},
    { initialNumItems: RUNS_LOOKED_AT },
  );

  const isLoading = status === "LoadingFirstPage" || waiting === undefined;
  const isNew = runs.length === 0;
  const firstName = profile?.name.trim().split(/\s+/)[0];
  const hello = isLoading
    ? "Home"
    : isNew
      ? "Welcome"
      : (greeting ?? "Home");
  const title =
    firstName && hello !== "Home" ? `${hello}, ${firstName}` : hello;

  const latest = runs.find((run) => run.status === "succeeded");
  const active = runs.filter(
    (run) => run.status === "queued" || run.status === "running",
  );
  const failed = runs
    .filter((run) => run.status === "failed")
    .slice(0, FAILED_SHOWN);
  const requests = waiting?.slice(0, APPROVALS_SHOWN) ?? [];

  if (isLoading) {
    return (
      <Page title={title}>
        <LoadingTile label="Loading" />
      </Page>
    );
  }

  return (
    <Page
      title={title}
      description={
        waiting.length === 1
          ? "One thing needs you."
          : waiting.length > 1
            ? `${waiting.length} things need you.`
            : isNew
              ? "Start with the step in colour. It takes about two minutes."
              : "Nothing needs you right now."
      }
      actions={
        isNew ? null : (
          <NewRunDialog>
            <Button size="lg">
              <Plus />
              New run
            </Button>
          </NewRunDialog>
        )
      }
    >
      {requests.length > 0 ? (
        <div
          className={cn("grid gap-3", requests.length > 1 && "@2xl:grid-cols-2")}
        >
          {requests.map((approval) => (
            <ApprovalCard key={approval._id} approval={approval} />
          ))}
        </div>
      ) : null}
      {waiting.length > requests.length ? (
        <Link
          href="/dashboard/approvals"
          className="inline-block px-1 text-sm font-medium underline underline-offset-4"
        >
          See all {waiting.length} requests
        </Link>
      ) : null}
      {credits?.outOfCredits ? (
        <OutOfCredits message={credits.outOfCredits} />
      ) : null}
      {isNew ? (
        <GettingStarted />
      ) : (
        <div className="grid items-start gap-3 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          {latest ? <LatestResult run={latest} /> : null}
          <div className="space-y-3">
            {active.length > 0 ? (
              <Tile>
                <h2 className="mb-2 text-lg font-semibold">Running now</h2>
                <ul className="space-y-3">
                  {active.map((run) => (
                    <li key={run._id}>
                      <Link
                        href={`/dashboard/runs/${run._id}`}
                        className="font-medium wrap-anywhere hover:underline hover:underline-offset-4"
                      >
                        {runTitle(run.instruction)}
                      </Link>
                      <div>
                        <RunStatusBadge status={run.status} />
                      </div>
                    </li>
                  ))}
                </ul>
              </Tile>
            ) : null}
            {failed.length > 0 ? (
              <Tile>
                <h2 className="mb-2 text-lg font-semibold">Did not finish</h2>
                <ul className="space-y-4">
                  {failed.map((run) => (
                    <li key={run._id}>
                      <Link
                        href={`/dashboard/runs/${run._id}`}
                        className="font-medium wrap-anywhere hover:underline hover:underline-offset-4"
                      >
                        {runTitle(run.instruction)}
                      </Link>
                      <p className="mt-0.5 line-clamp-3 text-sm text-muted-foreground wrap-anywhere">
                        {run.errorMessage}
                      </p>
                      <RetryRunButton
                        runId={run._id}
                        variant="outline"
                        className="mt-3"
                      />
                    </li>
                  ))}
                </ul>
              </Tile>
            ) : null}
            <NoFilesYet /> {/* file-chat */}
            {credits ? (
              <Link
                href="/dashboard/billing"
                className="block rounded-2xl bg-card p-5 hover:bg-accent/60 sm:p-6 lg:hidden"
              >
                <span className="font-heading text-3xl font-semibold tabular-nums">
                  {credits.balance.toLocaleString("en-US")}
                </span>{" "}
                <span className="text-muted-foreground">
                  of {credits.allowance.toLocaleString("en-US")} credits left
                </span>
                <CreditCells
                  balance={credits.balance}
                  allowance={credits.allowance}
                  className="mt-3 h-2.5"
                />
                {credits.renewsAt ? (
                  <span className="mt-2.5 block text-sm text-muted-foreground">
                    New credits on {formatDay(credits.renewsAt)}
                  </span>
                ) : null}
              </Link>
            ) : null}
          </div>
        </div>
      )}
    </Page>
  );
}

// file-chat: start
function NoFilesYet() {
  const { data } = useQuery(convexQuery(api.files.list, {}));
  if (data?.files.length !== 0) return null;
  return (
    <Tile>
      <h2 className="text-lg font-semibold">Ask about your own files</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Upload a handbook, a price list or your notes, and Sigma answers from
        them.
      </p>
      <Button variant="outline" className="mt-3" asChild>
        <Link href="/dashboard/files">Go to Files</Link>
      </Button>
    </Tile>
  );
}
// file-chat: end
