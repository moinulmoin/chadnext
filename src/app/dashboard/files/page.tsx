"use client";

import { useState } from "react";
import Link from "next/link";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { useMutation } from "convex/react";
import { FileText, MessageSquare, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import type { FileInfo } from "../../../../convex/files";
import { FileStatusBadge } from "@/components/files/file-status-badge";
import { UploadButton } from "@/components/files/upload-button";
import { UploadList } from "@/components/files/upload-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { subscriptionPlans } from "@/config/subscription";
import { useFileUpload } from "@/hooks/use-file-upload";
import { doneId, errorMessage, timeAgo } from "@/lib/utils";

const MB = 1024 * 1024;
const formatSize = (bytes: number) =>
  bytes < MB
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / MB).toLocaleString("en-US", { maximumFractionDigits: 1 })} MB`;

function fileNote(file: FileInfo): string | null {
  if (file.pagesWithoutText) {
    return `${file.pagesWithoutText} of ${file.pages} pages have no text, so Sigma cannot see them. They may be scans.`;
  }
  return null;
}

export default function FilesPage() {
  const { data, isError } = useQuery(convexQuery(api.files.list, {}));
  const { canUpload, uploads, upload, dismiss } = useFileUpload();
  const deleteFile = useMutation(api.files.deleteFile);
  const [toDelete, setToDelete] = useState<FileInfo | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    if (!toDelete) return;
    setIsDeleting(true);
    try {
      doneId(await deleteFile({ fileId: toDelete.id }));
      toast.success("File deleted");
      setToDelete(null);
    } catch (error) {
      toast.error(errorMessage(error, "Failed to delete the file."));
    } finally {
      setIsDeleting(false);
    }
  };

  const plan = data && subscriptionPlans[data.plan];
  const uploadButton = (
    <UploadButton onFiles={upload} disabled={!canUpload}>
      <Upload className="mr-2 h-4 w-4" />
      Upload files
    </UploadButton>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Files</h1>
          <p className="text-sm text-muted-foreground">
            Upload PDF, text or Markdown files and ask Sigma about them. Only
            your workspace can see them.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link href="/dashboard/chat">
              <MessageSquare className="mr-2 h-4 w-4" />
              Ask Sigma
            </Link>
          </Button>
          {uploadButton}
        </div>
      </div>

      <UploadList
        // The table shows a file from the moment the server has it.
        uploads={uploads.filter((item) => !item.fileId)}
        onDismiss={dismiss}
      />

      {!data || !plan ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {isError ? "Failed to load files. Please try again." : "Loading files..."}
          </CardContent>
        </Card>
      ) : data.files.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <FileText className="h-5 w-5 text-muted-foreground" />
            <div>
              <p className="font-medium">No files yet</p>
              <p className="text-sm text-muted-foreground">
                Up to {plan.files.mbPerFile} MB each. Scanned PDFs cannot be
                read, because they hold pictures of text.
              </p>
            </div>
            {uploadButton}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="px-0 pb-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-4">File</TableHead>
                  <TableHead className="px-4">Status</TableHead>
                  <TableHead className="px-4">Size</TableHead>
                  <TableHead className="px-4">Uploaded</TableHead>
                  <TableHead className="px-4" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.files.map((file) => {
                  const note = fileNote(file);
                  return (
                    <TableRow key={file.id}>
                      <TableCell className="max-w-md whitespace-normal px-4">
                        <a
                          href={file.link}
                          target="_blank"
                          rel="noreferrer"
                          className="break-words underline underline-offset-4"
                        >
                          {file.name}
                        </a>
                        {file.errorMessage ? (
                          <p className="mt-1 text-xs text-destructive">
                            {file.errorMessage}
                          </p>
                        ) : note ? (
                          <p className="mt-1 text-xs text-muted-foreground">{note}</p>
                        ) : null}
                      </TableCell>
                      <TableCell className="px-4">
                        <FileStatusBadge status={file.status} />
                      </TableCell>
                      <TableCell className="px-4 tabular-nums">
                        {formatSize(file.size)}
                      </TableCell>
                      <TableCell className="px-4 text-muted-foreground">
                        {timeAgo(file.uploadedAt)}
                      </TableCell>
                      <TableCell className="px-4 text-right">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => setToDelete(file)}
                        >
                          <Trash2 className="h-4 w-4" />
                          <span className="sr-only">Delete {file.name}</span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <p className="border-t px-4 py-3 text-xs text-muted-foreground">
              {data.files.length} of {plan.files.count} files,{" "}
              {formatSize(data.usedBytes)} of{" "}
              {plan.files.totalMb.toLocaleString("en-US")} MB on the {plan.name}{" "}
              plan
            </p>
          </CardContent>
        </Card>
      )}

      <Dialog
        open={toDelete !== null}
        onOpenChange={(open) => {
          if (!open) setToDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete file?</DialogTitle>
            <DialogDescription>
              {toDelete?.name} is deleted for good, and Sigma can no longer find
              it. Chats that already quoted it keep the quote.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="destructive" onClick={handleDelete} disabled={isDeleting}>
              {isDeleting ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
