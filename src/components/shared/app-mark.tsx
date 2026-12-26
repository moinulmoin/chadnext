import { siteConfig } from "@/config/site";
import { cn } from "@/lib/utils";

/** The app's initial on the brand colour. Put your logo here. */
export function AppMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-10 place-items-center rounded-[28%] bg-primary font-heading text-xl font-bold text-primary-foreground",
        className,
      )}
    >
      {siteConfig.name[0]}
    </span>
  );
}
