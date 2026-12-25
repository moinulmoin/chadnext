"use client";

import { SigmaMark } from "@/components/sigma/sigma-mark";
import { useSigma } from "@/components/sigma/sigma-provider";

/** The middle of the bar on a phone. */
export function SigmaTab() {
  const { open } = useSigma();
  return (
    <button
      type="button"
      aria-label="Ask Sigma"
      onClick={open}
      className="mx-2 my-auto rounded-2xl"
    >
      <SigmaMark className="size-12" />
    </button>
  );
}
