import Link from "next/link";
import { CircleAlert } from "lucide-react";

import { Button } from "@/components/ui/button";

/** Says why work was refused, with the way to get more credits. */
export function OutOfCredits({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-3 text-sm"
    >
      <CircleAlert className="h-4 w-4 shrink-0 text-destructive" />
      <p className="min-w-0 flex-1 basis-60">{message}</p>
      <Button size="sm" asChild>
        <Link href="/dashboard/billing">View plans</Link>
      </Button>
    </div>
  );
}
