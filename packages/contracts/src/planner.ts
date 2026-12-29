import * as Schema from "effect/Schema";

import { CommandId, MessageId, PlanId, PositiveInt, RunId, ThreadId } from "./baseSchemas.ts";

export const PlannerRoute = Schema.Literals(["native", "skill"]);
export type PlannerRoute = typeof PlannerRoute.Type;

export const PlannerProtection = Schema.Literals(["read-only", "advisory"]);
export type PlannerProtection = typeof PlannerProtection.Type;

export const PlannerRef = Schema.Struct({
  planId: PlanId,
  revision: PositiveInt,
});
export type PlannerRef = typeof PlannerRef.Type;

export const PlannerReview = Schema.Struct({
  phase: Schema.Literals(["discovering", "reviewing", "clarifying", "ready"]),
  ref: Schema.optionalKey(PlannerRef),
  runId: Schema.optionalKey(RunId),
});
export type PlannerReview = typeof PlannerReview.Type;

export const PlannerApprove = Schema.Struct({
  type: Schema.Literal("planner.approve"),
  commandId: CommandId,
  threadId: ThreadId,
  messageId: MessageId,
  ...PlannerRef.fields,
});
export type PlannerApprove = typeof PlannerApprove.Type;
