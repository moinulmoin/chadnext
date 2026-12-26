"use client";

import { ArrowLeft } from "lucide-react";

import { SigmaMark } from "@/components/sigma/sigma-mark";
import { SigmaPanel } from "@/components/sigma/sigma-panel";
import { useSigma } from "@/components/sigma/sigma-provider";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/** Beside every page on a wide screen, over it on a phone. */
export function SigmaDock() {
  const { isWide, isOpen, open, close, cameFromChat } = useSigma();

  if (isWide === false) {
    return (
      <>
        {cameFromChat && !isOpen ? (
          <button
            data-back-to-chat
            type="button"
            onClick={open}
            className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-1/2 z-20 flex h-11 -translate-x-1/2 items-center gap-2 rounded-full bg-foreground px-5 text-sm font-semibold whitespace-nowrap text-background shadow-lg"
          >
            <ArrowLeft className="size-4" />
            Back to chat
          </button>
        ) : null}
        <Sheet
          open={isOpen === true}
          onOpenChange={(next) => {
            if (!next) close();
          }}
        >
          <SheetContent
            side="bottom"
            showCloseButton={false}
            onOpenAutoFocus={(event) => event.preventDefault()}
            className="h-dvh gap-0 bg-card p-0 outline-none data-[state=open]:duration-300"
          >
            <SheetTitle className="sr-only">Sigma</SheetTitle>
            <SheetDescription className="sr-only">
              Chat with your assistant
            </SheetDescription>
            <SigmaPanel />
          </SheetContent>
        </Sheet>
      </>
    );
  }

  if (isOpen === false) {
    return (
      <button
        type="button"
        onClick={open}
        title="Ask Sigma (Ctrl K or ⌘K)"
        className="fixed right-5 bottom-5 z-20 flex h-12 items-center gap-2.5 rounded-full bg-foreground pr-5 pl-2 font-semibold text-background shadow-lg"
      >
        <SigmaMark className="size-8" />
        Ask Sigma
      </button>
    );
  }

  return (
    <aside
      aria-label="Sigma"
      className={cn(
        "sticky top-3 my-3 mr-3 h-[calc(100dvh-1.5rem)] w-98 shrink-0 overflow-hidden rounded-2xl bg-card",
        isOpen === null && "hidden min-[1200px]:block",
      )}
    >
      <SigmaPanel />
    </aside>
  );
}
