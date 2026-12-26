"use client";

import { useParams, usePathname } from "next/navigation";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";

import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import type { FileInfo } from "../../../convex/files"; // file-chat
import type { Viewing } from "../../../convex/sigma";
import { accountItems, dailyItems } from "@/components/dashboard/navigation";
import { runTitle } from "@/lib/utils";

type PageName = Extract<Viewing, { kind: "page" }>["page"];

/** What is open next to the chat. Only its id is sent; the server loads it. */
export function useViewing(): {
  viewing: Viewing;
  /** Null on pages with nothing to ask about. */
  label: string | null;
  run?: Doc<"runs">;
  file?: FileInfo; // file-chat
} {
  const pathname = usePathname();
  const { runId } = useParams<{ runId?: string }>();
  const { data: run } = useQuery(
    convexQuery(api.runs.get, runId ? { runId: runId as Id<"runs"> } : "skip"),
  );
  // file-chat: start
  const { fileId } = useParams<{ fileId?: string }>();
  const { data: list } = useQuery(convexQuery(api.files.list, {}));
  const file = list?.files.find(({ id }) => id === fileId);
  if (file) return { viewing: { kind: "file", id: file.id }, label: file.name, file };
  // file-chat: end
  if (runId && run) {
    return {
      viewing: { kind: "run", id: run._id },
      label: runTitle(run.instruction, 60),
      run,
    };
  }
  const page = ([...dailyItems, ...accountItems].findLast(({ href }) =>
    pathname.startsWith(href),
  )?.label ?? "Home") as PageName;
  return {
    viewing: { kind: "page", page },
    label: page === "Home" ? null : `the ${page} page`,
  };
}
