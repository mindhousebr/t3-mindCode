import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { PlannerProtection } from "@t3tools/contracts/planner";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  DEFAULT_RUNTIME_MODE,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import * as DateTime from "effect/DateTime";

import { isTransportConnectionErrorMessage } from "../errors/transport.ts";
import type { ServerProvider } from "@t3tools/contracts/server";
import { isPlannerFailure, mustPausePlanner, plannerProtectionFor } from "../planner.ts";
import { presentThreadShell, type EnvironmentThreadShell } from "./models.ts";
import type { EnvironmentShellStatus } from "./shell.ts";
import type { ThreadFamilyRead } from "./threadFamilies.ts";

const THREAD_OUTBOX_MAX_RETRY_DELAY_MS = 16_000;

export function threadOutboxRetryDelayMs(attempt: number): number {
  return Math.min(1_000 * 2 ** Math.max(0, attempt - 1), THREAD_OUTBOX_MAX_RETRY_DELAY_MS);
}

export type ThreadOutboxDeliveryAction = "wait" | "remove" | "send" | "pause";

export function queuedPlannerSettings(
  message: {
    readonly interactionMode?: ProviderInteractionMode;
    readonly plannerProtection?: PlannerProtection | undefined;
    readonly modelSelection?: ModelSelection;
    readonly createdAt: string;
  },
  providers: readonly ServerProvider[] | undefined,
  current?: Pick<EnvironmentThreadShell, "runtime" | "interactionMode" | "modelSelection">,
) {
  const instanceId = (message.modelSelection ?? current?.modelSelection)?.instanceId;
  const runtime = current?.runtime;
  const error = runtime && runtime.providerInstanceId === instanceId ? runtime.lastErrorCode : null;
  const effectiveProtection = plannerProtectionFor(
    providers?.find((p) => p.instanceId === instanceId),
    error,
  );
  return {
    interactionMode: message.interactionMode ?? DEFAULT_PROVIDER_INTERACTION_MODE,
    ...(message.plannerProtection ? { plannerProtection: message.plannerProtection } : {}),
    ...(current ? { currentInteractionMode: current.interactionMode } : {}),
    ...(effectiveProtection ? { effectiveProtection } : {}),
    ...(runtime && runtime.updatedAt > message.createdAt && error ? { lastErrorCode: error } : {}),
  };
}

export function resolveThreadOutboxDeliveryAction(input: {
  readonly isCreation: boolean;
  readonly threadExists: boolean;
  readonly shellStatus: EnvironmentShellStatus;
  readonly environmentConnected: boolean;
  readonly interactionMode?: ProviderInteractionMode;
  readonly plannerProtection?: PlannerProtection;
  readonly currentInteractionMode?: ProviderInteractionMode;
  readonly effectiveProtection?: PlannerProtection;
  readonly lastErrorCode?: string | null;
  /**
   * Set when the shell can leave idle subagent children out: absence alone is not deletion there,
   * only a settled family read without the row is.
   */
  readonly familyRead?: ThreadFamilyRead;
}): ThreadOutboxDeliveryAction {
  if (input.isCreation && input.threadExists) return "remove";
  const planning = input.interactionMode === "plan";
  if (!input.isCreation && !input.threadExists) {
    return input.shellStatus === "live" &&
      (input.familyRead === undefined || input.familyRead === "settled")
      ? "remove"
      : "wait";
  }
  if (!input.environmentConnected) return "wait";
  // A cached shell may hide a delivered creation or an exit on another device.
  if (
    (input.isCreation || planning || input.currentInteractionMode === "plan") &&
    input.shellStatus !== "live"
  )
    return "wait";
  if (!input.isCreation && planning !== (input.currentInteractionMode === "plan")) return "pause";
  if (
    planning &&
    (!input.plannerProtection ||
      !input.effectiveProtection ||
      mustPausePlanner(input.plannerProtection, input.effectiveProtection) ||
      isPlannerFailure(input.lastErrorCode))
  )
    return "pause";
  return "send";
}

function errorMessage(error: unknown): string | null {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === "object" && error !== null && "message" in error) {
    return typeof error.message === "string" ? error.message : null;
  }
  return typeof error === "string" ? error : null;
}

/** Dispatch/auth rejections invalidate payloads; other typed failures may be disconnected transports and must retry. */
export function shouldRetryThreadOutboxDelivery(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "_tag" in error) {
    switch (error._tag) {
      case "OrchestrationDispatchCommandError":
      case "OrchestrationV2DispatchCommandError":
      case "OrchestrationV2ThreadLaunchError":
      case "PlannerChangedError":
      case "EnvironmentAuthorizationError":
        return false;
      case "ConnectionTransientError":
      case "RpcClientError":
      case "EnvironmentRpcUnavailableError":
      case "EnvironmentNotRegisteredError":
        return true;
      // A shared upload's failure decides by what made the upload fail.
      case "AttachmentUploadError":
        return "cause" in error && shouldRetryThreadOutboxDelivery(error.cause);
      default:
        break;
    }
  }
  return isTransportConnectionErrorMessage(errorMessage(error));
}

/** A queued thread creation, as much of it as the list needs to show it before the server has it. */
export interface PendingThreadCreationInput {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly createdAt: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode?: RuntimeMode;
  readonly interactionMode?: ProviderInteractionMode;
  readonly creation: {
    readonly projectId: ProjectId;
    readonly branch: string | null;
    readonly workspaceMode: "local" | "worktree";
    readonly worktreePath: string | null;
  };
}

/** The thread shell a queued creation lists as until the server reports its own. */
export function pendingThreadCreationShell(
  input: PendingThreadCreationInput,
  title: string,
): EnvironmentThreadShell {
  const { creation } = input;
  const timestamp = DateTime.makeUnsafe(input.createdAt);
  return presentThreadShell(input.environmentId, {
    id: input.threadId,
    projectId: creation.projectId,
    title,
    providerInstanceId: input.modelSelection.instanceId,
    modelSelection: input.modelSelection,
    runtimeMode: input.runtimeMode ?? DEFAULT_RUNTIME_MODE,
    interactionMode: input.interactionMode ?? DEFAULT_PROVIDER_INTERACTION_MODE,
    branch: creation.branch,
    pullRequests: [],
    worktreePath: creation.workspaceMode === "worktree" ? null : creation.worktreePath,
    linkedPullRequest: null,
    branchPullRequest: null,
    lineage: { rootThreadId: input.threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "mobile",
    activeProviderThreadId: null,
    latestRunId: null,
    activeRunId: null,
    status: "preparing",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: timestamp,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    deletedAt: null,
  });
}
