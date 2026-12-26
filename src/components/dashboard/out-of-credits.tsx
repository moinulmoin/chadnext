import Link from "next/link";

import { Notice } from "@/components/shared/page";
import { Button } from "@/components/ui/button";

/** Says why work was refused, with the way to get more credits. */
export function OutOfCredits({ message }: { message: string }) {
  return (
    <Notice
      action={
        <Button size="sm" variant="outline" asChild>
          <Link href="/dashboard/billing">See the plans</Link>
        </Button>
      }
    >
      {message}
    </Notice>
  );
}
