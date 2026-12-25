import { cn } from "@/lib/utils";

/** More credits than this are drawn as a bar. */
const MAX_CELLS = 30;

/** One cell for each credit on a small plan, a bar on a large one. */
export function CreditCells({
  balance,
  allowance,
  className,
}: {
  balance: number;
  allowance: number;
  className?: string;
}) {
  const label = `${balance.toLocaleString("en-US")} of ${allowance.toLocaleString("en-US")} credits left`;
  if (allowance > MAX_CELLS) {
    const share = allowance > 0 ? Math.min(100, (balance / allowance) * 100) : 0;
    return (
      <div
        role="img"
        aria-label={label}
        className={cn("h-4 overflow-hidden rounded-full bg-accent", className)}
      >
        <div className="h-full bg-primary" style={{ width: `${share}%` }} />
      </div>
    );
  }
  return (
    <div
      role="img"
      aria-label={label}
      className={cn("flex h-9 gap-1", className)}
    >
      {Array.from({ length: allowance }, (_, index) => (
        <span
          key={index}
          className={cn(
            "flex-1 rounded-sm",
            index < balance ? "bg-primary" : "bg-accent",
          )}
        />
      ))}
    </div>
  );
}
