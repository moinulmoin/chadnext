"use client";

import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";

import { api } from "../../../convex/_generated/api";
import { useSigma } from "@/components/sigma/sigma-provider";
import { useChats } from "@/components/sigma/use-chats";
import { useViewing } from "@/components/sigma/use-viewing";
import { timeAgo } from "@/lib/utils";

const CHATS_SHOWN = 4;

/** What to ask depends on the page Sigma is next to. */
function useSuggestions(): string[] {
  const viewed = useViewing();
  const { data: status } = useQuery(convexQuery(api.sigma.getChatStatus, {}));
  // file-chat: start
  const { data: list } = useQuery(convexQuery(api.files.list, {}));
  if (viewed.file?.status === "ready") return ["Summarize this file"];
  const newest = list?.files.find((file) => file.status === "ready");
  // file-chat: end
  if (viewed.run) {
    return [
      // Needs a model to write the new instruction.
      ...(viewed.run.status === "succeeded" && status?.mock === false
        ? ["Start a run that makes this shorter"]
        : []),
      "Show my recent runs",
    ];
  }
  const { viewing } = viewed;
  const page = viewing.kind === "page" ? viewing.page : "Home";
  if (page === "Billing") return ["How many credits do I have left?"];
  return [
    ...(newest ? [`What is ${newest.name} about?`] : []), // file-chat
    "Create a run about a product launch",
    page === "Runs" ? "Show my recent runs" : "How many credits do I have left?",
  ];
}

/** What a new chat starts with. */
export function SigmaIntro() {
  const { ask, selectThread } = useSigma();
  const suggestions = useSuggestions();
  const chats = useChats()?.slice(0, CHATS_SHOWN) ?? [];

  return (
    <div className="flex min-h-full flex-col pt-3 pb-4">
      <p className="font-heading text-2xl leading-tight font-semibold text-balance">
        What do you need?
      </p>
      <p className="mt-2 text-muted-foreground">
        {/* file-chat: start */}
        I answer from your files and name the page.{" "}
        {/* file-chat: end */}
        I know your runs and credits, and I ask before I change anything.
      </p>
      <div className="mt-5 flex flex-col items-start gap-2">
        {suggestions.map((suggestion) => (
          <button
            key={suggestion}
            type="button"
            onClick={() => ask(suggestion)}
            className="rounded-xl bg-muted px-3.5 py-2.5 text-left text-[15px] wrap-anywhere hover:bg-accent"
          >
            {suggestion}
          </button>
        ))}
      </div>
      {chats.length > 0 ? (
        <div className="mt-8">
          <h2 className="mb-1 text-sm font-semibold">Earlier chats</h2>
          <ul className="divide-y">
            {chats.map(({ _id, _creationTime, title }) => (
              <li key={_id}>
                <button
                  type="button"
                  onClick={() => selectThread(_id)}
                  className="flex w-full items-baseline gap-3 py-2.5 text-left text-[15px] hover:underline hover:underline-offset-4"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {title || "New chat"}
                  </span>
                  <span className="text-[13px] whitespace-nowrap text-muted-foreground">
                    {timeAgo(_creationTime)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
