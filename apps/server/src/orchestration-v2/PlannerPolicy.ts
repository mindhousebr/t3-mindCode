import type { OrchestrationV2ProviderCapabilities } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";

export function canDeliverPlanner(caps: OrchestrationV2ProviderCapabilities) {
  return (
    caps.planning.emitsProposedPlan ||
    caps.tools.supportsMcpTools ||
    caps.streaming.emitsMessageCompleted
  );
}

export function resolvePlannerPolicy(
  caps: OrchestrationV2ProviderCapabilities,
  canEnforceReadOnly: boolean,
): NonNullable<ServerProvider["planner"]> {
  return {
    route: caps.planning.emitsProposedPlan ? "native" : "skill",
    protection: canEnforceReadOnly ? "read-only" : "advisory",
    structuredQuestions: caps.planning.supportsStructuredQuestions,
  };
}
