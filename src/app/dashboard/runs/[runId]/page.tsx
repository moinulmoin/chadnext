"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { useQuery } from "@tanstack/react-query";
import { convexQuery } from "@convex-dev/react-query";
import Markdown from "react-markdown";
import { Copy, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../../convex/_generated/dataModel";
import { RetryRunButton } from "@/components/dashboard/retry-run-button";
import { MARKDOWN_CLASSES } from "@/components/shared/markdown";
import { EmptyTile, LoadingTile, Page, Tile } from "@/components/shared/page";
import { RunStatusBadge } from "@/components/shared/run-status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { doneId, errorMessage, runTitle, timeAgo } from "@/lib/utils";

const back = { href: "/dashboard/runs", label: "Runs" };

function DeleteRun({ runId }: { runId: Id<"runs"> }) {
  const router = useRouter();
  const deleteRun = useMutation(api.runs.deleteRun);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      doneId(await deleteRun({ runId }));
      toast.success("Run deleted");
      router.push("/dashboard/runs");
    } catch (error) {
      toast.error(errorMessage(error, "The run could not be deleted."));
      setIsDeleting(false);
    }
  };

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="icon-lg" variant="ghost" aria-label="Delete this run">
          <Trash2 />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this run?</DialogTitle>
          <DialogDescription>
            Its result goes with it. You cannot undo this.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button size="lg" variant="ghost">
              Keep it
            </Button>
          </DialogClose>
          <Button
            size="lg"
            variant="outline"
            className="border-destructive/50 text-destructive hover:text-destructive"
            onClick={handleDelete}
            disabled={isDeleting}
          >
            {isDeleting ? "Deleting…" : "Delete the run"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Result({ run }: { run: Doc<"runs"> }) {
  if (run.status === "failed") {
    return (
      <>
        <h2 className="text-xl font-semibold">This run did not finish</h2>
        <p className="mt-1 text-muted-foreground wrap-anywhere">
          {run.errorMessage ?? "Something went wrong while writing it."}
          {run.isSeed ? null : " Its credits were given back."}
        </p>
        <RetryRunButton runId={run._id} size="lg" className="mt-5" />
      </>
    );
  }
  if (run.status === "succeeded") {
    return (
      <div className={`max-w-prose sm:text-[17px] ${MARKDOWN_CLASSES}`}>
        <Markdown>{run.output ?? ""}</Markdown>
      </div>
    );
  }
  return (
    <div role="status">
      <p className="font-heading text-xl font-semibold">Writing it now</p>
      <p className="mt-1 text-muted-foreground">
        You can leave this page. The result is saved either way.
      </p>
      <div className="mt-6 space-y-3">
        {["w-11/12", "w-3/4", "w-5/6", "w-2/5"].map((width) => (
          <div
            key={width}
            className={`h-3.5 animate-pulse rounded-full bg-muted ${width}`}
          />
        ))}
      </div>
    </div>
  );
}

const detailsOf = (run: Doc<"runs">) => [
  ["Model", run.model],
  ["Tokens", run.tokensUsed.toLocaleString("en-US")],
  ["Model cost", `$${(run.costCents / 100).toFixed(2)}`],
  ...(run.completedAt
    ? [
        [
          "Took",
          `${Math.max((run.completedAt - run.createdAt) / 1000, 0).toFixed(1)} s`,
        ],
      ]
    : []),
];

export default function RunPage() {
  const { runId } = useParams<{ runId: Id<"runs"> }>();
  const { data: run, isPending } = useQuery(
    convexQuery(api.runs.get, { runId }),
  );

  if (isPending) {
    return (
      <Page title="Run" back={back}>
        <LoadingTile label="Loading the run" />
      </Page>
    );
  }
  if (!run) {
    return (
      <Page title="Run" back={back}>
        <EmptyTile title="This run is not here">
          <p>It was deleted, or it is not yours to see.</p>
          <Button size="lg" className="mt-5" asChild>
            <Link href="/dashboard/runs">See your runs</Link>
          </Button>
        </EmptyTile>
      </Page>
    );
  }

  const title = runTitle(run.instruction);
  const { output } = run;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(output ?? "");
      toast.success("Copied");
    } catch {
      toast.error("Your browser did not allow copying. Select the text instead.");
    }
  };

  return (
    <Page
      title={title}
      description={
        <>
          <RunStatusBadge status={run.status} />
          <span className="text-sm">{timeAgo(run.createdAt)}</span>
        </>
      }
      back={back}
      actions={
        <div className="flex gap-1">
          {output ? (
            <Button size="lg" onClick={copy}>
              <Copy />
              Copy
            </Button>
          ) : null}
          <DeleteRun runId={run._id} />
        </div>
      }
    >
      <Tile className="sm:px-10 sm:py-9">
        <Result run={run} />
      </Tile>
      {title !== run.instruction.trim() ? (
        <Tile>
          <h2 className="text-lg font-semibold">What was asked for</h2>
          <p className="mt-1 whitespace-pre-wrap text-muted-foreground wrap-anywhere">
            {run.instruction}
          </p>
        </Tile>
      ) : null}
      <dl className="flex flex-wrap gap-x-5 gap-y-1 px-1 text-[13px] text-muted-foreground">
        {detailsOf(run).map(([term, detail]) => (
          <div key={term} className="flex gap-1.5">
            <dt>{term}</dt>
            <dd className="text-foreground tabular-nums">{detail}</dd>
          </div>
        ))}
      </dl>
    </Page>
  );
}
