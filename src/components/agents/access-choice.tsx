"use client";

import { writeActions } from "@/config/actions";
import { cn } from "@/lib/utils";

export type AgentAccess = "read" | "write";

const listLabels = (needsApproval: boolean) =>
  new Intl.ListFormat("en").format(
    Object.values(writeActions)
      .filter((action) => !("overMcp" in action)) // file-chat
      .filter((action) => action.needsApproval.agent === needsApproval)
      .map((action) => action.label.toLowerCase()),
  );

/** Follows src/config/actions.ts, so it cannot promise an approval that is off. */
function writeDescription() {
  const asks = listLabels(true);
  const acts = listLabels(false);
  return [
    asks && `It can ask to ${asks}. Nothing happens until you approve each request.`,
    acts && `It can ${acts} without asking.`,
  ]
    .filter(Boolean)
    .join(" ");
}

const OPTIONS = {
  read: {
    label: "Read only",
    description: [
      "It can see your runs and their results, your usage and your credits.",
      "It can also search and read your uploaded files.", // file-chat
    ].join(" "),
  },
  write: { label: "Read and write", description: writeDescription() },
};

export function AccessChoice({
  value,
  onChange,
  canWrite = true,
}: {
  value: AgentAccess;
  onChange: (access: AgentAccess) => void;
  canWrite?: boolean;
}) {
  const choices: AgentAccess[] = canWrite ? ["read", "write"] : ["read"];
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-medium">What it may do</legend>
      {choices.map((access) => (
        <label
          key={access}
          className={cn(
            "flex cursor-pointer gap-3 rounded-xl border p-3.5 text-sm has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-text",
            value === access && "border-foreground bg-muted/60",
          )}
        >
          <input
            type="radio"
            name="access"
            className="mt-0.5 size-4 shrink-0 accent-foreground outline-none"
            checked={value === access}
            onChange={() => onChange(access)}
          />
          <span>
            <span className="text-base font-medium">{OPTIONS[access].label}</span>
            <span className="block text-muted-foreground">
              {OPTIONS[access].description}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
