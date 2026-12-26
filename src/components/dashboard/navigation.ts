import {
  Bot, // agent-access
  Cable, // connectors
  CreditCard,
  FileText, // file-chat
  History,
  House,
  Settings2,
  ShieldCheck,
  Zap,
} from "lucide-react";

import { agentAccess } from "@/config/agents"; // agent-access

type NavigationItem = {
  href: string;
  label: string;
  icon: typeof House;
  /** On a phone: in the bar at the bottom. The rest is under More. */
  tab?: true;
};

/** Where the daily work is. Keep it to five: everything here is always shown. */
export const dailyItems: NavigationItem[] = [
  { href: "/dashboard", label: "Home", icon: House, tab: true },
  { href: "/dashboard/files", label: "Files", icon: FileText, tab: true }, // file-chat
  { href: "/dashboard/runs", label: "Runs", icon: Zap, tab: true },
  { href: "/dashboard/approvals", label: "Approvals", icon: ShieldCheck },
  { href: "/dashboard/connectors", label: "Connectors", icon: Cable }, // connectors
];

/** What people set up once, in the account menu. */
export const accountItems: NavigationItem[] = [
  { href: "/dashboard/billing", label: "Billing", icon: CreditCard },
  ...(agentAccess.enabled // agent-access
    ? [{ href: "/dashboard/agents", label: "Connected agents", icon: Bot }] // agent-access
    : []), // agent-access
  { href: "/dashboard/activity", label: "Activity", icon: History },
  { href: "/dashboard/settings", label: "Settings", icon: Settings2 },
];

export const isCurrent = (href: string, pathname: string) =>
  href === "/dashboard" ? pathname === href : pathname.startsWith(href);
