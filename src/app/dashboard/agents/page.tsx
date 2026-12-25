import { notFound } from "next/navigation";

import { ConnectedAgents } from "@/components/agents/connected-agents";
import { agentAccess } from "@/config/agents";

export default function AgentsPage() {
  if (!agentAccess.enabled) notFound();
  return <ConnectedAgents />;
}
