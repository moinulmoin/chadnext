"use client";

import Link from "next/link";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { Trash2, Upload } from "lucide-react";

import { api } from "../../../../convex/_generated/api";
import type { FileInfo } from "../../../../convex/files";
import { DeleteFileDialog } from "@/components/files/delete-file-dialog";
import { fileMeta, formatSize } from "@/components/files/file-meta";
import { UploadButton } from "@/components/files/upload-button";
import { UploadList } from "@/components/files/upload-list";
import { EmptyTile, LoadingTile, Notice, Page, Tile } from "@/components/shared/page";
import { Button } from "@/components/ui/button";
import { subscriptionPlans } from "@/config/subscription";
import { useFileUpload } from "@/hooks/use-file-upload";

/** The start of the file on a small sheet of paper, or lines while it is read. */
function Cover({ opening }: { opening?: string }) {
  return (
    <span
      aria-hidden="true"
      className="block h-28 overflow-hidden rounded-t-md border border-b-0 bg-background px-3 pt-2.5 text-[9px] leading-[1.55] whitespace-pre-line text-muted-foreground wrap-anywhere"
    >
      {opening ??
        ["w-4/5", "w-full", "w-11/12", "w-3/5"].map((width) => (
          <span
            key={width}
            className={`mb-2 block h-1.5 rounded-full bg-muted ${width}`}
          />
        ))}
    </span>
  );
}

function FileCard({ file, opening }: { file: FileInfo; opening?: string }) {
  return (
    <Link
      href={file.link}
      className="flex h-full flex-col rounded-xl bg-card px-3 pt-3 hover:shadow-[0_0_0_2px_var(--input)]"
    >
      <Cover opening={opening} />
      <span className="border-t px-1 py-3">
        <span className="line-clamp-2 text-[15px] leading-snug font-semibold wrap-anywhere">
          {file.name}
        </span>
        <span className="mt-0.5 block text-[13px] text-muted-foreground">
          {file.status === "reading" ? (
            <span role="status" className="text-brand-text">
              Sigma is reading it
            </span>
          ) : (
            fileMeta(file)
          )}
        </span>
        {file.pagesWithoutText ? (
          <span className="block text-[13px] text-muted-foreground">
            {file.pagesWithoutText} without text
          </span>
        ) : null}
      </span>
    </Link>
  );
}

export default function FilesPage() {
  const { data, isError } = useQuery(convexQuery(api.files.list, {}));
  const { data: openings } = useQuery(convexQuery(api.files.listOpenings, {}));
  const { canUpload, uploads, upload, dismiss } = useFileUpload();

  if (!data) {
    return (
      <Page title="Files">
        {isError ? (
          <Notice>Your files could not be loaded. Reload to try again.</Notice>
        ) : (
          <LoadingTile label="Loading files" />
        )}
      </Page>
    );
  }

  const plan = subscriptionPlans[data.plan];
  const readable = data.files.filter(({ status }) => status !== "failed");
  const unreadable = data.files.filter(({ status }) => status === "failed");
  const uploadButton = (
    <UploadButton size="lg" onFiles={upload} disabled={!canUpload}>
      <Upload />
      Upload files
    </UploadButton>
  );
  const uploading = (
    <UploadList
      // A file is on the page from the moment the server has it.
      uploads={uploads.filter(({ fileId }) => !fileId)}
      onDismiss={dismiss}
    />
  );

  if (data.files.length === 0) {
    return (
      <Page title="Files">
        {uploading}
        <EmptyTile title="Nothing here yet">
          <p>
            Upload something you look things up in: a handbook, a price list,
            meeting notes. Sigma answers from it.
          </p>
          <div className="mt-5 text-foreground">{uploadButton}</div>
          <p className="mt-3 text-sm">
            PDF, text or Markdown, up to {plan.files.mbPerFile} MB each. Only
            your workspace can see them. Scanned PDFs cannot be read, because
            they are pictures of text.
          </p>
        </EmptyTile>
      </Page>
    );
  }

  return (
    <Page
      title="Files"
      description={`${data.files.length} of ${plan.files.count} files, ${formatSize(data.usedBytes)} of ${plan.files.totalMb.toLocaleString("en-US")} MB`}
      actions={uploadButton}
    >
      {uploading}
      {readable.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3 @2xl:grid-cols-3">
          {readable.map((file) => (
            <li key={file.id} className="min-w-0">
              <FileCard
                file={file}
                opening={
                  openings?.find(({ id }) => id === file.id)?.text || undefined
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
      {unreadable.length > 0 ? (
        <Tile>
          <h2 className="text-lg font-semibold">
            Sigma can&apos;t read{" "}
            {unreadable.length === 1 ? "this one" : `these ${unreadable.length}`}
          </h2>
          <ul className="mt-1 divide-y">
            {unreadable.map((file) => (
              <li
                key={file.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5 last:pb-0"
              >
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-medium wrap-anywhere">
                    <Link
                      href={file.link}
                      className="hover:underline hover:underline-offset-4"
                    >
                      {file.name}
                    </Link>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {file.errorMessage}
                  </p>
                </div>
                <DeleteFileDialog file={file}>
                  <Button variant="outline" aria-label={`Delete ${file.name}`}>
                    <Trash2 />
                    Delete
                  </Button>
                </DeleteFileDialog>
              </li>
            ))}
          </ul>
        </Tile>
      ) : null}
    </Page>
  );
}
