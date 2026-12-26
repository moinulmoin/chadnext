"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, usePaginatedQuery } from "convex/react";
import { useQuery } from "@tanstack/react-query";
import { convexQuery } from "@convex-dev/react-query";
import { ChevronRight, Plus } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import type { Doc } from "../../../../convex/_generated/dataModel";
import { NewRunDialog } from "@/components/dashboard/new-run-dialog";
import { OutOfCredits } from "@/components/dashboard/out-of-credits";
import { EmptyTile, LoadingTile, Page, Tile } from "@/components/shared/page";
import { RunStatusBadge } from "@/components/shared/run-status-badge";
import { Button } from "@/components/ui/button";
import { errorMessage, runTitle, timeAgo } from "@/lib/utils";

const RUNS_PAGE_SIZE = 50;

const isToday = (time: number) =>
  new Date(time).toDateString() === new Date().toDateString();

function RunList({ title, runs }: { title: string; runs: Doc<"runs">[] }) {
  if (runs.length === 0) return null;
  return (
    <Tile className="p-2 sm:p-3">
      <h2 className="px-3 pt-2 pb-1 text-lg font-semibold">{title}</h2>
      <ul>
        {runs.map((run) => (
          <li key={run._id}>
            <Link
              href={`/dashboard/runs/${run._id}`}
              className="flex w-full items-center gap-4 rounded-xl px-3 py-3 hover:bg-accent/60"
            >
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 font-medium wrap-anywhere">
                  {runTitle(run.instruction, 120)}
                </span>
                <span className="text-[13px] text-muted-foreground">
                  {timeAgo(run.createdAt)}
                </span>
              </span>
              <RunStatusBadge status={run.status} />
              <ChevronRight className="hidden size-4 text-muted-foreground sm:block" />
            </Link>
          </li>
        ))}
      </ul>
    </Tile>
  );
}

export default function RunsPage() {
  const {
    results: runs,
    status,
    loadMore,
  } = usePaginatedQuery(
    api.runs.list,
    {},
    { initialNumItems: RUNS_PAGE_SIZE },
  );
  const { data: credits } = useQuery(convexQuery(api.credits.getCredits, {}));
  const { data: stats } = useQuery(convexQuery(api.runs.getStats, {}));
  const seedDemoRuns = useMutation(api.seed.seedDemoRuns);
  const [isSeeding, setIsSeeding] = useState(false);

  const handleSeed = async () => {
    setIsSeeding(true);
    try {
      await seedDemoRuns({});
    } catch (error) {
      toast.error(errorMessage(error, "The examples could not be loaded."));
    } finally {
      setIsSeeding(false);
    }
  };

  return (
    <Page
      title="Runs"
      description={
        stats && stats.totalRuns > 0
          ? `Everything made for you, saved. ${stats.totalRuns.toLocaleString("en-US")} in all, ${stats.runsToday.toLocaleString("en-US")} today.`
          : null
      }
      actions={
        runs.length > 0 ? (
          <NewRunDialog>
            <Button size="lg">
              <Plus />
              New run
            </Button>
          </NewRunDialog>
        ) : null
      }
    >
      {credits?.outOfCredits ? (
        <OutOfCredits message={credits.outOfCredits} />
      ) : null}
      {status === "LoadingFirstPage" ? (
        <LoadingTile label="Loading runs" />
      ) : runs.length === 0 ? (
        <EmptyTile title="Nothing made yet">
          <p>
            A run writes one thing, such as an email or a summary, and saves it
            here.
            {credits
              ? ` Each uses ${credits.runCost} credit${credits.runCost === 1 ? "" : "s"}.`
              : null}
          </p>
          <div className="mt-5 flex flex-wrap gap-2 text-foreground">
            <NewRunDialog>
              <Button size="lg">Start your first run</Button>
            </NewRunDialog>
            <Button
              size="lg"
              variant="ghost"
              disabled={isSeeding}
              onClick={handleSeed}
            >
              {isSeeding ? "Loading…" : "Show me examples"}
            </Button>
          </div>
        </EmptyTile>
      ) : (
        <>
          <RunList
            title="Today"
            runs={runs.filter((run) => isToday(run.createdAt))}
          />
          <RunList
            title="Earlier"
            runs={runs.filter((run) => !isToday(run.createdAt))}
          />
        </>
      )}
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <Button
          variant="outline"
          disabled={status === "LoadingMore"}
          onClick={() => loadMore(RUNS_PAGE_SIZE)}
        >
          Show more
        </Button>
      ) : null}
    </Page>
  );
}
