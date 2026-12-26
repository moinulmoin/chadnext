"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import { Ellipsis, LogOut, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

import { api } from "../../../convex/_generated/api";
import {
  accountItems,
  dailyItems,
  isCurrent,
} from "@/components/dashboard/navigation";
import { AppMark } from "@/components/shared/app-mark";
import { SigmaDock } from "@/components/sigma/sigma-dock"; // sigma
import { SigmaProvider } from "@/components/sigma/sigma-provider"; // sigma
import { SigmaTab } from "@/components/sigma/sigma-tab"; // sigma
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/ui/sheet";
import { siteConfig } from "@/config/site";
import { useSignOut } from "@/hooks/use-sign-out";
import { cn } from "@/lib/utils";

const useWaiting = () =>
  useQuery(convexQuery(api.approvals.listPending, {})).data?.length ?? 0;

const useCredits = () =>
  useQuery(
    convexQuery(api.credits.getCredits, {}),
  ).data?.balance.toLocaleString("en-US");

function useThemeItem() {
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  return {
    icon: isDark ? Sun : Moon,
    label: isDark ? "Light theme" : "Dark theme",
    toggle: () => setTheme(isDark ? "light" : "dark"),
  };
}

/** How many requests are waiting for an answer. */
function Count({ value, className }: { value: number; className?: string }) {
  if (value === 0) return null;
  return (
    <span
      className={cn(
        "grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground tabular-nums",
        className,
      )}
    >
      {value}
      <span className="sr-only"> waiting for you</span>
    </span>
  );
}

function AccountMenu() {
  const signOut = useSignOut();
  const theme = useThemeItem();
  const { data: profile } = useQuery(convexQuery(api.users.getProfile, {}));
  const initials = (profile?.name || profile?.email || "")
    .split(/[\s@]+/)
    .slice(0, profile?.name ? 2 : 1)
    .map((word) => word[0]?.toUpperCase())
    .join("");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="rounded-full" aria-label="Account">
        <Avatar className="size-10">
          <AvatarImage src={profile?.picture ?? undefined} alt="" />
          <AvatarFallback className="bg-input/60 text-sm font-semibold text-foreground">
            {initials}
          </AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" className="w-60">
        <div className="px-2 py-1.5">
          {profile?.name ? (
            <p className="truncate text-sm font-medium">{profile.name}</p>
          ) : null}
          <p className="truncate text-[13px] text-muted-foreground">
            {profile?.email}
          </p>
        </div>
        <DropdownMenuSeparator />
        {accountItems.map(({ href, label, icon: Icon }) => (
          <DropdownMenuItem key={href} asChild>
            <Link href={href}>
              <Icon />
              {label}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={theme.toggle}>
          <theme.icon />
          {theme.label}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={signOut}>
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Down the left side, from 1024 px. */
function Rail() {
  const pathname = usePathname();
  const waiting = useWaiting();
  const credits = useCredits();
  const onBilling = isCurrent("/dashboard/billing", pathname);

  return (
    <nav
      aria-label="Main"
      className="sticky top-0 hidden h-dvh w-26 shrink-0 flex-col items-center gap-4 overflow-y-auto px-1 py-4 lg:flex"
    >
      <Link
        href="/dashboard"
        aria-label={siteConfig.name}
        className="mb-2 rounded-xl"
      >
        <AppMark />
      </Link>
      {dailyItems.map(({ href, label, icon: Icon }) => {
        const current = isCurrent(href, pathname);
        return (
          <Link
            key={href}
            href={href}
            aria-current={current ? "page" : undefined}
            className={cn(
              "group relative flex w-full flex-col items-center gap-1 rounded-xl text-[13px]",
              current
                ? "font-semibold"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span
              className={cn(
                "grid h-9 w-14 place-items-center rounded-full",
                current
                  ? "bg-foreground text-background"
                  : "group-hover:bg-accent",
              )}
            >
              <Icon className="size-5" />
            </span>
            {label}
            {href === "/dashboard/approvals" ? (
              <Count
                value={waiting}
                className="absolute -top-1 right-3 ring-2 ring-desk"
              />
            ) : null}
          </Link>
        );
      })}
      <Link
        href="/dashboard/billing"
        aria-current={onBilling ? "page" : undefined}
        className={cn(
          "mt-auto flex w-21 flex-col items-center rounded-xl py-2 text-[13px]",
          onBilling ? "bg-foreground text-background" : "hover:bg-accent",
        )}
      >
        <span className="font-heading text-xl leading-none font-semibold tabular-nums">
          {credits ?? "–"}
        </span>
        <span className={cn("mt-1", !onBilling && "text-muted-foreground")}>
          credits left
        </span>
      </Link>
      <AccountMenu />
    </nav>
  );
}

const menuRow =
  "flex h-12 w-full items-center gap-3 rounded-lg px-3 text-left [&_svg]:size-5";

/** Along the bottom of a phone. */
function Tabs() {
  const pathname = usePathname();
  const waiting = useWaiting();
  const credits = useCredits();
  const signOut = useSignOut();
  const theme = useThemeItem();
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const tabs = dailyItems.filter(({ tab }) => tab);
  const more = [...dailyItems.filter(({ tab }) => !tab), ...accountItems];
  const inMore = more.some(({ href }) => isCurrent(href, pathname));
  const tabClass = (current: boolean) =>
    cn(
      "relative flex flex-1 flex-col items-center justify-center gap-0.5 text-xs",
      current ? "font-semibold" : "text-muted-foreground",
    );
  const items = tabs.map(({ href, label, icon: Icon }) => {
    const current = isCurrent(href, pathname);
    return (
      <Link
        key={href}
        href={href}
        aria-current={current ? "page" : undefined}
        className={tabClass(current)}
      >
        <Icon className="size-5.5" />
        {label}
      </Link>
    );
  });

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex h-[calc(4rem+env(safe-area-inset-bottom))] border-t bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {items.slice(0, 2)}
      <SigmaTab /> {/* sigma */}
      {items.slice(2)}
      <button
        type="button"
        className={tabClass(inMore)}
        onClick={() => setIsMenuOpen(true)}
      >
        <Ellipsis className="size-5.5" />
        More
        <Count
          value={waiting}
          className="absolute top-1.5 left-[calc(50%+6px)]"
        />
      </button>
      <Sheet open={isMenuOpen} onOpenChange={setIsMenuOpen}>
        <SheetContent
          side="bottom"
          className="gap-0 rounded-t-2xl p-3 pt-10"
          onOpenAutoFocus={(event) => event.preventDefault()}
        >
          <SheetTitle className="sr-only">More</SheetTitle>
          <SheetDescription className="sr-only">Other pages</SheetDescription>
          {more.map(({ href, label, icon: Icon }) => {
            const current = isCurrent(href, pathname);
            return (
              <Link
                key={href}
                href={href}
                aria-current={current ? "page" : undefined}
                onClick={() => setIsMenuOpen(false)}
                className={cn(
                  menuRow,
                  current ? "bg-accent font-semibold" : "hover:bg-accent",
                )}
              >
                <Icon />
                {label}
                {href === "/dashboard/approvals" ? (
                  <Count value={waiting} className="ml-auto" />
                ) : href === "/dashboard/billing" && credits ? (
                  <span className="ml-auto text-sm font-normal text-muted-foreground">
                    {credits} credits left
                  </span>
                ) : null}
              </Link>
            );
          })}
          <button
            type="button"
            className={cn(menuRow, "hover:bg-accent")}
            onClick={theme.toggle}
          >
            <theme.icon />
            {theme.label}
          </button>
          <button
            type="button"
            className={cn(menuRow, "hover:bg-accent")}
            onClick={signOut}
          >
            <LogOut />
            Sign out
          </button>
        </SheetContent>
      </Sheet>
    </nav>
  );
}

export function DashboardShell({ children }: { children: ReactNode }) {
  return (
    <>
      <SigmaProvider> {/* sigma */}
        <div className="flex min-h-dvh bg-desk">
          <Rail />
          <main className="@container min-w-0 flex-1 pb-[calc(4rem+env(safe-area-inset-bottom))] has-[~[data-back-to-chat]]:pb-[calc(8rem+env(safe-area-inset-bottom))] lg:pb-0">
            {children}
          </main>
          <SigmaDock /> {/* sigma */}
          <Tabs />
        </div>
      </SigmaProvider> {/* sigma */}
    </>
  );
}
