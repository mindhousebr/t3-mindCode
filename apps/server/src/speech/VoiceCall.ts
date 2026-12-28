import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { canonicalJsonDigest } from "@t3tools/contracts/canonicalDigest";
import type { VoiceCallEvent, VoiceCallInput } from "@t3tools/contracts/rpc";
import { isDelegatedAppThread } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";

// Sessions are short lived, shared by all sockets on this environment.
const active = new Set<ThreadId>();

export const make = Effect.fn("VoiceCall.make")(function* (
  getInstance: (
    id: VoiceCallInput["instanceId"],
  ) => Effect.Effect<Pick<ProviderInstance, "enabled" | "voiceCall"> | undefined>,
) {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const open = Effect.fn("VoiceCall.open")(function* (input: VoiceCallInput) {
    const { threadId, instanceId } = input;
    const { thread, messages } = yield* threads.getThreadRecords(threadId, ["messages"], {
      messageRoles: ["user", "assistant"],
      recentMessageLimit: 8,
    });
    const projectId = thread.projectId;
    const instance = yield* getInstance(instanceId);
    if (
      thread.providerInstanceId !== instanceId ||
      thread.archivedAt ||
      thread.deletedAt ||
      isDelegatedAppThread(thread) ||
      !instance?.enabled ||
      !instance.voiceCall ||
      !(yield* threads.isProviderInstanceEnabledForProject({ projectId, instanceId }))
    ) {
      return yield* Effect.fail("unsupported" as const);
    }
    yield* Effect.acquireRelease(
      Effect.suspend(() => {
        if (active.has(threadId)) return Effect.fail("busy" as const);
        active.add(threadId);
        return Effect.void;
      }),
      () => Effect.sync(() => active.delete(threadId)),
    );

    const send = Effect.fn("VoiceCall.send")(
      function* (requestId: string, text: string) {
        const current = yield* threads.getThreadRecords(threadId, []);
        if (
          current.thread.providerInstanceId !== instanceId ||
          current.thread.archivedAt ||
          current.thread.deletedAt ||
          (yield* getInstance(instanceId)) !== instance ||
          !(yield* threads.isProviderInstanceEnabledForProject({ projectId, instanceId }))
        ) {
          return "The selected agent changed. End this call and reconnect.";
        }
        const sent = yield* threads.sendToThread({
          projectId,
          threadId,
          text,
          attachments: [],
          mode: "auto",
          commandId: CommandId.make("voice:" + requestId),
          messageId: MessageId.make("voice:" + requestId),
          createdBy: "user",
          creationSource: input.source,
        });
        if (sent.delivery === "queued") return "The request is queued in the chat.";
        const result = yield* threads.waitForThread({
          projectId,
          threadId,
          runId: sent.run.id,
          timeoutMs: 60000,
          questionCursor: canonicalJsonDigest([]),
        });
        if (result.pendingQuestionRequestIds?.length)
          return "The agent needs your input in the chat.";
        if (result.timedOut || !result.run)
          return "The agent is still working. Check the chat for progress.";
        const output = yield* threads.getThreadRecords(threadId, ["messages"], {
          messageRoles: ["assistant"],
          messageRunIds: [result.run.id],
          recentMessageLimit: 1,
        });
        return [result.run.status, output.messages[0]?.text.slice(0, 2400)].join("\n");
      },
      Effect.orElseSucceed(
        () => "Could not confirm the request. Check the chat before trying again.",
      ),
    );
    const call = yield* instance.voiceCall({
      offer: input.offer,
      send,
      history: messages.flatMap(({ role, text, streaming, notification, delegatedCompletion }) =>
        role === "system" || streaming || notification || delegatedCompletion || !text.trim()
          ? []
          : [{ role, text: text.slice(0, 800) }],
      ),
    });
    return Stream.concat(
      Stream.succeed<VoiceCallEvent>({ type: "answer", sdp: call.sdp }),
      Stream.fromEffect(
        call.closed.pipe(Effect.map((reason): VoiceCallEvent => ({ type: "ended", reason }))),
      ),
    );
  });
  return (input: VoiceCallInput) =>
    Stream.unwrap(open(input)).pipe(
      Stream.catch((error) =>
        Stream.succeed<VoiceCallEvent>({
          type: "ended",
          reason:
            error === "busy" || error === "login" || error === "unsupported" ? error : "failed",
        }),
      ),
    );
});
