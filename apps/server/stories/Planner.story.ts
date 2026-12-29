import { assert, it } from "@effect/vitest";
import { PlanId, ProviderTurnId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { PlannerRef, PlannerReview } from "@t3tools/contracts/planner";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";

import { PlannerOperator } from "../src/orchestration-v2/CommandPolicy.ts";
import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const story = Story.make({
  name: "planner",
  providers: { codex: { driver: "codex" }, claude: { driver: "claudeAgent" } },
});
const protection = { plannerProtection: "advisory" } as const;

it.effect("only a person confirming one queued agent prompt starts its planning turn", () => {
  const thread = Thread.ref("planner-queued");
  const review: PlannerRef = { planId: PlanId.make("pending"), revision: 1 };
  const agent = { createdBy: "agent", creationSource: "mcp" } as const;
  return story(
    Story.when(Thread.create(thread, { interactionMode: "plan" })),
    Story.when(Thread.send(thread, "Compare options", { ...agent, ...protection })),
    Story.when(Thread.send(thread, "Consider costs", agent)),
    Story.when(Thread.resumeQueue(thread)),
    Story.runs(thread, ["queued:held", "queued:held"]),
    Story.when(Thread.startQueued(thread)),
    Story.rejected("OrchestratorCommandRejectedError"),
    Story.when(Thread.startQueued(thread, 0, "advisory")),
    Story.turnStarts(thread, /\[mind:planner\][\s\S]*Compare options$/),
    Story.when(Thread.promoteQueued(thread)),
    Story.rejected("OrchestratorCommandRejectedError"),
    Story.emit(
      Provider.turnCompleted(thread, {
        plannerReply: { kind: "proposal", markdown: "# Proposal" },
      }),
    ),
    Story.runs(thread, ["completed", "queued:held"]),
    Story.projection(thread, ({ thread, runs }) => {
      assert.equal(thread.plannerReview?.phase, "ready");
      assert.equal(thread.plannerReview?.runId, runs[0]?.id);
      assert.isTrue(runs[1]?.queueHeld);
      Object.assign(review, thread.plannerReview!.ref);
    }),
    Story.when(Thread.approvePlan(thread, review)),
    Story.rejected("OrchestratorCommandRejectedError"),
    Story.when(Thread.cancelQueued(thread)),
    Story.runs(thread, ["completed", "cancelled:held"]),
    Story.when(Thread.approvePlan(thread, review)),
    Story.turnStarts(thread, /# Proposal$/),
    Story.emit(Provider.turnCompleted(thread)),
  ).pipe(Effect.provideService(PlannerOperator, "mobile"));
});

it.effect(
  "exiting planning discards a pending agent prompt before the next ordinary message",
  () => {
    const thread = Thread.ref("planner-cancel");
    return story(
      Story.when(Thread.create(thread, { interactionMode: "plan" })),
      Story.when(Thread.send(thread, "Do not send", { createdBy: "agent", creationSource: "mcp" })),
      Story.runs(thread, ["queued:held"]),
      Story.when(Thread.setInteractionMode(thread, "default")),
      Story.runs(thread, ["cancelled:held"]),
      Story.when(Thread.send(thread, "New message")),
      Story.turnStarts(thread, "New message"),
      Story.emit(Provider.turnCompleted(thread)),
      Story.runs(thread, ["cancelled:held", "completed"]),
    );
  },
);

it.effect("never resends an interrupted planning prompt after exit", () => {
  const thread = Thread.ref("planner-interrupted");
  return story(
    Story.when(Thread.create(thread, { interactionMode: "plan" })),
    Story.when(Thread.send(thread, "Plan a migration", protection)),
    Story.turnStarts(thread),
    Story.emit(Provider.turnInterrupted(thread, { promptDropped: true })),
    Story.when(Thread.setInteractionMode(thread, "default")),
    Story.when(Thread.continue(thread)),
    Story.rejected("OrchestratorDispatchError", /no longer be resumed/),
    Story.runs(thread, ["interrupted"]),
  );
});

it.effect("planner starts exactly one implementation from the approved snapshot", () => {
  const t1 = Thread.ref("approval");
  const latest: PlannerRef = { planId: PlanId.make("pending"), revision: 1 };
  const click = Thread.approvePlan(t1, latest);
  const markdown = "# Export\n\n1. Include headers.\n2. Verify totals.";
  let before: OrchestrationV2ThreadProjection;
  return story(
    Story.when(Thread.create(t1, { interactionMode: "plan", runtimeMode: "approval-required" })),
    Story.when(Thread.send(t1, "Plan", protection)),
    Story.turnStarts(t1),
    Story.emit(Provider.turnCompleted(t1, { plannerReply: { kind: "proposal", markdown } })),
    Story.projection(t1, (projection) => {
      assert.equal(projection.thread.plannerReview?.phase, "ready");
      Object.assign(latest, projection.thread.plannerReview!.ref);
    }),
    Story.when(Thread.send(t1, "Why headers?", protection)),
    Story.turnStarts(t1),
    Story.when(Thread.approvePlan(t1, latest)),
    Story.rejected("OrchestratorCommandRejectedError"),
    Story.emit(Provider.assistantMessage(t1, "To identify each column.")),
    Story.emit(Provider.turnCompleted(t1, { plannerReply: { kind: "unchanged", ref: latest } })),
    Story.projection(t1, (projection) => {
      before = projection;
      assert.equal(before.thread.plannerReview?.phase, "ready");
      assert.notEqual(before.thread.plannerReview?.runId, before.plans[0]?.runId);
    }),
    Story.failWrites(true),
    Story.when(click),
    Story.rejected("OrchestratorDispatchError", /Failed to write/),
    Story.failWrites(false),
    Story.projection(t1, (afterFailure) => {
      assert.deepEqual(afterFailure.thread, before.thread);
      assert.deepEqual(afterFailure.plans, before.plans);
      assert.deepEqual(afterFailure.runs, before.runs);
    }),
    Story.when(click, Thread.approvePlan(t1, latest)),
    Story.rejected("OrchestratorCommandRejectedError"),
    Story.turnStarts(t1, /# Export\n\n1\. Include headers\.\n2\. Verify totals\.$/),
    Story.when(click),
    Story.projection(t1, (after) => {
      const implementationRuns = after.runs.filter((run) => run.sourcePlanRef);
      assert.equal(implementationRuns.length, 1);
      assert.deepEqual(implementationRuns[0]?.sourcePlanRef, {
        threadId: t1,
        planId: latest.planId,
      });
      const item = after.turnItems.find(
        (item) => item.type === "user_message" && item.runId === implementationRuns[0]!.id,
      );
      assert.isTrue(item?.type === "user_message" && item.text.endsWith(markdown));
      if (item?.type === "user_message") {
        assert.deepEqual(item.sourcePlanRef, implementationRuns[0]!.sourcePlanRef);
      }
      assert.equal(after.thread.interactionMode, "default");
      assert.equal(after.thread.runtimeMode, before.thread.runtimeMode);
      assert.equal(after.runs.length, before.runs.length + 1);
      assert.isUndefined(after.thread.plannerReview);
      assert.isUndefined(after.thread.plannerProtection);
      assert.isUndefined(implementationRuns[0]?.plannerProtection);
      assert.equal(after.plans.find((p) => p.id === latest.planId)?.status, "completed");
    }),
    Story.emit(Provider.turnCompleted(t1)),
  ).pipe(Effect.provideService(PlannerOperator, "web"));
});

it.effect("planner invalidates the previous revision even with a reused provider id", () => {
  const t1 = Thread.ref("planner");
  const planId = PlanId.make("native-id");
  const proposal = (markdown: string, id: string, streaming = false) => [
    Story.emit(Provider.plan(t1, { id: planId, kind: "proposed_plan", markdown })),
    Story.emit(
      Provider.turnItem(t1, {
        id,
        type: "proposed_plan",
        planId,
        markdown,
        streaming,
        status: streaming ? "running" : "completed",
      }),
    ),
  ];
  let initial: PlannerReview;
  const explanation = Story.emit({
    ...Provider.turnCompleted(t1),
    build: (turn, ctx) =>
      Provider.turnCompleted(t1, {
        plannerReply: { kind: "unchanged", ref: initial.ref! },
      }).build(turn, ctx),
  });
  return story(
    Story.when(Thread.create(t1, { interactionMode: "plan" })),
    Story.when(Thread.send(t1, "Plan export", protection)),
    Story.turnStarts(t1),
    Story.projection(t1, ({ thread }) => assert.equal(thread.plannerReview?.phase, "discovering")),
    Story.emit(Provider.userInputRequest(t1, { id: "format" })),
    Story.projection(t1, ({ thread }) => assert.equal(thread.plannerReview?.phase, "clarifying")),
    Story.emit(Provider.turnCompleted(t1)),
    Story.when(Thread.send(t1, "CSV", protection)),
    Story.turnStarts(t1),
    ...proposal("# Export", "card1"),
    Story.shell(t1, (shell) => assert.isFalse(shell.hasActionableProposedPlan)),
    Story.emit(Provider.turnCompleted(t1)),
    Story.projection(t1, ({ thread }) => {
      assert.isDefined(thread.plannerReview);
      initial = thread.plannerReview;
      assert.equal(initial.phase, "ready");
      assert.equal(initial.ref?.revision, 1);
    }),
    Story.shell(t1, (shell) => assert.isTrue(shell.hasActionableProposedPlan)),
    Story.when(Thread.send(t1, "Why CSV?", protection)),
    Story.projection(t1, ({ thread }) => {
      const whileAnswering = thread.plannerReview!;
      assert.equal(whileAnswering.phase, "reviewing");
    }),
    Story.shell(t1, (shell) => assert.isFalse(shell.hasActionableProposedPlan)),
    Story.turnStarts(t1),
    Story.emit(Provider.assistantMessage(t1, "For compatibility.")),
    explanation,
    Story.projection(t1, ({ thread, runs }) => {
      const explanationRun = runs.at(-1)!.id;
      assert.isDefined(initial.ref);
      const afterExplanation = thread.plannerReview;
      assert.deepEqual(afterExplanation, {
        phase: "ready",
        ref: initial.ref,
        runId: explanationRun,
      });
    }),
    Story.when(Thread.send(t1, "Include totals", protection)),
    Story.turnStarts(t1),
    ...proposal("# Export totals", "card1"),
    ...proposal("# Export totals", "card1"),
    Story.emit(Provider.turnCompleted(t1)),
    Story.projection(t1, ({ thread, plans, turnItems }) => {
      const afterChange = thread.plannerReview!;
      assert.lengthOf(
        turnItems.filter((item) => item.type === "proposed_plan"),
        2,
      );
      assert.equal(afterChange.ref?.revision, 2);
      assert.notEqual(afterChange.ref?.planId, initial.ref?.planId);
      assert.deepEqual(
        plans
          .filter((p) => p.kind === "proposed_plan")
          .map((p) => [p.markdown, p.status, p.revision]),
        [
          ["# Export", "superseded", 1],
          ["# Export totals", "active", 2],
        ],
      );
    }),
    Story.shell(t1, (shell) => assert.isTrue(shell.hasActionableProposedPlan)),
    Story.reconcile(),
    Story.projection(t1, ({ thread }) => assert.equal(thread.plannerReview?.ref?.revision, 2)),
    Story.when(Thread.send(t1, "Explain the new totals", protection)),
    Story.turnStarts(t1),
    explanation,
    Story.projection(t1, ({ thread }) => assert.equal(thread.plannerReview?.phase, "clarifying")),
    Story.when(Thread.send(t1, "Revisit totals", protection)),
    Story.turnStarts(t1),
    ...proposal("# Partial", "card3", true),
    Story.emit(Provider.turnInterrupted(t1)),
    Story.projection(t1, ({ thread }) => {
      const afterInterrupt = thread.plannerReview!;
      assert.equal(afterInterrupt.phase === "ready", false);
      assert.equal(afterInterrupt.ref?.revision, 2);
    }),
    Story.shell(t1, (shell) => assert.isFalse(shell.hasActionableProposedPlan)),
  );
});

it.effect(
  "planner ignores incomplete cards and child turns, and retires the proposal on exit",
  () => {
    const threadId = Thread.ref("planner-exit");
    const exitRef: PlannerRef = { planId: PlanId.make("pending"), revision: 1 };
    const childId = Thread.ref("research-agent");
    const planId = PlanId.make("native-child-plan");
    const child = Provider.turnItem(threadId, {
      type: "proposed_plan",
      id: "child",
      planId,
      status: "completed",
      streaming: false,
      markdown: "child plan",
    });
    const publish = Story.emit(
      Provider.turnCompleted(threadId, {
        plannerReply: { kind: "proposal", markdown: "# Complete" },
      }),
    );
    return story(
      Story.when(Thread.create(threadId, { interactionMode: "plan" })),
      Story.when(Thread.send(threadId, "Plan", protection)),
      Story.turnStarts(threadId),
      Story.emit(Provider.nativeChild(threadId, { child: childId, status: "running" })),
      Story.emit(
        Provider.plan(threadId, {
          id: planId,
          kind: "proposed_plan",
          markdown: "child plan",
          child: childId,
        }),
      ),
      Story.emit(
        Provider.turnItem(
          threadId,
          {
            type: "proposed_plan",
            id: "native-child-item",
            planId,
            status: "completed",
            streaming: false,
            markdown: "child plan",
          },
          childId,
        ),
      ),
      Story.emit(Provider.nativeChild(threadId, { child: childId, status: "completed" })),
      Story.shell(childId, (shell) => assert.isFalse(shell.hasActionableProposedPlan)),
      Story.projection(childId, ({ thread, plans, turnItems }) => {
        assert.isUndefined(thread.plannerReview);
        assert.equal(plans[0]?.runId, null);
        assert.equal(plans[0]?.status, "draft");
        assert.include(
          turnItems.find((item) => item.type === "proposed_plan"),
          { runId: null, planId, markdown: "child plan" },
        );
      }),
      Story.emit(
        Provider.plan(threadId, { id: planId, kind: "proposed_plan", markdown: "child plan" }),
      ),
      Story.emit({
        ...child,
        build: (turn, ctx) =>
          child.build({ ...turn, providerTurnId: ProviderTurnId.make("native-child") }, ctx),
      }),
      Story.emit(Provider.turnCompleted(threadId)),
      Story.shell(threadId, (shell) => assert.isFalse(shell.hasActionableProposedPlan)),
      Story.when(Thread.send(threadId, "Continue", protection)),
      Story.turnStarts(threadId),
      Story.emit(
        Provider.plan(threadId, { id: planId, kind: "proposed_plan", markdown: "partial" }),
      ),
      Story.emit(
        Provider.turnItem(threadId, {
          type: "proposed_plan",
          id: "partial",
          planId,
          status: "running",
          streaming: true,
          markdown: "partial",
        }),
      ),
      Story.emit(Provider.plan(threadId, { id: "tasks", kind: "todo_list", steps: [] })),
      Story.emit(Provider.turnCompleted(threadId)),
      Story.shell(threadId, (shell) => assert.isFalse(shell.hasActionableProposedPlan)),
      Story.when(
        Thread.send(threadId, "Finish", {
          ...protection,
          modelSelection: { instanceId: ProviderInstanceId.make("claude"), model: "test-model" },
        }),
      ),
      Story.call(story.providers.codex.unloadThread, { threadId }),
      Story.succeed(story.providers.codex.unloadThread),
      Story.turnStarts(threadId, undefined, { provider: story.providers.claude }),
      Story.projection(threadId, ({ runs }) =>
        assert.equal(runs.at(-1)?.plannerProtection, "advisory"),
      ),
      publish,
      Story.projection(threadId, ({ thread, turnItems }) => {
        assert.equal(thread.plannerReview?.ref?.revision, 1);
        Object.assign(exitRef, thread.plannerReview!.ref);
        assert.lengthOf(
          turnItems.filter(
            (item) => item.type === "proposed_plan" && item.markdown === "# Complete",
          ),
          1,
        );
      }),
      Story.when(Thread.setInteractionMode(threadId, "default")),
      Story.rejected("OrchestratorCommandRejectedError"),
      Story.when(Thread.setInteractionMode(threadId, "default", exitRef)),
      Story.projection(threadId, ({ thread, plans }) => {
        assert.isUndefined(thread.plannerReview);
        assert.equal(
          plans.find((plan) => plan.kind === "proposed_plan" && plan.revision === 1)?.status,
          "superseded",
        );
      }),
      Story.shell(threadId, (shell) => assert.isFalse(shell.hasActionableProposedPlan)),
      Story.when(Thread.setInteractionMode(threadId, "plan")),
      Story.when(Thread.send(threadId, "New version", protection)),
      Story.turnStarts(threadId),
      Story.when(Thread.queue(threadId, "Additional requirement", protection)),
      publish,
      Story.shell(threadId, (shell) => assert.isFalse(shell.hasActionableProposedPlan)),
      Story.turnStarts(threadId),
      publish,
      Story.projection(threadId, ({ thread }) =>
        assert.equal(thread.plannerReview?.ref?.revision, 2),
      ),
    ).pipe(Effect.provideService(PlannerOperator, "mobile"));
  },
);
