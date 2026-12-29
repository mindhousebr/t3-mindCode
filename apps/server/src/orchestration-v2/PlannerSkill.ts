import type { ProviderTurnId, RunAttemptId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type OrchestrationV2Run, PlannerReply } from "@t3tools/contracts/orchestrationV2";
import type { PlannerReview, PlannerRoute } from "@t3tools/contracts/planner";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { McpThreadCaller } from "../mcp/McpInvocationContext.ts";

export function plannerInstructions(
  route: PlannerRoute,
  review: PlannerReview,
  structuredQuestions = true,
  replyKey?: string,
): string {
  return [
    "[mind:planner] Mind Code planning applies only to this turn. Respond in the user's language.",
    "Investigate the request, relevant history, reviewed Mind Brain context and project code first. Explain missing access. Read only. Never implement, modify files, commit, delegate work or approve. Only the person's separate approval action starts implementation. Even 'yes' or 'decide for me' cannot approve.",
    "Ask only about material unknowns, one question at a time. Start with an open question about an unclear goal, without suggesting answers. For concrete trade-offs give two or three choices with consequences, recommend one with reasons and always allow free text. Revisit affected decisions after corrections. When asked to decide, record your assumptions. Go straight to review when ready.",
    structuredQuestions
      ? "Prefer a native structured question only if it accepts free text. Mind Code cancels closed forms. If free text is unavailable or a closed form was cancelled, use the following question channel."
      : "Use the following question channel.",
    replyKey
      ? `For any mind_planner_reply call this turn include replyKey="${replyKey}" alongside input.`
      : "",
    "Call mind_planner_reply with input.kind=question and input.question containing id, header, question, options ([] or choices with label and description) and allowCustomAnswer=true. Without the tool ask in plain text. Stop and wait for the next message.",
    "Write a complete Markdown proposal covering objective, scope and exclusions, user decisions, assumptions, approach, steps, risks and tests. Replace it in full after changes. Ask when a hypothetical change is ambiguous.",
    route === "native"
      ? "Prefer the native proposed plan. If unavailable use the following channel."
      : "",
    'Submit via mind_planner_reply with input={"kind":"proposal","markdown":"..."}. A task list is insufficient.',
    review.ref
      ? `For explanation only, answer first, then confirm the plan stayed identical with input=${JSON.stringify({ kind: "unchanged", ref: review.ref })}. Never confirm a change or unresolved question.`
      : "",
    "After a successful submission end your turn without repeating it. Without the tool send the proposal or unchanged input JSON alone as the entire final message inside <mind_plan>...</mind_plan>, without prose or fences. Give any explanation before that message.",
    "[/mind:planner]",
  ]
    .filter(Boolean)
    .join("\n");
}

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(PlannerReply), {
  onExcessProperty: "error",
});
const open = "<mind_plan>";
const close = "</mind_plan>";

export function decodePlannerReply(text: string): PlannerReply | undefined {
  const body = text.trim();
  if (!body.startsWith(open) || !body.endsWith(close)) return;
  const reply = Option.getOrUndefined(decode(body.slice(open.length, -close.length)));
  return reply?.kind === "question" ? undefined : reply;
}

function makeRegistry() {
  const current = new Map<ThreadId, PlannerChannel>();
  return {
    open(
      run: OrchestrationV2Run,
      attemptId: RunAttemptId,
      turnId: ProviderTurnId,
      credential: string,
    ) {
      let reply: PlannerReply | undefined;
      const channel = {
        runId: run.id,
        attemptId,
        turnId,
        credential,
        instanceId: run.providerInstanceId,
        submit(input: PlannerReply) {
          if (current.get(run.threadId) !== channel || reply) return false;
          reply = input;
          return true;
        },
        close() {
          if (current.get(run.threadId) === channel) current.delete(run.threadId);
          return reply;
        },
      };
      current.set(run.threadId, channel);
      return channel;
    },
    current(thread?: McpThreadCaller) {
      if (!thread || thread.subagent) return;
      const channel = current.get(thread.threadId);
      return channel?.credential === thread.providerSessionId &&
        channel.instanceId === thread.providerInstanceId
        ? channel
        : undefined;
    },
  };
}

export type PlannerChannel = ReturnType<ReturnType<typeof makeRegistry>["open"]>;

export class PlannerReplies extends Context.Service<
  PlannerReplies,
  ReturnType<typeof makeRegistry>
>()("t3/orchestration-v2/PlannerSkill/PlannerReplies") {
  static readonly layer = Layer.sync(PlannerReplies, makeRegistry);
}
