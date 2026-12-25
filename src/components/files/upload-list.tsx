"use client";

import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { FileText, X } from "lucide-react";

import { api } from "../../../convex/_generated/api";
import { FileStatusBadge } from "@/components/files/file-status-badge";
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
        return (
          <li
            key={key}
            className="flex items-center gap-3 rounded-md border px-3 py-2 text-sm"
          >
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate">{name}</p>
              {problem ? (
                <p className="text-xs text-destructive">{problem}</p>
              ) : fileId ? null : (
                <div
                  role="progressbar"
                  aria-label={`Uploading ${name}`}
                  aria-valuenow={progress}
                  className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted"
                >
                  <div className="h-full bg-primary" style={{ width: `${progress}%` }} />
                </div>
              )}
            </div>
            {file ? (
              <FileStatusBadge status={file.status} />
            ) : error ? null : (
              <span className="text-xs tabular-nums text-muted-foreground">
                Uploading {progress}%
              </span>
            )}
            {error || file ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => onDismiss(key)}
              >
                <X className="h-3.5 w-3.5" />
                <span className="sr-only">Hide {name}</span>
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
