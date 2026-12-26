"use client";

import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { useAction, useMutation } from "convex/react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { OutOfCredits } from "@/components/dashboard/out-of-credits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { doneId, errorMessage, isOutOfCredits } from "@/lib/utils";

const MAX_INSTRUCTION_LENGTH = 2000;

const EXAMPLES = [
  "Write a launch announcement for our new plan",
  "Write a checklist for a new colleague's first week",
];

/** `children` is the button that opens it. */
export function NewRunDialog({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { data: credits } = useQuery(convexQuery(api.credits.getCredits, {}));
  const createRun = useMutation(api.runs.createRun);
  const processRun = useAction(api.runs.processRun);

  const [isOpen, setIsOpen] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [failure, setFailure] = useState<{
    message: string;
    outOfCredits: boolean;
  } | null>(null);
  // Kept until the form resets, so submitting twice still creates one run.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [isSubmitting, setIsSubmitting] = useState(false);

  const cost = credits
    ? `${credits.runCost} credit${credits.runCost === 1 ? "" : "s"}`
    : "credits";

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open);
    if (open) return;
    setInstruction("");
    setFailure(null);
    setRequestId(crypto.randomUUID());
  };

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!instruction.trim()) return;
    setIsSubmitting(true);
    setFailure(null);
    try {
      const runId = doneId(
        await createRun({ instruction, requestId }),
      ) as Id<"runs">;
      handleOpenChange(false);
      // The server also schedules this, so whichever comes second does nothing.
      processRun({ runId }).catch((error) =>
        toast.error("The run could not be started", {
          description: errorMessage(error, "Try again from its page."),
        }),
      );
      router.push(`/dashboard/runs/${runId}`);
    } catch (error) {
      setFailure({
        message: errorMessage(error, "The run could not be started."),
        outOfCredits: isOutOfCredits(error),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const refusal = credits?.outOfCredits ?? null;

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New run</DialogTitle>
          <DialogDescription>
            Say what you want made. It uses {cost}, and you get{" "}
            {credits?.runCost === 1 ? "it" : "them"} back if the run fails.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={handleCreate}>
          <Textarea
            aria-label="What the run should make"
            placeholder="Write a welcome email for new customers"
            rows={4}
            maxLength={MAX_INSTRUCTION_LENGTH}
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            className="max-h-[40dvh] text-base md:text-base"
          />
          {instruction ? (
            instruction.length > MAX_INSTRUCTION_LENGTH * 0.8 ? (
              <p className="text-right text-xs text-muted-foreground tabular-nums">
                {instruction.length} of {MAX_INSTRUCTION_LENGTH} characters
              </p>
            ) : null
          ) : (
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setInstruction(example)}
                  className="rounded-md border px-2.5 py-1.5 text-left text-[13px] hover:bg-accent"
                >
                  {example}
                </button>
              ))}
            </div>
          )}
          {failure?.outOfCredits || refusal ? (
            <OutOfCredits message={failure?.message ?? refusal!} />
          ) : failure ? (
            <p role="alert" className="text-sm text-destructive">
              {failure.message}
            </p>
          ) : null}
          <DialogFooter className="items-center sm:justify-between">
            <span className="text-[13px] text-muted-foreground tabular-nums">
              {credits
                ? `${credits.balance.toLocaleString("en-US")} credits left`
                : null}
            </span>
            <Button
              type="submit"
              size="lg"
              className="max-sm:w-full"
              disabled={isSubmitting || !instruction.trim()}
            >
              {isSubmitting ? "Starting…" : "Start the run"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
