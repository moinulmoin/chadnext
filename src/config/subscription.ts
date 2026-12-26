/**
 * Plans, credits per plan and what each action costs. The app and the backend
 * (convex/) both read this file, so keep it free of imports.
 */

/** Credits taken when an action starts; given back if it fails. */
export const creditCosts = {
  run: 1,
} as const

export const freePlan = {
  id: "free",
  name: "Free",
  description: "Perfect for getting started",
  price: 0,
  // Granted on the 1st of each month (UTC). Unused credits expire.
  credits: 20,
  sigmaMessagesPerHour: 20,
  files: { count: 10, mbPerFile: 5, totalMb: 25 }, // file-chat
  features: ["Email support", "Community access"],
} as const

export const proPlan = {
  id: "pro",
  name: "Pro",
  description: "For power users running all day",
  price: 29,
  // Granted for each paid billing period. Unused credits expire.
  credits: 1000,
  sigmaMessagesPerHour: 200,
  // file-chat: Convex takes uploads of 20 MB at most.
  files: { count: 500, mbPerFile: 15, totalMb: 2000 }, // file-chat
  features: ["Priority email support", "Community access"],
} as const

export const subscriptionPlans = {
  free: freePlan,
  pro: proPlan,
} as const

export type Plan = typeof freePlan | typeof proPlan
export type PlanId = Plan["id"]

/** The plan's limits, then its other features, as shown on pricing cards. */
export function planFeatures(plan: Plan): string[] {
  return [
    `${plan.credits.toLocaleString("en-US")} credits per month`,
    `${plan.sigmaMessagesPerHour} Sigma messages per hour`, // sigma
    `${plan.files.count} files, ${plan.files.totalMb.toLocaleString("en-US")} MB in total`, // file-chat
    ...plan.features,
  ]
}
