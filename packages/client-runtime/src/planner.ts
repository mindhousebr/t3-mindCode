import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { draftModelPickMatchesThread } from "@t3tools/shared/model";
import { canWhenClauseMatch } from "./keybindingWhen.ts";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import type { PlannerProtection, PlannerRef, PlannerReview } from "@t3tools/contracts/planner";
import type { ProviderInteractionMode } from "@t3tools/contracts/providerPolicy";
import { mustPausePlanner } from "@t3tools/shared/planner";
import type { ServerProvider } from "@t3tools/contracts/server";
import { SCHEDULED_PLANNER_WARNING } from "@t3tools/contracts/scheduledTask";
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import { threadRunStatusIsActive, type ThreadOutline } from "./state/models.ts";

export { mustPausePlanner };

export interface PlannerTurn {
  readonly interactionMode: ProviderInteractionMode;
  readonly plannerProtection?: PlannerProtection;
}

type PlannerProvider = Pick<ServerProvider, "instanceId" | "planner">;
type PlannerRuntime = {
  readonly providerInstanceId: ProviderInstanceId;
  readonly lastErrorCode?: string | null;
};

export function plannerTurn(
  interactionMode: ProviderInteractionMode,
  providers: readonly PlannerProvider[] | null | undefined,
  instanceId: ProviderInstanceId | null | undefined,
  runtime?: PlannerRuntime | null,
): PlannerTurn {
  if (interactionMode !== "plan") return { interactionMode };
  const plannerProtection = plannerProtectionFor(
    providers?.find((provider) => provider.instanceId === instanceId),
    runtime?.providerInstanceId === instanceId ? runtime?.lastErrorCode : null,
  );
  return { interactionMode, ...(plannerProtection ? { plannerProtection } : {}) };
}

export function scheduledPlannerState(
  draft: { interactionMode: ProviderInteractionMode; plannerConfirmed: boolean },
  providers: readonly PlannerProvider[] | null | undefined,
  instanceId: ProviderInstanceId | null | undefined,
  lastRunError: string | null | undefined,
) {
  const { interactionMode, plannerConfirmed } = draft;
  const { plannerProtection: advertised } = plannerTurn(interactionMode, providers, instanceId);
  const plannerProtection =
    advertised && lastRunError === SCHEDULED_PLANNER_WARNING ? "advisory" : advertised;
  return {
    turn: {
      interactionMode,
      ...(plannerProtection === "read-only" || (plannerProtection && plannerConfirmed)
        ? { plannerProtection }
        : {}),
    },
    notice:
      interactionMode !== "plan"
        ? null
        : plannerProtection === "read-only"
          ? msg("Read-only")
          : !plannerProtection
            ? msg("Choose an agent that supports proposed plans.")
            : msg("The agent was told to wait for your approval, but can still change files."),
    confirmation:
      plannerProtection === "advisory"
        ? msg("Allow scheduled planning despite this warning")
        : null,
  };
}

// Approval runs on the saved thread model. Switching provider instances waits for the next send.
export function plannerComposerState({
  providers,
  runtime,
  threadModel,
  nextModel,
}: {
  providers: readonly PlannerProvider[] | null | undefined;
  runtime?: PlannerRuntime | null | undefined;
  threadModel: ModelSelection | null | undefined;
  nextModel?: ModelSelection | null | undefined;
}) {
  const threadProtection = plannerTurn(
    "plan",
    providers,
    threadModel?.instanceId,
    runtime,
  ).plannerProtection;
  const modelPending = !!(
    nextModel &&
    threadModel &&
    nextModel !== threadModel &&
    !draftModelPickMatchesThread(nextModel, threadModel)
  );
  const nextProtection =
    nextModel && nextModel.instanceId !== threadModel?.instanceId
      ? plannerTurn("plan", providers, nextModel.instanceId, runtime).plannerProtection
      : threadProtection;
  return {
    threadProtection,
    nextProtection,
    readOnly: threadProtection === "read-only" && nextProtection === "read-only",
    modelPending,
    canApprove: !!threadProtection && !modelPending,
  };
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

export type PlannerShortcut = "togglePlanner" | `togglePlanner:${string}:${string}`;

export function plannerPaletteCommand(registered: ReadonlySet<string>) {
  if (registered.has("exitPlanning")) return "exitPlanning" as const;
  return registered.has("planIdea") ? ("planIdea" as const) : null;
}

// The native command registry carries strings. Keep the modifier order identical on iOS and Android.
export function plannerKeyboardCommands(
  rules: ResolvedKeybindingsConfig | undefined,
  editor: {
    focused: boolean;
    editingIndent: boolean;
    menuOpen: boolean;
    busy: boolean;
    empty: boolean;
    draft: boolean;
  },
): PlannerShortcut[] {
  if (!canTogglePlanner({ ...editor, multiple: false })) return [];
  const bindings = rules?.filter((rule) => rule.command === "composer.togglePlanner");
  if (!bindings?.length) return ["togglePlanner"];
  const commands: PlannerShortcut[] = [];
  for (const { shortcut: s, whenAst } of bindings) {
    if (
      !canWhenClauseMatch(whenAst, {
        isDesktop: false,
        isMac: false,
        composerFocus: true,
        editableFocus: true,
        composerEmpty: editor.empty,
        draftThreadRoute: editor.draft,
        turnRunning: false,
        terminalFocus: false,
        previewFocus: false,
      })
    )
      continue;
    const flags =
      (s.modKey ? "m" : "") +
      (s.metaKey ? "d" : "") +
      (s.ctrlKey ? "c" : "") +
      (s.altKey ? "a" : "") +
      (s.shiftKey ? "s" : "");
    if (flags === "s" && s.key === "tab") commands.push("togglePlanner");
    else if ((s.key === "tab" || s.key === "enter" || /^[a-z0-9]$/.test(s.key)) && flags)
      commands.push(`togglePlanner:${flags}:${s.key}`);
  }
  return commands;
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
