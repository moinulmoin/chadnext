"use client";

import { useEffect, useRef, useState } from "react";
import { usePaginatedQuery } from "convex/react";

import { api } from "../../../convex/_generated/api";
import { reflow, sentencesOf } from "@/components/files/sentences";
import { LoadingTile, Tile } from "@/components/shared/page";
import { Button } from "@/components/ui/button";

const PASSAGES_PAGE_SIZE = 40;
/** Shown before the marked one, so that it is read in its place. */
const PASSAGES_BEFORE = 5;

export type Marked = { passage: number; sentence: number | null };

/** The text Sigma read, as plain text, with the quoted sentence marked. */
export function FileText({
  fileId,
  marked,
}: {
  fileId: string;
  marked: Marked | null;
}) {
  const [from, setFrom] = useState(
    Math.max(0, (marked?.passage ?? 0) - PASSAGES_BEFORE),
  );
  const { results, status, loadMore } = usePaginatedQuery(
    api.files.listPassages,
    { fileId, from },
    { initialNumItems: PASSAGES_PAGE_SIZE },
  );
  const mark = useRef<HTMLElement>(null);
  const isLoaded = results.length > 0;
  const target = marked && `${marked.passage}.${marked.sentence}`;
  useEffect(() => {
    if (isLoaded && target) mark.current?.scrollIntoView({ block: "center" });
  }, [isLoaded, target]);

  if (status === "LoadingFirstPage") {
    return <LoadingTile label="Loading the text" />;
  }
  return (
    <Tile className="sm:px-10 sm:py-9">
      {from > 0 ? (
        <Button variant="outline" className="mb-6" onClick={() => setFrom(0)}>
          Show from the start
        </Button>
      ) : null}
      <div className="max-w-prose space-y-4 text-base leading-relaxed whitespace-pre-line wrap-anywhere sm:text-[17px]">
        {results.map(({ position, page, text: stored }, index) => {
          const text = page ? reflow(stored) : stored;
          const startsPage = page && page !== results[index - 1]?.page;
          const isMarked = position === marked?.passage;
          const sentence =
            isMarked && marked.sentence !== null
              ? sentencesOf(stored)[marked.sentence]
              : undefined;
          const { start, end } = sentence ?? { start: 0, end: text.length };
          return (
            <div key={position}>
              {startsPage ? (
                <h2 className="mt-8 mb-1 font-sans text-[13px] font-normal text-muted-foreground first:mt-0">
                  Page {page}
                </h2>
              ) : null}
              <p>
                {isMarked ? (
                  <>
                    {text.slice(0, start)}
                    <mark
                      ref={mark}
                      className="scroll-my-24 rounded-[3px] bg-mark box-decoration-clone px-0.5 py-0.5 text-foreground"
                    >
                      {text.slice(start, end)}
                    </mark>
                    {text.slice(end)}
                  </>
                ) : (
                  text
                )}
              </p>
            </div>
          );
        })}
      </div>
      {status === "CanLoadMore" || status === "LoadingMore" ? (
        <Button
          variant="outline"
          className="mt-6"
          disabled={status === "LoadingMore"}
          onClick={() => loadMore(PASSAGES_PAGE_SIZE)}
        >
          Show more
        </Button>
      ) : null}
    </Tile>
  );
}
