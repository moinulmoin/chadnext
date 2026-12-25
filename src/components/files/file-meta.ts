import type { FileInfo } from "../../../convex/files";
import { timeAgo } from "@/lib/utils";

const MB = 1024 * 1024;

export const formatSize = (bytes: number) =>
  bytes < MB
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / MB).toLocaleString("en-US", { maximumFractionDigits: 1 })} MB`;

export const fileMeta = ({ pages, size, uploadedAt }: FileInfo) =>
  [
    pages && `${pages} page${pages === 1 ? "" : "s"}`,
    formatSize(size),
    timeAgo(uploadedAt),
  ]
    .filter(Boolean)
    .join(", ");

export const scannedNote = ({ pages, pagesWithoutText }: FileInfo) =>
  pagesWithoutText
    ? `${pagesWithoutText} of ${pages} pages have no text, so Sigma cannot see them. They may be scans.`
    : null;
