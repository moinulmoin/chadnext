/**
 * Every action that writes, and who has to ask a person first. The app and the
 * backend (convex/) both read this file, so keep it free of imports.
 */

/**
 * person: someone clicking in the app.
 * sigma:  the in-app assistant, acting for a person.
 * agent:  an outside agent, acting for a person.
 */
export type CallerKind = "person" | "sigma" | "agent"

export const writeActions = {
  createRun: {
    label: "Create a run",
    needsApproval: { person: false, sigma: true, agent: true },
  },
  retryRun: {
    label: "Retry a run",
    needsApproval: { person: false, sigma: true, agent: true },
  },
  deleteRun: {
    label: "Delete a run",
    needsApproval: { person: false, sigma: true, agent: true },
  },
} as const satisfies Record<
  string,
  { label: string; needsApproval: Record<CallerKind, boolean> }
>

export type WriteActionName = keyof typeof writeActions

/** A request nobody decides on in this time can no longer be approved. */
export const approvalExpiryHours = 24
