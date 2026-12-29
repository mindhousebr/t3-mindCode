import * as Effect from "effect/Effect";

import * as McpToolAccess from "../../McpToolAccess.ts";
import { MessageToolkit } from "./tools.ts";
import { OrchestratorMcpService } from "../../OrchestratorMcpService.ts";
import { McpInvocationContext } from "../../McpInvocationContext.ts";

const handlers = {
  mind_planner_reply: McpToolAccess.actsAsCaller(({ replyKey, input }) =>
    Effect.gen(function* () {
      const service = yield* OrchestratorMcpService;
      return yield* service.plannerReply(yield* McpInvocationContext, input, replyKey);
    }),
  ),
  send_to_user: McpToolAccess.actsAsCaller((input) =>
    Effect.succeed({
      sentMessage: input.message,
      message: "Shown to the user. Don't repeat it.",
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof MessageToolkit.tools>;

export const layer = McpToolAccess.toLayer(MessageToolkit, handlers);
