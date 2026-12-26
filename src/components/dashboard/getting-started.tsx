"use client";

import type { ReactNode } from "react";
import Link from "next/link"; // connectors
import { convexQuery } from "@convex-dev/react-query"; // file-chat
import { useQuery } from "@tanstack/react-query"; // file-chat

import { api } from "../../../convex/_generated/api"; // file-chat
import { NewRunDialog } from "@/components/dashboard/new-run-dialog";
import { UploadButton } from "@/components/files/upload-button"; // file-chat
import { UploadList } from "@/components/files/upload-list"; // file-chat
import { useSigma } from "@/components/sigma/sigma-provider"; // sigma
import { useChats } from "@/components/sigma/use-chats"; // sigma
import { Button } from "@/components/ui/button";
import { creditCosts, subscriptionPlans } from "@/config/subscription";
import { useFileUpload } from "@/hooks/use-file-upload"; // file-chat
import { cn } from "@/lib/utils";

type Step = {
  title: string;
  text: string;
  isDone: boolean;
  action: ReactNode;
};

/** On the brand colour, the button is the other way round. */
const stepButton =
  "h-auto min-h-11 bg-primary-foreground px-5 py-2 text-left text-base whitespace-normal wrap-anywhere text-(--brand) hover:bg-primary-foreground/85";

/**
 * What to do first, one step at a time. Home shows it until the first run.
 * Each step stands on its own, so taking a feature out takes out its step.
 */
export function GettingStarted() {
  const steps: Step[] = [];

  // file-chat: start
  const { data: list } = useQuery(convexQuery(api.files.list, {}));
  const { canUpload, uploads, upload, dismiss } = useFileUpload();
  const ready = list?.files.find(({ status }) => status === "ready");
  const reading = list?.files.find(({ status }) => status === "reading");
  const plan = subscriptionPlans[list?.plan ?? "free"];
  steps.push({
    title: "Give Sigma a file",
    text: `A handbook, a contract or your notes. PDF, text or Markdown, up to ${plan.files.mbPerFile} MB.`,
    isDone: ready !== undefined,
    action: reading ? (
      <p role="status" className="font-medium wrap-anywhere">
        Reading {reading.name}…
      </p>
    ) : (
      <UploadButton className={stepButton} onFiles={upload} disabled={!canUpload}>
        Upload a file
      </UploadButton>
    ),
  });
  // file-chat: end

  // sigma: start
  const { ask, sending } = useSigma();
  const chats = useChats();
  const first = {
    question: "What can you do?",
    about: "Sigma knows your runs and credits.",
  };
  // file-chat: start
  first.about = "You get the answer, and the page it came from.";
  if (ready) {
    first.question = `What is ${ready.name} about?`;
    first.about = `Sigma has read ${ready.name}. Ask this, or type your own question.`;
  }
  // file-chat: end
  steps.push({
    title: "Ask it something",
    text: first.about,
    isDone: (chats?.length ?? 0) > 0,
    action: (
      <Button
        className={stepButton}
        disabled={sending !== null}
        onClick={() => ask(first.question)}
      >
        {first.question}
      </Button>
    ),
  });
  // sigma: end

  steps.push({
    title: "Have something written",
    text: `A run writes it and saves it. The first uses ${creditCosts.run} of your ${subscriptionPlans.free.credits} free credits.`,
    isDone: false,
    action: (
      <NewRunDialog>
        <Button className={stepButton}>Start a run</Button>
      </NewRunDialog>
    ),
  });

  const current = steps.findIndex(({ isDone }) => !isDone);

  return (
    <>
      <UploadList uploads={uploads.filter(({ error, fileId }) => error || !fileId)} onDismiss={dismiss} /> {/* file-chat */}
      <ol className="space-y-3">
        {steps.map(({ title, text, isDone, action }, index) => {
          const isCurrent = index === current;
          return (
            <li
              key={title}
              aria-current={isCurrent ? "step" : undefined}
              className={cn(
                "flex gap-4 rounded-2xl p-5 sm:gap-6 sm:p-7",
                isCurrent ? "bg-primary text-primary-foreground" : "bg-card",
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "font-heading text-4xl leading-none font-semibold tabular-nums sm:text-6xl",
                  !isCurrent && "text-muted-foreground",
                )}
              >
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <h2
                  className={cn(
                    "font-semibold",
                    isCurrent ? "text-2xl sm:text-3xl" : "text-xl",
                    isDone && "text-muted-foreground",
                  )}
                >
                  {title}
                  {isDone ? (
                    <span className="ml-2 font-sans text-sm font-medium">
                      Done
                    </span>
                  ) : null}
                </h2>
                {isDone ? null : (
                  <p
                    className={cn(
                      "mt-1 wrap-anywhere",
                      isCurrent
                        ? "max-w-md text-[17px]"
                        : "text-muted-foreground",
                    )}
                  >
                    {text}
                  </p>
                )}
                {isCurrent ? <div className="mt-5">{action}</div> : null}
              </div>
            </li>
          );
        })}
      </ol>
      {/* connectors: start */}
      <p className="px-1 text-sm text-muted-foreground">
        Have Notion or Linear?{" "}
        <Link
          href="/dashboard/connectors"
          className="font-medium text-foreground underline underline-offset-4"
        >
          Connect it
        </Link>{" "}
        and Sigma can look things up there too.
      </p>
      {/* connectors: end */}
    </>
  );
}
