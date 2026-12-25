"use client";

import { useQuery } from "@tanstack/react-query";
import { convexQuery } from "@convex-dev/react-query";

import { api } from "../../../convex/_generated/api";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { subscriptionPlans } from "@/config/subscription";

export function RunStatsCards() {
  const { data } = useQuery(convexQuery(api.runs.getStats, {}));
  const { data: credits } = useQuery(convexQuery(api.credits.getCredits, {}));

  const stats = data ?? { totalRuns: 0, runsToday: 0, tokensThisMonth: 0 };

  return (
    <div className="grid gap-4 md:grid-cols-3">
      <Card>
        <CardHeader>
          <CardDescription>Credits Left</CardDescription>
          <CardTitle className="text-3xl tabular-nums">
            {credits ? credits.balance.toLocaleString("en-US") : "—"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground">
            {credits
              ? `of ${credits.allowance.toLocaleString("en-US")} on the ${subscriptionPlans[credits.plan].name} plan`
              : "Loading…"}
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardDescription>Runs Today</CardDescription>
          <CardTitle className="text-3xl tabular-nums">
            {stats.runsToday.toLocaleString()}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground">
            {stats.totalRuns.toLocaleString()} all time
          </p>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardDescription>Tokens This Month</CardDescription>
          <CardTitle className="text-3xl tabular-nums">
            {stats.tokensThisMonth.toLocaleString()}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground">Metered across all runs</p>
        </CardContent>
      </Card>
    </div>
  );
}
