"use client";

import { useState, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { toast } from "sonner";

import { api } from "../../../convex/_generated/api";
import type { FileInfo } from "../../../convex/files";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { doneId, errorMessage } from "@/lib/utils";

/** `children` is the button that opens it. */
export function DeleteFileDialog({
  file,
  onDeleted,
  children,
}: {
  file: FileInfo;
  onDeleted?: () => void;
  children: ReactNode;
}) {
  const deleteFile = useMutation(api.files.deleteFile);
  const [isDeleting, setIsDeleting] = useState(false);

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      doneId(await deleteFile({ fileId: file.id }));
      toast.success("File deleted");
      onDeleted?.();
    } catch (error) {
      toast.error(errorMessage(error, "The file could not be deleted."));
      setIsDeleting(false);
    }
  };

  return (
    <Dialog>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this file?</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {file.name} is deleted for good, and Sigma stops using it straight
            away. Chats that already quoted it keep the quote.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button size="lg" variant="ghost">
              Keep it
            </Button>
          </DialogClose>
          <Button
            size="lg"
            variant="outline"
            className="border-destructive/50 text-destructive hover:text-destructive"
            onClick={handleDelete}
            disabled={isDeleting}
          >
            {isDeleting ? "Deleting…" : "Delete the file"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
