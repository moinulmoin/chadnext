"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery } from "@tanstack/react-query";
import {
  Bot,
  Cable, // connectors
  CreditCard,
  FileText, // file-chat
  History,
  Plug, // agent-access
  Settings2,
  ShieldCheck,
  Zap,
} from "lucide-react";

import { api } from "../../../convex/_generated/api";

import { LogoutButton } from "@/components/auth/logout-button";
import { CommandMenu } from "@/components/layout/command-menu";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { agentAccess } from "@/config/agents"; // agent-access

const navigationItems = [
  { href: "/dashboard/runs", label: "Runs", icon: Zap },
  { href: "/dashboard/files", label: "Files", icon: FileText }, // file-chat
  { href: "/dashboard/connectors", label: "Connectors", icon: Cable }, // connectors
  { href: "/dashboard/approvals", label: "Approvals", icon: ShieldCheck },
  { href: "/dashboard/activity", label: "Activity", icon: History },
  ...(agentAccess.enabled // agent-access
    ? [{ href: "/dashboard/agents", label: "Connected agents", icon: Plug }] // agent-access
    : []), // agent-access
  { href: "/dashboard/billing", label: "Billing", icon: CreditCard },
  { href: "/dashboard/settings", label: "Settings", icon: Settings2 },
  { href: "/dashboard/chat", label: "Sigma", icon: Bot },
];

export function DashboardShell({
  children,
}: {
  children: ReactNode;
}) {
  const pathname = usePathname();
  const { data: pending } = useQuery(convexQuery(api.approvals.listPending, {}));

  return (
    <SidebarProvider>
      <Sidebar collapsible="offcanvas" variant="inset">
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>ChadNext</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {navigationItems.map((item) => (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton asChild isActive={pathname.startsWith(item.href)}>
                      <Link href={item.href}>
                        <item.icon />
                        <span>{item.label}</span>
                      </Link>
                    </SidebarMenuButton>
                    {item.label === "Approvals" && pending?.length ? (
                      <SidebarMenuBadge>{pending.length}</SidebarMenuBadge>
                    ) : null}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarSeparator />
        <SidebarFooter className="p-3 text-xs text-muted-foreground">
          Free credits renew monthly
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      <SidebarInset>
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b bg-background/95 px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-2">
            <SidebarTrigger />
            <span className="text-sm font-medium text-muted-foreground">Dashboard</span>
          </div>
          <div className="flex items-center gap-2">
            <CommandMenu />
            <ThemeToggle />
            <LogoutButton />
          </div>
        </header>
        <div className="flex-1 p-4 sm:p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
