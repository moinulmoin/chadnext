"use client";

import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, Check, Loader2, X } from "lucide-react";

import { api } from "../../../convex/_generated/api";
import { Button } from "@/components/ui/button";
import type { Upload } from "@/hooks/use-file-upload";

/** Uploads made on this page, from sending to being ready. */
export function UploadList({
  uploads,
  onDismiss,
}: {
  uploads: Upload[];
  onDismiss: (key: string) => void;
}) {
  const { data } = useQuery(convexQuery(api.files.list, {}));
  if (uploads.length === 0) return null;
  return (
    <ul className="space-y-2" aria-live="polite">
      {uploads.map(({ key, name, progress, error, fileId }) => {
        const file = data?.files.find(({ id }) => id === fileId);
        const problem = error ?? file?.errorMessage;
        const Icon = problem
          ? AlertCircle
          : file?.status === "ready"
            ? Check
            : Loader2;
        return (
          <li
            key={key}
            className="flex items-start gap-3 rounded-xl border bg-card px-4 py-3 text-sm"
          >
            <Icon
              className={`mt-0.5 size-4 shrink-0 ${
                problem
                  ? "text-destructive"
                  : Icon === Loader2
                    ? "animate-spin text-muted-foreground"
                    : "text-brand-text"
              }`}
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium wrap-anywhere">
                {name}
                {error ? " was not uploaded" : null}
              </p>
              <p className="text-muted-foreground">
                {problem ??
                  (file?.status === "ready"
                    ? "Ready to ask about"
                    : fileId
                      ? "Sigma is reading it"
                      : `Uploading, ${progress}%`)}
              </p>
              {fileId || error ? null : (
                <div
                  role="progressbar"
                  aria-label={`Uploading ${name}`}
                  aria-valuenow={progress}
                  className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full bg-primary"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              )}
            </div>
            {error || file ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="-my-1 -mr-2"
                aria-label={`Hide ${name}`}
                onClick={() => onDismiss(key)}
              >
                <X />
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
