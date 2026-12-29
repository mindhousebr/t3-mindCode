import { assert, it } from "@effect/vitest";
import { PlanId, ProviderTurnId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { PlannerReview } from "@t3tools/contracts/planner";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const story = Story.make({
  name: "planner",
  providers: { codex: { driver: "codex" }, claude: { driver: "claudeAgent" } },
});
const protection = { plannerProtection: "advisory" } as const;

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
        assert.lengthOf(
          turnItems.filter(
            (item) => item.type === "proposed_plan" && item.markdown === "# Complete",
          ),
          1,
        );
      }),
      Story.when(Thread.setInteractionMode(threadId, "default")),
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
    );
  },
);
