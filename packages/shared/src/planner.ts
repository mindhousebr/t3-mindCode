import type { PlannerProtection } from "@t3tools/contracts/planner";

export function mustPausePlanner(
  shown: PlannerProtection | undefined,
  effective: PlannerProtection,
): boolean {
  return effective === "advisory" && shown !== "advisory";
}
