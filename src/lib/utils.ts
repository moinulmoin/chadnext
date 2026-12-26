import { ConvexError } from "convex/values"
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** A path in this app to go to after signing in; anything else is ignored. */
export function nextPath(next: unknown): string {
  const origin = "http://app.invalid"
  if (typeof next === "string" && next.startsWith("/") && URL.canParse(next, origin)) {
    const url = new URL(next, origin)
    // "//host" would leave the app again.
    if (url.origin === origin && !url.pathname.startsWith("//")) {
      return url.pathname + url.search
    }
  }
  return "/dashboard"
}

export function timeAgo(timestamp: number) {
  const seconds = Math.floor((Date.now() - timestamp) / 1000)

  if (seconds < 60) {
    return "just now"
  }

  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) {
    return `${minutes}m ago`
  }

  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return `${hours}h ago`
  }

  const days = Math.floor(hours / 24)
  if (days < 30) {
    return `${days}d ago`
  }

  const months = Math.floor(days / 30)
  if (months < 12) {
    return `${months}mo ago`
  }

  return `${Math.floor(months / 12)}y ago`
}

/** What was asked for, short enough for a title or a list. */
export function runTitle(instruction: string, length = 80): string {
  const line = instruction.trim().split("\n")[0].trim();
  if (line.length <= length) return line;
  const cut = line.slice(0, length);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 20 ? cut.lastIndexOf(" ") : length)}…`;
}

/** ConvexError keeps the user-facing text in `data`; `message` is a server trace. */
export function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ConvexError) {
    return typeof error.data === "string" ? error.data : error.data.message;
  }
  return error instanceof Error ? error.message : fallback;
}

export function isOutOfCredits(error: unknown): boolean {
  return error instanceof ConvexError && error.data?.code === "out_of_credits";
}

export function formatDay(time: number): string {
  // Credits renew at 00:00 UTC, so name the UTC day wherever it is read.
  return new Date(time).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

type Outcome =
  | { status: "done"; id: string }
  | { status: "needs_approval"; message: string }
  | { status: "refused"; message: string; code?: string };

/** The id of the record an action wrote; throws when it did not write. */
export function doneId(outcome: Outcome): string {
  if (outcome.status === "done") return outcome.id;
  throw new ConvexError({
    message: outcome.message,
    code: outcome.status === "refused" ? (outcome.code ?? "refused") : "needs_approval",
  });
}
