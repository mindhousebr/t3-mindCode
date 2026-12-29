import type { EnvironmentId, ThreadId, MessageId } from "@t3tools/contracts/baseSchemas";
import type { PlannerRef, PlannerProtection } from "@t3tools/contracts/planner";
import * as Atom from "effect/reactivity/Atom";
import { scopedThreadKey } from "./environment/index.ts";
import type { createThreadEnvironmentAtoms } from "./state/threadCommands.ts";
import { runAtomCommand } from "./state/runtime.ts";
import type { ThreadOutline } from "./state/models.ts";

const pending = Atom.family((_key: string) => Atom.make(false).pipe(Atom.keepAlive));
type ThreadRef = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
export const plannerPendingAtom = (ref: ThreadRef) => pending(scopedThreadKey(ref));

export type PlannerReviewActions = {
  readonly projection: ThreadOutline;
  readonly canApprove: boolean;
  readonly approve: (ref: PlannerRef) => void;
  readonly adjust: () => void;
};

export async function runPlannerAction(
  registry: Parameters<typeof runAtomCommand>[0],
  commands: Pick<
    ReturnType<typeof createThreadEnvironmentAtoms>,
    "approvePlan" | "exitPlanner" | "setInteractionMode"
  >,
  target: ThreadRef,
  action:
    | { kind: "approve"; ref: PlannerRef; messageId: MessageId }
    | { kind: "exit"; ref: PlannerRef | undefined }
    | { kind: "enter"; protection: PlannerProtection },
) {
  const lock = plannerPendingAtom(target);
  if (registry.get(lock)) return;
  registry.set(lock, true);
  const { environmentId, threadId } = target;
  try {
    const options = { reportFailure: false };
    if (action.kind === "approve")
      return await runAtomCommand(
        registry,
        commands.approvePlan,
        { environmentId, input: { threadId, ...action.ref, messageId: action.messageId } },
        options,
      );
    if (action.kind === "exit")
      return await runAtomCommand(
        registry,
        commands.exitPlanner,
        { environmentId, input: { threadId, ...(action.ref ? { plannerExit: action.ref } : {}) } },
        options,
      );
    return await runAtomCommand(
      registry,
      commands.setInteractionMode,
      {
        environmentId,
        input: { threadId, interactionMode: "plan", plannerProtection: action.protection },
      },
      options,
    );
  } finally {
    registry.set(lock, false);
  }
}
