"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAction } from "convex/react";
import { useQuery } from "@tanstack/react-query";
import { convexQuery } from "@convex-dev/react-query";
import { ArrowUpRight, Check } from "lucide-react";
import { toast } from "sonner";

import { api } from "../../../../convex/_generated/api";
import { CreditCells } from "@/components/dashboard/credit-cells";
import { LoadingTile, Notice, Page, Tile } from "@/components/shared/page";
import { Button } from "@/components/ui/button";
import { planFeatures, subscriptionPlans } from "@/config/subscription";
import { env } from "@/lib/env";
import { cn, errorMessage, formatDay, timeAgo } from "@/lib/utils";

/** For whoever sets the app up. Its users see that upgrading is not possible yet. */
function PolarSetup() {
  return (
    <Tile className="border border-dashed border-input">
      <h2 className="text-lg font-semibold">Billing is not set up</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Shown in development only. Everyone is on the Free plan and its limits
        apply. To sell Pro, add the Polar variables to your Convex deployment:
      </p>
      <pre className="mt-3 whitespace-pre-wrap wrap-anywhere rounded-lg bg-muted p-3 font-mono text-xs">
        {`npx convex env set POLAR_ORGANIZATION_TOKEN your-token
npx convex env set POLAR_PRO_PRODUCT_ID prod_your-pro-product-id
npx convex env set POLAR_WEBHOOK_SECRET your-webhook-secret`}
      </pre>
      <p className="mt-3 text-sm text-muted-foreground">
        Then point a Polar webhook at{" "}
        <code className="font-mono text-xs">/polar/events</code> on your Convex
        site URL, with the{" "}
        <code className="font-mono text-xs">subscription.*</code> and{" "}
        <code className="font-mono text-xs">order.paid</code> events.
      </p>
    </Tile>
  );
}

function BillingContent() {
  const justPaid = useSearchParams().get("checkout") === "success";

  const subscriptionQuery = useQuery(convexQuery(api.billing.getSubscription, {}));
  const statsQuery = useQuery(convexQuery(api.runs.getStats, {}));
  const creditsQuery = useQuery(convexQuery(api.credits.getCredits, {}));
  const entriesQuery = useQuery(convexQuery(api.credits.listRecentEntries, {}));
  const { data: messages } = useQuery(convexQuery(api.rateLimiter.getSigmaChatUsage, {})); // sigma

  const getCheckoutUrl = useAction(api.billing.getCheckoutUrl);
  const getPortalUrl = useAction(api.billing.getPortalUrl);

  const [isCheckoutLoading, setIsCheckoutLoading] = useState(false);
  const [isPortalLoading, setIsPortalLoading] = useState(false);

  if (subscriptionQuery.isError || statsQuery.isError || creditsQuery.isError) {
    return (
      <Notice>Your billing details could not be loaded. Reload to try again.</Notice>
    );
  }
  if (subscriptionQuery.isPending || statsQuery.isPending || creditsQuery.isPending) {
    return <LoadingTile label="Loading billing" />;
  }

  const subscription = subscriptionQuery.data;
  const stats = statsQuery.data;
  const credits = creditsQuery.data;
  const entries = entriesQuery.data ?? [];
  const plan = subscriptionPlans[subscription.plan];
  const isPro = plan.id === "pro";

  const handleUpgrade = async () => {
    setIsCheckoutLoading(true);
    try {
      const result = await getCheckoutUrl({ origin: window.location.origin });
      if (!result) {
        toast.error("Upgrading is not possible yet");
        return;
      }
      window.location.href = result.url;
    } catch (error) {
      toast.error("The checkout could not be opened", {
        description: errorMessage(error, "Please try again."),
      });
    } finally {
      setIsCheckoutLoading(false);
    }
  };

  const handleManage = async () => {
    setIsPortalLoading(true);
    try {
      const result = await getPortalUrl({});
      if (!result) {
        toast.error("Your subscription could not be opened", {
          description:
            "No Polar customer was found for your workspace. Contact support if you have an active subscription.",
        });
        return;
      }
      window.open(result.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      toast.error("Your subscription could not be opened", {
        description: errorMessage(error, "Please try again."),
      });
    } finally {
      setIsPortalLoading(false);
    }
  };

  const used = [
    messages && `${messages.used} of ${messages.limit} Sigma messages this hour`, // sigma
    `${stats.runsToday.toLocaleString("en-US")} runs today`,
    `${stats.tokensThisMonth.toLocaleString("en-US")} tokens this month`,
  ].filter(Boolean);
  const canUpgrade =
    subscription.configured && !isPro && !subscription.paymentFailed;

  return (
    <>
      {justPaid ? (
        <Notice tone="info">
          <span className="font-medium">Payment received, thank you.</span> Your
          plan and credits follow within a few seconds.
        </Notice>
      ) : null}
      {subscription.paymentFailed ? (
        <Notice
          action={
            <Button onClick={handleManage} disabled={isPortalLoading}>
              Update payment method
            </Button>
          }
        >
          Your last payment failed. Update your payment method to keep Pro and
          its credits.
        </Notice>
      ) : null}

      <Tile className="sm:p-8">
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="font-heading text-7xl leading-none font-semibold tracking-[-0.03em] tabular-nums sm:text-8xl">
            {credits.balance.toLocaleString("en-US")}
          </span>
          <span className="text-lg text-muted-foreground">
            of {credits.allowance.toLocaleString("en-US")} credits left
          </span>
        </p>
        <CreditCells
          balance={credits.balance}
          allowance={credits.allowance}
          className="mt-6"
        />
        {credits.outOfCredits ? (
          <p role="alert" className="mt-4 font-medium">
            {credits.outOfCredits}
          </p>
        ) : null}
        <p className="mt-4 max-w-prose text-muted-foreground">
          A run uses {credits.runCost} credit{credits.runCost === 1 ? "" : "s"},
          given back if it fails.{" "}
          {credits.renewsAt && !subscription.cancelAtPeriodEnd
            ? `New credits arrive on ${formatDay(credits.renewsAt)}, and unused ones expire then. `
            : null}
          At zero, runs stop. You are never charged extra.
        </p>
        {subscription.renewsAt ? (
          <p className="mt-2 text-muted-foreground">
            {subscription.cancelAtPeriodEnd
              ? `You cancelled ${plan.name}. It ends on ${formatDay(subscription.renewsAt)}, and you won't be charged again.`
              : `${plan.name} renews on ${formatDay(subscription.renewsAt)}.`}
          </p>
        ) : null}
        <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted-foreground tabular-nums">
          {used.map((text) => (
            <span key={text as string}>{text}</span>
          ))}
        </p>
      </Tile>

      <div className="grid gap-3 @2xl:grid-cols-2">
        {[subscriptionPlans.free, subscriptionPlans.pro].map((offer) => {
          const isCurrent = subscription.plan === offer.id;
          return (
            <Tile
              key={offer.id}
              className={cn(
                "flex flex-col border-2 border-transparent",
                offer.id === "pro" && canUpgrade && "border-primary",
              )}
            >
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-lg font-semibold">{offer.name}</h2>
                {isCurrent ? (
                  <span className="text-[13px] text-muted-foreground">
                    Your plan
                  </span>
                ) : null}
              </div>
              <p className="mt-1">
                <span className="font-heading text-3xl font-semibold tabular-nums">
                  ${offer.price}
                </span>{" "}
                <span className="text-sm text-muted-foreground">a month</span>
              </p>
              <ul className="mt-4 mb-5 space-y-2 text-sm">
                {planFeatures(offer).map((feature) => (
                  <li key={feature} className="flex gap-2">
                    <Check className="mt-0.5 size-4 shrink-0 text-brand-text" />
                    {feature}
                  </li>
                ))}
              </ul>
              {offer.id === "pro" && canUpgrade ? (
                <Button
                  size="lg"
                  className="mt-auto w-full"
                  onClick={handleUpgrade}
                  disabled={isCheckoutLoading}
                >
                  {isCheckoutLoading ? "Opening the checkout…" : "Upgrade to Pro"}
                  <ArrowUpRight />
                </Button>
              ) : null}
              {offer.id === "pro" && !isPro && !subscription.configured ? (
                <p className="mt-auto text-sm text-muted-foreground">
                  Upgrading is not possible yet.
                </p>
              ) : null}
              {offer.id === "pro" && isPro ? (
                <Button
                  size="lg"
                  variant="outline"
                  className="mt-auto w-full"
                  onClick={handleManage}
                  disabled={isPortalLoading}
                >
                  Manage your subscription
                  <ArrowUpRight />
                </Button>
              ) : null}
            </Tile>
          );
        })}
      </div>
      {env.NODE_ENV === "development" && !subscription.configured ? (
        <PolarSetup />
      ) : null}

      {entries.length > 0 ? (
        <Tile>
          <h2 className="mb-1 text-lg font-semibold">Where credits went</h2>
          <ul className="divide-y text-sm">
            {entries.map((entry) => (
              <li key={entry._id} className="flex items-baseline gap-4 py-2.5">
                <div className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
                  <p className="line-clamp-2 flex-1 wrap-anywhere">
                    {entry.description}
                  </p>
                  <p className="text-[13px] text-muted-foreground">
                    {timeAgo(entry.createdAt)}
                  </p>
                </div>
                <span
                  className={cn(
                    "w-14 text-right font-medium tabular-nums",
                    entry.amount > 0 && "text-brand-text",
                  )}
                >
                  {entry.amount > 0 ? "+" : "−"}
                  {Math.abs(entry.amount).toLocaleString("en-US")}
                </span>
                <span className="w-20 text-right text-muted-foreground tabular-nums">
                  {entry.balanceAfter.toLocaleString("en-US")} left
                </span>
              </li>
            ))}
          </ul>
        </Tile>
      ) : null}
      <p className="px-1 text-sm text-muted-foreground">
        Polar handles payments and sales tax.
      </p>
    </>
  );
}

export default function BillingPage() {
  return (
    <Page title="Billing">
      <Suspense fallback={<LoadingTile label="Loading billing" />}>
        <BillingContent />
      </Suspense>
    </Page>
  );
}
