import type { ReactNode } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft } from "lucide-react";

import { cn } from "@/lib/utils";

/** The title and column every signed-in page sits in. */
export function Page({
  title,
  description,
  actions,
  back,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-5 sm:px-6 sm:py-8">
      {back ? (
        <Link
          href={back.href}
          className="mb-3 inline-flex h-9 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {back.label}
        </Link>
      ) : null}
      <header className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.015em] wrap-anywhere sm:text-4xl">
            {title}
          </h1>
          {description ? (
            <div className="mt-1.5 flex max-w-prose flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
              {description}
            </div>
          ) : null}
        </div>
        {actions}
      </header>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

export function Tile({
  className,
  ...props
}: React.ComponentProps<"section">) {
  return (
    <section
      className={cn("rounded-2xl bg-card p-5 sm:p-6", className)}
      {...props}
    />
  );
}

/** A tile with nothing in it yet, still loading, or that failed to load. */
export function EmptyTile({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <Tile className="sm:p-10">
      <h2 className="text-2xl font-semibold">{title}</h2>
      <div className="mt-2 max-w-md text-muted-foreground">{children}</div>
    </Tile>
  );
}

export function LoadingTile({ label }: { label: string }) {
  return (
    <Tile role="status" aria-label={label} className="space-y-3">
      {["w-2/5", "w-4/5", "w-3/5"].map((width) => (
        <div
          key={width}
          className={cn("h-4 animate-pulse rounded-full bg-muted", width)}
        />
      ))}
    </Tile>
  );
}

/** Something went wrong or needs a look, with what to do about it. */
export function Notice({
  children,
  action,
  tone = "problem",
}: {
  children: ReactNode;
  action?: ReactNode;
  tone?: "problem" | "info";
}) {
  return (
    <div
      role={tone === "problem" ? "alert" : "status"}
      className="flex flex-wrap items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm"
    >
      <AlertCircle
        className={cn(
          "size-4 shrink-0",
          tone === "problem" ? "text-destructive" : "text-brand-text",
        )}
      />
      <div className="min-w-0 flex-1 basis-52">{children}</div>
      {action}
    </div>
  );
}
