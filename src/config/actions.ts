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
    label: "Start a run",
    yes: "Start the run",
    no: "Don't start",
    effect: "The result is saved in Runs.",
    done: "Run started",
    needsApproval: { person: false, sigma: true, agent: true },
  },
  retryRun: {
    label: "Try a run again",
    yes: "Try it again",
    no: "Leave it",
    effect: "The new result is saved in the same run.",
    done: "Run started again",
    needsApproval: { person: false, sigma: true, agent: true },
  },
  deleteRun: {
    label: "Delete a run",
    yes: "Delete the run",
    no: "Keep it",
    effect: "Deletes the run and its result for good.",
    done: "Run deleted",
    needsApproval: { person: false, sigma: true, agent: true },
  },
  // file-chat: start
  addFile: {
    label: "Upload a file",
    yes: "Upload the file",
    no: "Don't upload",
    effect: "The file is saved in Files.",
    done: "File uploaded",
    needsApproval: { person: false, sigma: true, agent: true },
    overMcp: false,
  },
  deleteFile: {
    label: "Delete a file",
    yes: "Delete the file",
    no: "Keep it",
    effect: "Deletes the file for good. Answers can no longer use it.",
    done: "File deleted",
    needsApproval: { person: false, sigma: true, agent: true },
    overMcp: false,
  },
  // file-chat: end
} as const satisfies Record<
  string,
  {
    /** As in "Sigma wants to start a run", and in the activity log. */
    label: string
    /** The two buttons on a request. They say what happens, not "OK". */
    yes: string
    no: string
    /** What saying yes does. A cost in credits is added to it. */
    effect: string
    done: string
    needsApproval: Record<CallerKind, boolean>
    /** false: outside agents have no tool for it (convex/mcp.ts). */
    overMcp?: false
  }
>

export type WriteActionName = keyof typeof writeActions

/** A request nobody decides on in this time can no longer be approved. */
export const approvalExpiryHours = 24
