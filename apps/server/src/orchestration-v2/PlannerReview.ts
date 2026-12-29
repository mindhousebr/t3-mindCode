import {
  PlanId,
  EventId,
  type NodeId,
  type ProjectId,
  TurnItemId,
  type RunId,
  type ProviderTurnId,
} from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2DomainEvent,
  type OrchestrationV2PlanArtifact,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  PlannerReply,
} from "@t3tools/contracts/orchestrationV2";
import type { PlannerRef, PlannerReview } from "@t3tools/contracts/planner";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Schema from "effect/Schema";

const isPlannerReply = Schema.is(PlannerReply);

type PlannerTransition =
  | { readonly kind: "sent" | "question" | "interrupted"; readonly runId: RunId }
  | { readonly kind: "proposal" | "unchanged"; readonly runId: RunId; readonly ref: PlannerRef };

export function nextPlannerReview(state: PlannerReview, event: PlannerTransition): PlannerReview {
  const { runId } = event;
  if (event.kind === "sent") {
    return { ...state, runId, phase: state.ref ? "reviewing" : "discovering" };
  }
  if (state.runId !== runId || state.phase === "ready") return state;
  if (event.kind === "proposal") return { phase: "ready", runId, ref: event.ref };
  if (
    event.kind === "unchanged" &&
    state.ref?.planId === event.ref.planId &&
    state.ref.revision === event.ref.revision
  ) {
    return { phase: "ready", runId, ref: state.ref };
  }
  return { ...state, phase: "clarifying" };
}

type Proposal = Extract<OrchestrationV2PlanArtifact, { kind: "proposed_plan" }>;
type Card = Extract<OrchestrationV2TurnItem, { type: "proposed_plan" }>;

export interface PlannerResult {
  readonly runId: RunId;
  readonly providerTurnId: ProviderTurnId;
  readonly reply: PlannerReply;
  readonly native?: Proposal;
}

// Native plan ids may repeat across runs, and even a streaming snapshot can say "active".
// Only the matching, finished root card proves that its body is complete.
export function makePlannerTurn(run: OrchestrationV2Run) {
  let proposal: Proposal | undefined;
  let card: Card | undefined;
  const scopedPlan = (id: PlanId) => PlanId.make(`plan:planner:${run.id}:${id}`);
  return {
    observe(
      event: ProviderAdapter.ProviderAdapterEvent,
      rootEnded: boolean,
    ): ProviderAdapter.ProviderAdapterEvent | undefined {
      if (event.type === "plan.updated" && event.plan.kind === "proposed_plan") {
        const plan = event.plan;
        const { revision: _providerRevision, ...fields } = plan;
        // Children have no review metadata, so their shell treats an active plan as actionable.
        if (plan.threadId !== run.threadId) {
          return {
            ...event,
            plan: { ...fields, status: plan.status === "active" ? "draft" : plan.status },
          };
        }
        if (rootEnded || plan.runId !== run.id) return;
        const draft = { ...fields, id: scopedPlan(plan.id), status: "draft" as const };
        proposal = plan.status === "active" ? draft : undefined;
        return { ...event, plan: draft };
      }
      if (
        event.type === "turn_item.updated" &&
        event.turnItem.type === "proposed_plan" &&
        event.turnItem.threadId === run.threadId
      ) {
        const item = event.turnItem;
        if (
          rootEnded ||
          item.runId !== run.id ||
          item.providerThreadId !== run.providerThreadId ||
          item.parentItemId !== null
        )
          return;
        card = {
          ...item,
          id: TurnItemId.make(`item:planner:${run.id}:${item.id}`),
          planId: scopedPlan(item.planId),
        };
        return { ...event, turnItem: card };
      }
      return event;
    },
    finish(providerTurnId: ProviderTurnId, reply?: PlannerReply): PlannerResult | undefined {
      const owner = { runId: run.id, providerTurnId };
      if (
        proposal &&
        card &&
        card.providerTurnId === providerTurnId &&
        card.planId === proposal.id &&
        card.nodeId === proposal.nodeId &&
        card.status === "completed" &&
        !card.streaming &&
        card.markdown.trim() &&
        card.markdown === proposal.markdown
      ) {
        return { ...owner, native: proposal, reply: { kind: "proposal", markdown: card.markdown } };
      }
      return !proposal && !card && isPlannerReply(reply) ? { ...owner, reply } : undefined;
    },
  };
}

export function proposalEvents(input: {
  readonly projectId: ProjectId;
  readonly event: OrchestrationV2DomainEvent;
  readonly run: OrchestrationV2Run;
  readonly nodeId: NodeId;
  readonly result: PlannerResult;
  readonly markdown: string;
  readonly previous: OrchestrationV2PlanArtifact | undefined;
  readonly revision: number;
}) {
  const { event, run, result, markdown, previous, revision } = input;
  const { threadId, occurredAt } = event;
  const runId = run.id;
  const common = { threadId, runId, occurredAt, providerInstanceId: run.providerInstanceId };
  const id = (suffix: string) => EventId.make(`${event.id}:planner:${suffix}`);
  const events: OrchestrationV2DomainEvent[] = [];
  const planId = result.native?.id ?? PlanId.make(`plan:planner:${run.id}`);
  if (previous?.kind === "proposed_plan" && previous.status === "active") {
    events.push({
      ...common,
      id: id("previous"),
      type: "plan.updated",
      nodeId: previous.nodeId,
      runId: previous.runId ?? runId,
      payload: { ...previous, status: "superseded" },
    });
  }
  const nodeId = result.native?.nodeId ?? input.nodeId;
  events.push({
    ...common,
    id: id("plan"),
    type: "plan.updated",
    nodeId,
    payload: {
      id: planId,
      threadId,
      runId,
      nodeId,
      kind: "proposed_plan",
      projectId: input.projectId,
      status: "active",
      revision,
      markdown,
    },
  });
  if (!result.native) {
    events.push({
      ...common,
      id: id("item"),
      type: "turn-item.updated",
      nodeId,
      payload: {
        id: TurnItemId.make(`item:planner:${run.id}`),
        threadId,
        runId,
        nodeId,
        providerThreadId: run.providerThreadId,
        providerTurnId: result.providerTurnId,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        title: null,
        startedAt: occurredAt,
        completedAt: occurredAt,
        updatedAt: occurredAt,
        status: "completed",
        type: "proposed_plan",
        planId,
        markdown,
        streaming: false,
      },
    });
  }
  return { events, ref: { planId, revision } };
}
