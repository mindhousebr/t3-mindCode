import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import type { PlannerProtection, PlannerRef, PlannerReview } from "@t3tools/contracts/planner";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import { mustPausePlanner } from "@t3tools/shared/planner";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import { threadRunStatusIsActive, type ThreadOutline } from "./state/models.ts";

export { mustPausePlanner };

export interface PlannerTurn {
  readonly interactionMode: ProviderInteractionMode;
  readonly plannerProtection?: PlannerProtection;
}

export function plannerSendNeedsConfirmation(before: PlannerTurn, now: PlannerTurn) {
  return (
    before.interactionMode !== now.interactionMode ||
    (now.interactionMode === "plan" &&
      (!now.plannerProtection || mustPausePlanner(before.plannerProtection, now.plannerProtection)))
  );
}

export function canTogglePlanner(input: {
  focused: boolean;
  editingIndent: boolean;
  menuOpen: boolean;
  busy: boolean;
  multiple: boolean;
}): boolean {
  return input.focused && !input.editingIndent && !input.menuOpen && !input.busy && !input.multiple;
}

export function isPlannerFailure(code: string | null | undefined) {
  return (
    code === "planner-warning-required" ||
    code === "planner-unavailable" ||
    code === "planner-mode-changed"
  );
}

/** Only the current instance can advertise protection. A previous run is not a guarantee. */
export function plannerProtectionFor(
  provider: Pick<ServerProvider, "planner"> | null | undefined,
  lastErrorCode?: string | null,
): PlannerProtection | undefined {
  if (!provider?.planner || lastErrorCode === "planner-unavailable") return undefined;
  return isPlannerFailure(lastErrorCode) ? "advisory" : provider.planner.protection;
}

export class PlannerChangedError extends Schema.TaggedError<PlannerChangedError>()(
  "PlannerChangedError",
  {},
) {
  override get message() {
    return msg("Planning settings changed. Check the conversation and try again.");
  }
  get i18nMessage() {
    return [this.message];
  }
}

export function canApprovePlan(
  review: PlannerReview | undefined,
  ref: PlannerRef,
  busy: boolean,
  canOperate: boolean,
): boolean {
  return (
    canOperate &&
    !busy &&
    review?.phase === "ready" &&
    review.ref?.planId === ref.planId &&
    review.ref.revision === ref.revision
  );
}

type PlannerCard = Pick<
  Extract<OrchestrationV2TurnItem, { type: "proposed_plan" }>,
  | "type"
  | "threadId"
  | "planId"
  | "runId"
  | "nodeId"
  | "parentItemId"
  | "streaming"
  | "status"
  | "markdown"
>;

/** Resolve against the rendered card. A later explanation can retain an earlier run's proposal. */
export function approvablePlanRef(
  {
    thread,
    plans,
    runs,
    runtimeRequests,
  }: Pick<ThreadOutline, "thread" | "plans" | "runs" | "runtimeRequests">,
  card: PlannerCard,
  busy: boolean,
  canOperate: boolean,
): PlannerRef | null {
  const review = thread.plannerReview;
  if (
    thread.interactionMode !== "plan" ||
    thread.archivedAt !== null ||
    thread.deletedAt !== null ||
    thread.handoff?.state === "pending" ||
    !review?.runId ||
    !review.ref ||
    card.threadId !== thread.id ||
    card.parentItemId !== null ||
    card.streaming ||
    card.status !== "completed" ||
    !card.runId ||
    !card.markdown.trim() ||
    card.planId !== review.ref.planId
  )
    return null;
  const plan = plans.find((candidate) => candidate.id === card.planId);
  if (
    plan?.kind !== "proposed_plan" ||
    plan.status !== "active" ||
    plan.revision === undefined ||
    plan.projectId !== thread.projectId ||
    plan.threadId !== thread.id ||
    plan.runId !== card.runId ||
    plan.nodeId !== card.nodeId ||
    (!plan.detailInTurnItem && plan.markdown !== card.markdown)
  )
    return null;
  const ref = { planId: plan.id, revision: plan.revision };
  if (
    !canApprovePlan(review, ref, busy, canOperate) ||
    runtimeRequests.some((request) => request.status === "pending") ||
    runs.some((run) => threadRunStatusIsActive(run.status)) ||
    ![plan.runId, review.runId].every((id) =>
      runs.some((run) => run.id === id && run.status === "completed" && run.plannerProtection),
    )
  )
    return null;
  return ref;
}
