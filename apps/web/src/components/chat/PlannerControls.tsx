import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { plannerComposerState } from "@t3tools/client-runtime/planner";
import type { ThreadOutline } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PlannerRef } from "@t3tools/contracts/planner";
import type { PlannerReviewActions } from "@t3tools/client-runtime/planner-actions";
import { T, useGT, useMessages } from "gt-react";
import { LightbulbIcon } from "lucide-react";
import { createContext, useState } from "react";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { newMessageId } from "~/lib/utils";
import { orchestrationEnvironment } from "~/state/orchestration";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerBanner } from "./ComposerBanner";
import { ComposerControl } from "./ComposerControl";
import { draftSendState } from "./chatViewSend";

export const PlannerReviewContext = createContext<PlannerReviewActions | null>(null);

export function usePlannerControls(input: {
  threadRef: ScopedThreadRef;
  threadKey: string;
  draftId: DraftId | null;
  projection: ThreadOutline | null;
  state: ReturnType<typeof plannerComposerState>;
  planning: boolean;
  multiple: boolean;
  canOperate: boolean;
  busy: boolean;
  running: boolean;
  focus: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, threadId } = input.threadRef;
  const { planning, multiple, projection, threadKey, draftId, focus } = input;
  const permitted = useAtomValue(
    orchestrationEnvironment.v2.dispatchCommand.permissionAtom(environmentId),
  );
  const enterPlanner = useOrchestrationCommand(threadEnvironment.setInteractionMode, {
    reportFailure: false,
  });
  const exitPlanner = useOrchestrationCommand(threadEnvironment.exitPlanner, {
    reportFailure: false,
  });
  const approvePlan = useOrchestrationCommand(threadEnvironment.approvePlan, {
    reportFailure: false,
  });
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const pending = pendingKeys.has(threadKey);
  const { threadProtection, nextProtection, readOnly, modelPending, canApprove } = input.state;
  const unavailable = multiple
    ? gt`Choose one agent to plan a new idea.`
    : !(planning ? nextProtection : threadProtection)
      ? gt`Choose an agent that supports proposed plans.`
      : null;
  const disabled = !input.canOperate || !permitted || input.busy || pending;
  const busy = disabled || (!planning && input.running);
  const blockSend = pending ? gt`Updating planning mode` : planning ? unavailable : null;

  const change = async (approval?: PlannerRef) => {
    const { sendInFlight } = draftSendState(threadKey);
    if (busy || sendInFlight.current || (approval && !canApprove)) return;
    if ((!planning || approval) && unavailable) {
      toastManager.add({ type: "info", title: unavailable });
      return;
    }
    if (draftId !== null) {
      useComposerDraftStore.getState().setDraftThreadContext(draftId, {
        interactionMode: planning ? "default" : "plan",
      });
      focus();
      return;
    }
    if (!projection || projection.thread.id !== threadId) return;
    const plannerExit = projection.thread.plannerReview?.ref;
    sendInFlight.current = true;
    setPendingKeys((keys) => new Set(keys).add(threadKey));
    const result = await (approval
      ? approvePlan({ environmentId, input: { threadId, messageId: newMessageId(), ...approval } })
      : planning
        ? exitPlanner({
            environmentId,
            input: { threadId, ...(plannerExit ? { plannerExit } : {}) },
          })
        : enterPlanner({
            environmentId,
            input: {
              threadId,
              interactionMode: "plan",
              ...(threadProtection ? { plannerProtection: threadProtection } : {}),
            },
          }));
    sendInFlight.current = false;
    setPendingKeys((keys) => {
      const next = new Set(keys);
      next.delete(threadKey);
      return next;
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: approval ? gt`Could not approve the plan` : gt`Could not change planning mode`,
        description: thrownErrorMessage(squashAtomCommandFailure(result), messages) ?? undefined,
      });
    }
  };
  const toggle = useStableCallback(() => {
    void change();
  });
  const approve = useStableCallback((ref: PlannerRef) => {
    void change(ref);
  });
  return {
    controls: { planning, multiple, busy, readOnly, modelPending, unavailable, toggle },
    review:
      planning && projection && !disabled && !input.running && !unavailable
        ? { projection, approve, canApprove, adjust: focus }
        : null,
    turn: {
      interactionMode: planning ? ("plan" as const) : ("default" as const),
      ...(planning && nextProtection ? { plannerProtection: nextProtection } : {}),
    },
    blockSend,
  };
}

export type PlannerControls = ReturnType<typeof usePlannerControls>["controls"];

export function PlannerButton({
  planner,
  compact = false,
}: {
  planner: PlannerControls;
  compact?: boolean;
}) {
  const gt = useGT();
  const label = gt`Plan a new idea`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ComposerControl
            type="button"
            size={compact ? "sm" : "xs"}
            aria-label={label}
            disabled={planner.busy}
            onClick={planner.toggle}
          />
        }
      >
        <LightbulbIcon aria-hidden="true" />
        {!compact && label}
      </TooltipTrigger>
      <TooltipPopup side="top">{planner.unavailable ?? label}</TooltipPopup>
    </Tooltip>
  );
}

export function PlannerBanner({ planner }: { planner: PlannerControls }) {
  const { readOnly } = planner;
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root variant={readOnly ? "info" : "warning"} density="comfortable">
        <ComposerBanner.Row layout="wrap-actions">
          <ComposerBanner.Icon>
            <LightbulbIcon aria-hidden="true" />
          </ComposerBanner.Icon>
          <ComposerBanner.Content role="status">
            <span className="py-1">
              <strong className="font-medium">
                <T>Planning</T>
              </strong>
              <ComposerBanner.Separator />
              {readOnly ? (
                <T>Read-only</T>
              ) : (
                <T>The agent was told to wait for your approval, but can still change files.</T>
              )}
              {planner.unavailable && <span className="block">{planner.unavailable}</span>}
              {planner.modelPending && !planner.unavailable && (
                <span className="block">
                  <T>
                    To approve, switch back to the current model or send a message with the selected
                    model.
                  </T>
                </span>
              )}
            </span>
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <Button
              size="xs"
              variant="ghost"
              type="button"
              disabled={planner.busy}
              onClick={planner.toggle}
            >
              <T>Exit planning</T>
            </Button>
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
