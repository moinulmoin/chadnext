"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Trash2 } from "lucide-react";

import { api } from "../../../../../convex/_generated/api";
import { DeleteFileDialog } from "@/components/files/delete-file-dialog";
import { fileMeta, scannedNote } from "@/components/files/file-meta";
import { FileText } from "@/components/files/file-text";
import { EmptyTile, LoadingTile, Notice, Page, Tile } from "@/components/shared/page";
import { Button } from "@/components/ui/button";

const back = { href: "/dashboard/files", label: "Files" };

/** `?passage=12.3` is the fourth sentence of passage 12. */
function markedIn(value: string | null) {
  const [, passage, sentence] = value?.match(/^(\d{1,6})(?:\.(\d{1,4}))?$/) ?? [];
  if (!passage) return null;
  return {
    passage: Number(passage),
    sentence: sentence === undefined ? null : Number(sentence),
  };
}

export default function FilePage() {
  const router = useRouter();
  const { fileId } = useParams<{ fileId: string }>();
  const marked = markedIn(useSearchParams().get("passage"));
  const { data, isError } = useQuery(convexQuery(api.files.list, {}));
  const file = data?.files.find(({ id }) => id === fileId);

  if (!data) {
    return (
      <Page title="File" back={back}>
        {isError ? (
          <Notice>This file could not be loaded. Reload to try again.</Notice>
        ) : (
          <LoadingTile label="Loading the file" />
        )}
      </Page>
    );
  }
  if (!file) {
    return (
      <Page title="File" back={back}>
        <EmptyTile title="This file is not here">
          <p>It was deleted, or it is not yours to see.</p>
          <Button size="lg" className="mt-5" asChild>
            <Link href="/dashboard/files">See your files</Link>
          </Button>
        </EmptyTile>
      </Page>
    );
  }

  const note = scannedNote(file);
  return (
    <Page
      title={file.name}
      description={fileMeta(file)}
      back={back}
      actions={
        <div className="flex gap-1">
          <Button size="lg" variant="outline" asChild>
            <a href={`${file.link}/original`} target="_blank" rel="noreferrer">
              <ExternalLink />
              Open the original
            </a>
          </Button>
          <DeleteFileDialog
            file={file}
            onDeleted={() => router.push("/dashboard/files")}
          >
            <Button size="icon-lg" variant="ghost" aria-label="Delete this file">
              <Trash2 />
            </Button>
          </DeleteFileDialog>
        </div>
      }
    >
      {note ? <Notice tone="info">{note}</Notice> : null}
      {file.status === "ready" ? (
        <FileText
          // Another source of the same file starts from its own place.
          key={marked?.passage}
          fileId={file.id}
          marked={marked}
        />
      ) : file.status === "reading" ? (
        <Tile role="status">
          <p className="text-xl font-semibold">Sigma is reading it</p>
          <p className="mt-1 text-muted-foreground">
            This takes a few seconds. The text appears here by itself.
          </p>
        </Tile>
      ) : (
        <Tile>
          <p className="text-xl font-semibold">Sigma can&apos;t read this file</p>
          <p className="mt-1 text-muted-foreground">{file.errorMessage}</p>
        </Tile>
      )}
    </Page>
  );
}
