"use client";

import { useRef, type ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { ACCEPTED_FILES } from "@/hooks/use-file-upload";

export function UploadButton({
  onFiles,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick" | "type"> & {
  onFiles: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button type="button" onClick={() => inputRef.current?.click()} {...props} />
      <input
        ref={inputRef}
        type="file"
        multiple
        hidden
        accept={ACCEPTED_FILES}
        aria-label="Files to upload"
        onChange={(event) => {
          onFiles(Array.from(event.target.files ?? []));
          // So that choosing the same file again is noticed.
          event.target.value = "";
        }}
      />
    </>
  );
}
