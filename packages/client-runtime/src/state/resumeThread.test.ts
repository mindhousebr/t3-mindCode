import { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import { resumeThread } from "./resumeThread.ts";
import { plannerProtectionFor } from "../planner.ts";
import {
  resolveThreadOutboxDeliveryAction,
  shouldRetryThreadOutboxDelivery,
} from "./threadOutbox.ts";

const runId = RunId.make("run-limited");
const failure = AsyncResult.failure(Cause.fail(new Error("not connected")));

function setup(options: { readonly startTurnFails?: boolean } = {}) {
  const calls: Array<{ readonly command: string; readonly input: unknown }> = [];
  const record =
    (command: string, fails = false) =>
    async (request: { readonly input: unknown }) => {
      calls.push({ command, input: request.input });
      return fails ? failure : AsyncResult.success(undefined);
    };
  const base = {
    thread: {
      environmentId: EnvironmentId.make("env"),
      id: ThreadId.make("thread"),
      runtimeMode: "full-access",
      interactionMode: "default",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    modelSelection: null,
    messageId: MessageId.make("message"),
    createdAt: "2026-10-30T00:00:00.000Z",
    setRuntimeMode: record("setRuntimeMode"),
    setInteractionMode: record("setInteractionMode"),
    startTurn: record("startTurn", options.startTurnFails),
    resumeQueue: record("resumeQueue"),
  } as const;
  return { calls, base };
}

describe("resumeThread", () => {
  it("continues the limited run before resuming its held queue", async () => {
    const { calls, base } = setup();
    const result = await resumeThread({ ...base, resumableRunId: runId, queueHeld: true });

    expect(result._tag).toBe("Success");
    expect(calls.map((call) => call.command)).toEqual(["startTurn", "resumeQueue"]);
    expect(calls[0]?.input).toMatchObject({
      manualContinuationOfRunId: runId,
      dispatchMode: "start",
    });
  });

  it("does not resume the queue when the continuation fails", async () => {
    const { calls, base } = setup({ startTurnFails: true });
    const result = await resumeThread({ ...base, resumableRunId: runId, queueHeld: true });

    expect(result).toBe(failure);
    expect(calls.map((call) => call.command)).toEqual(["startTurn"]);
  });

  it("planner resumes without losing plan mode", async () => {
    const { calls, base } = setup();
    await resumeThread({
      ...base,
      runtimeMode: "approval-required",
      interactionMode: "plan",
      plannerProtection: "advisory",
      resumableRunId: runId,
      queueHeld: false,
    });

    expect(calls.map((call) => call.command)).toEqual([
      "setRuntimeMode",
      "setInteractionMode",
      "startTurn",
    ]);
    expect(calls[1]?.input).toMatchObject({
      interactionMode: "plan",
      plannerProtection: "advisory",
    });
    expect(calls[2]?.input).toMatchObject({
      interactionMode: "plan",
      plannerProtection: "advisory",
      manualContinuationOfRunId: runId,
    });

    const delivery = {
      isCreation: false,
      threadExists: true,
      environmentConnected: true,
      shellStatus: "live",
      interactionMode: "plan",
      currentInteractionMode: "plan",
      plannerProtection: "read-only",
      effectiveProtection: "advisory",
    } as const;
    expect(resolveThreadOutboxDeliveryAction(delivery)).toBe("pause");
    expect(
      resolveThreadOutboxDeliveryAction({ ...delivery, isCreation: true, threadExists: false }),
    ).toBe("pause");
    const acknowledged = { ...delivery, plannerProtection: "advisory" } as const;
    expect(resolveThreadOutboxDeliveryAction(acknowledged)).toBe("send");
    expect(
      resolveThreadOutboxDeliveryAction({ ...acknowledged, currentInteractionMode: "default" }),
    ).toBe("pause");
    expect(resolveThreadOutboxDeliveryAction({ ...acknowledged, shellStatus: "empty" })).toBe(
      "wait",
    );
    expect(
      resolveThreadOutboxDeliveryAction({ ...acknowledged, lastErrorCode: "planner-unavailable" }),
    ).toBe("pause");
    expect(
      shouldRetryThreadOutboxDelivery({
        _tag: "OrchestrationV2DispatchCommandError",
        message: "socket closed",
      }),
    ).toBe(false);
    const provider = {
      planner: { route: "native", structuredQuestions: true, protection: "read-only" },
    } as const;
    expect(plannerProtectionFor(provider)).toBe("read-only");
    expect(plannerProtectionFor(provider, "planner-warning-required")).toBe("advisory");
    expect(plannerProtectionFor(provider, "planner-mode-changed")).toBe("advisory");
    expect(plannerProtectionFor(provider, "planner-unavailable")).toBeUndefined();
    expect(plannerProtectionFor(undefined)).toBeUndefined();
    const stale = setup();
    const result = await resumeThread({
      ...stale.base,
      thread: { ...base.thread, interactionMode: "plan" },
      resumableRunId: runId,
      queueHeld: true,
    });
    expect(result._tag).toBe("Failure");
    expect(stale.calls).toEqual([]);
    const queueOnly = await resumeThread({
      ...stale.base,
      interactionMode: "plan",
      plannerProtection: "advisory",
      resumableRunId: null,
      queueHeld: true,
    });
    expect(queueOnly._tag).toBe("Failure");
    expect(stale.calls).toEqual([]);
  });

  it("resumes a held queue directly when no run needs continuing", async () => {
    const { calls, base } = setup();
    await resumeThread({ ...base, resumableRunId: null, queueHeld: true });

    expect(calls.map((call) => call.command)).toEqual(["resumeQueue"]);
  });
});
