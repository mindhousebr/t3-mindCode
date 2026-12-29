import type { PlannerProtection } from "@t3tools/contracts/planner";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";

export function runMatchesInteractionMode(
  run: Pick<OrchestrationV2Run, "plannerProtection" | "plannerConfirmationRequired">,
  mode: ProviderInteractionMode,
): boolean {
  return (
    !run.plannerConfirmationRequired && (run.plannerProtection !== undefined) === (mode === "plan")
  );
}

export function mustPausePlanner(
  shown: PlannerProtection | undefined,
  effective: PlannerProtection,
): boolean {
  return effective === "advisory" && shown !== "advisory";
}
