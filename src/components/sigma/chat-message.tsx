"use client";

import Link from "next/link";
import ReactMarkdown from "react-markdown";

import { LookupCard, lookupService } from "@/components/connectors/lookup-card"; // connectors
// file-chat: start
import {
  FoundPassages,
  isFileLink,
  searchSummary,
  SourceList,
  SourceNumber,
  sourcesIn,
} from "@/components/files/sources";
// file-chat: end
import { MARKDOWN_CLASSES } from "@/components/shared/markdown";
import { RunStatusBadge } from "@/components/shared/run-status-badge";
import { Step } from "@/components/sigma/step";
import { Message, MessageContent } from "@/components/ui/message";
import { writeActions } from "@/config/actions";
import { runTitle, timeAgo } from "@/lib/utils";

import type { Doc } from "../../../convex/_generated/dataModel";
import type { Lookup } from "../../../convex/connectors"; // connectors
import type { FileSearch } from "../../../convex/files"; // file-chat

/**
 * Generative UI: maps tool results in the message stream to live components.
 * What Sigma did on the way comes before the answer, what it found after it.
 */

type MessagePartLike = {
  type?: string;
  text?: unknown;
  state?: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
  toolCallId?: string;
  approval?: { approved?: boolean; reason?: string };
};

type RunSummary = {
  id: string;
  instruction: string;
  status: Doc<"runs">["status"];
  createdAt: number;
};

const toolNameOf = (part: MessagePartLike) =>
  (part.type ?? "").replace(/^tool-/, "");

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function RunsResult({ runs }: { runs: RunSummary[] }) {
  if (runs.length === 0) return null;
  return (
    <ul className="space-y-1.5">
      {runs.map((run) => (
        <li key={run.id}>
          <Link
            href={`/dashboard/runs/${run.id}`}
            className="flex items-center gap-3 rounded-xl bg-muted px-3.5 py-2.5 hover:bg-accent"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">
                {runTitle(run.instruction)}
              </span>
              <span className="text-[13px] text-muted-foreground">
                {timeAgo(run.createdAt)}
              </span>
            </span>
            <RunStatusBadge status={run.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

const STATS = {
  runsToday: "Runs today",
  totalRuns: "Runs in all",
  tokensThisMonth: "Tokens this month",
};

function StatsResult({ stats }: { stats: Record<string, unknown> }) {
  return (
    <dl className="grid grid-cols-3 gap-3">
      {Object.entries(STATS).map(([key, label]) => (
        <div key={key} className="flex flex-col-reverse">
          <dt className="text-[13px] text-muted-foreground">{label}</dt>
          <dd className="font-heading text-2xl font-semibold tabular-nums">
            {Number(stats[key] ?? 0).toLocaleString("en-US")}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** A write tool, once the person has answered. */
function WriteResult({ part }: { part: MessagePartLike }) {
  const name = toolNameOf(part) as keyof typeof writeActions;
  const output = isObject(part.output) ? part.output : null;
  if (part.state === "output-denied" || part.approval?.approved === false) {
    return (
      <Step state="done" note={part.approval?.reason}>
        Nothing changed
      </Step>
    );
  }
  if (part.state === "output-error" || output?.ok === false) {
    const note = output?.note ?? part.errorText;
    return (
      <Step state="problem" note={typeof note === "string" ? note : undefined}>
        That could not be done
      </Step>
    );
  }
  // The request itself is shown under the messages.
  if (output?.ok !== true) return null;
  return (
    <Step state="done">
      {writeActions[name].done}
      {name === "createRun" || name === "retryRun" ? (
        <>
          {". "}
          <Link
            href={`/dashboard/runs/${String(output.id)}`}
            className="font-medium text-brand-text underline underline-offset-4"
          >
            Open the run
          </Link>
        </>
      ) : null}
    </Step>
  );
}

/** What Sigma's reading tools did. A tool that is not listed shows its name. */
const STEPS: Record<string, string> = {
  listRuns: "Looked at your runs",
  getRun: "Read a run",
  getDashboardStats: "Counted your runs",
  getSubscriptionStatus: "Checked your plan and credits",
  // file-chat: start
  listFiles: "Looked at your list of files",
  readFile: "Read a file",
  searchFiles: "Looked in your files",
  // file-chat: end
};

function ToolStep({ part }: { part: MessagePartLike }) {
  const name = toolNameOf(part);
  const output = isObject(part.output) ? part.output : null;
  const failed = part.state === "output-error" || output?.ok === false;
  const isDone = failed || part.state === "output-available";
  const note = part.errorText ?? output?.note;
  const label =
    // file-chat: start
    name === "searchFiles" && output?.passages
      ? searchSummary(output as unknown as FileSearch)
      : // file-chat: end
        (STEPS[name] ?? `Used ${name}`);
  return (
    <Step
      state={failed ? "problem" : isDone ? "done" : "working"}
      note={failed && typeof note === "string" ? note : undefined}
    >
      {label}
    </Step>
  );
}

function stepFor(part: MessagePartLike, index: number) {
  const name = toolNameOf(part);
  if (name in writeActions) return null;
  // connectors: start
  const service = lookupService(name);
  if (service) {
    return (
      <LookupCard
        key={index}
        service={service}
        output={part.output as Lookup | undefined}
        failed={part.state === "output-error"}
      />
    );
  }
  // connectors: end
  return <ToolStep key={index} part={part} />;
}

function resultFor(part: MessagePartLike, index: number) {
  const name = toolNameOf(part);
  if (name in writeActions) return <WriteResult key={index} part={part} />;
  if (part.state !== "output-available" || !isObject(part.output)) return null;
  if (name === "listRuns" && Array.isArray(part.output.runs)) {
    return <RunsResult key={index} runs={part.output.runs as RunSummary[]} />;
  }
  if (name === "getDashboardStats") {
    return <StatsResult key={index} stats={part.output} />;
  }
  return null;
}

// file-chat: start
function searchesIn(parts: MessagePartLike[]) {
  return parts.flatMap((part) => {
    const output = part.output as Partial<FileSearch> | undefined;
    if (toolNameOf(part) !== "searchFiles" || !output?.passages) return [];
    const { query } = (part.input ?? {}) as { query?: string };
    return [
      {
        query: query ?? "",
        passages: output.passages,
        // Without a model there is no written answer, so the passages are it.
        isAnswer: part.toolCallId?.startsWith("mock-") ?? false,
      },
    ];
  });
}
// file-chat: end

export function SigmaChatMessage({
  role,
  parts,
  streaming,
}: {
  role: string;
  parts?: unknown[];
  streaming?: boolean;
}) {
  const all = (parts ?? []) as MessagePartLike[];
  const body = all
    .flatMap((part) =>
      part.type === "text" && typeof part.text === "string" ? [part.text] : [],
    )
    .join("\n\n");

  if (role === "user") {
    return (
      <Message align="end" className="pl-8 text-[1em]">
        <MessageContent className="items-end">
          <p className="rounded-2xl rounded-br-md bg-foreground px-3.5 py-2 whitespace-pre-wrap text-background wrap-anywhere">
            {body}
          </p>
        </MessageContent>
      </Message>
    );
  }

  const tools = all.filter(({ type }) => type?.startsWith("tool-"));
  const steps = tools.map(stepFor).filter(Boolean);
  const results = tools.map(resultFor).filter(Boolean);
  // file-chat: start
  const searches = searchesIn(tools);
  const sources = sourcesIn(body, searches);
  // file-chat: end

  return (
    <Message className="text-[1em]">
      <MessageContent className="gap-3">
        {steps}
        {body ? (
          <div className={MARKDOWN_CLASSES}>
            <ReactMarkdown
              components={{
                a: ({ href, children, node }) => {
                  // file-chat: start
                  const at = node?.position?.start.offset;
                  const source = sources.find((found) => found.at === at);
                  if (isFileLink(href) && source) {
                    return <SourceNumber source={source} />;
                  }
                  // file-chat: end
                  return href?.startsWith("/") && !href.startsWith("//") ? (
                    <Link href={href}>{children}</Link>
                  ) : (
                    <a href={href} target="_blank" rel="noreferrer">
                      {children}
                    </a>
                  );
                },
                // Loading an image tells its server something, and text that
                // Sigma has read could make it write one.
                img: ({ alt }) => <span>{alt}</span>,
              }}
            >
              {body}
            </ReactMarkdown>
          </div>
        ) : null}
        {/* file-chat: start */}
        <SourceList sources={sources} />
        {searches.map(({ isAnswer, ...search }, index) =>
          isAnswer ? <FoundPassages key={index} {...search} /> : null,
        )}
        {/* file-chat: end */}
        {results}
        {streaming && !body && steps.length === 0 ? (
          <Step state="working">Working on it</Step>
        ) : null}
      </MessageContent>
    </Message>
  );
}
