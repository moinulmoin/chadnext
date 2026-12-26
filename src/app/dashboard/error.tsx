"use client";

import { Page, Tile } from "@/components/shared/page";
import { Button } from "@/components/ui/button";

/** Convex queries throw while rendering; the menu and Sigma stay usable. */
export default function DashboardError({ reset }: { reset: () => void }) {
  return (
    <Page title="This page could not be loaded">
      <Tile role="alert">
        <p className="text-muted-foreground">
          Check your connection and try again. Nothing you saved is lost.
        </p>
        <Button size="lg" className="mt-4" onClick={reset}>
          Try again
        </Button>
      </Tile>
    </Page>
  );
}
