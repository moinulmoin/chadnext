import { FileText } from "lucide-react";

import type { FileSearch } from "../../../convex/files";
import { Card, CardContent } from "@/components/ui/card";

/** What Sigma found in the files, as plain text: it is never rendered. */
export function FilePassages({ passages }: Pick<FileSearch, "passages">) {
  if (passages.length === 0) {
    return (
      <Card>
        <CardContent className="py-4 text-center text-sm text-muted-foreground">
          Nothing found in your files.
        </CardContent>
      </Card>
    );
  }
  return (
    <Card>
      <CardContent className="divide-y py-1">
        {passages.map(({ fileName, link, page, text }, index) => (
          <div key={index} className="space-y-1.5 py-3">
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              className="inline-flex max-w-full items-center gap-1.5 text-sm font-medium underline underline-offset-4"
            >
              <FileText className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{fileName}</span>
              {page ? <span className="shrink-0">page {page}</span> : null}
            </a>
            <blockquote className="line-clamp-6 whitespace-pre-line break-words border-l-2 pl-3 text-sm text-muted-foreground">
              {text}
            </blockquote>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
