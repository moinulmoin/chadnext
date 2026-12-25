"use client";

import { useState, type ComponentProps } from "react";
import { useAction, useMutation } from "convex/react";
import { RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { doneId, errorMessage } from "@/lib/utils";

export function RetryRunButton({
  runId,
  ...props
}: { runId: Id<"runs"> } & Omit<ComponentProps<typeof Button>, "onClick">) {
  const retryRun = useMutation(api.runs.retryRun);
  const processRun = useAction(api.runs.processRun);
  const [isBusy, setIsBusy] = useState(false);

  const handleRetry = async () => {
    setIsBusy(true);
    try {
      doneId(await retryRun({ runId }));
      processRun({ runId }).catch((error) =>
        toast.error("The run could not be started", {
          description: errorMessage(error, "Try again."),
        }),
      );
    } catch (error) {
      toast.error(errorMessage(error, "The run could not be started again."));
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <Button {...props} disabled={isBusy} onClick={handleRetry}>
      <RotateCcw />
      Try again
    </Button>
  );
}
