import type { ProviderVoiceCall } from "@t3tools/provider-core/server/driver";
import { compareSemverVersions, parseSemver } from "@t3tools/shared/semver";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { codexRoutesSpendNativeQuota, withCodexAppServerClient } from "./CodexProvider.ts";

const voiceThread = Schema.Struct({
  thread: Schema.Struct({ id: Schema.String }),
  sandbox: Schema.Struct({ type: Schema.Literal("readOnly") }),
  modelProvider: Schema.Literal("openai"),
});
const isMessage = Schema.is(
  Schema.Struct({ message: Schema.String.check(Schema.isMaxLength(12000)) }),
);

const projectTool = {
  type: "function",
  name: "ask_project",
  description:
    "Send one spoken request to the user's current coding thread, including corrections to ongoing work. Returns its verified result or status.",
  inputSchema: {
    type: "object",
    properties: { message: { type: "string" } },
    required: ["message"],
    additionalProperties: false,
  },
};

export const openCodexVoiceCall = Effect.fn("CodexVoiceCall.open")(
  function* (
    launch: Omit<Parameters<typeof withCodexAppServerClient>[0], "cwd" | "chatGptOnly">,
    input: ProviderVoiceCall,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "mind-voice-" });
    const { client, initialize } = yield* withCodexAppServerClient({
      ...launch,
      cwd,
      chatGptOnly: true,
    });
    // Pin the minimum CLI whose realtime and environment controls we support.
    const version = initialize.userAgent.match(/\/([^\s]+)/)?.[1];
    if (!version || !parseSemver(version) || compareSemverVersions(version, "0.180.0") < 0) {
      return yield* Effect.fail("unsupported" as const);
    }
    const account = yield* client.request("account/read", { refreshToken: false });
    const { config } = yield* client.request("config/read", { includeLayers: false });
    if (
      account.account?.type !== "chatgpt" ||
      !codexRoutesSpendNativeQuota(account, config) ||
      (config.model_provider && config.model_provider !== "openai") ||
      config["experimental_realtime_ws_base_url"] ||
      config["experimental_realtime_webrtc_call_base_url"]
    ) {
      return yield* Effect.fail("login" as const);
    }

    // Realtime rejects isolatedDynamicTools. Give the relay no execution
    // environment, a fresh directory and no project tools or MCP servers.
    const result = yield* client.raw.request("thread/start", {
      ephemeral: true,
      cwd,
      environments: [],
      selectedCapabilityRoots: [],
      sandbox: "read-only",
      approvalPolicy: "never",
      config: {
        web_search: "disabled",
        features: {
          shell_tool: false,
          unified_exec: false,
          apps: false,
          plugins: false,
          multi_agent: false,
          memories: false,
        },
        mcp_servers: Object.fromEntries(
          Object.keys(config["mcp_servers"] ?? {}).map((name) => [name, { enabled: false }]),
        ),
      },
      baseInstructions:
        "You relay spoken requests to an existing coding agent. You cannot inspect or change the project yourself.",
      developerInstructions:
        "Use ask_project once per new project request. Preserve the speaker's language, filenames, constraints and corrections. Do not send greetings, partial speech, conversation history, approvals or repeated requests. Ask for clarification if ambiguous. Respond briefly using only verified results. Direct permission requests to the chat.",
      dynamicTools: [projectTool],
    });
    const parsed = yield* Schema.decodeUnknownEffect(voiceThread)(result);
    const threadId = parsed.thread.id;
    const answer = yield* Deferred.make<string>();
    const started = yield* Deferred.make<void>();
    const closed = yield* Deferred.make<"closed" | "failed">();
    const finish = (reason: "closed" | "failed") =>
      Deferred.succeed(closed, reason).pipe(Effect.asVoid);
    yield* client.handleServerNotification("thread/realtime/sdp", (p) =>
      p.threadId === threadId ? Deferred.succeed(answer, p.sdp).pipe(Effect.asVoid) : Effect.void,
    );
    yield* client.handleServerNotification("thread/realtime/started", (p) =>
      p.threadId === threadId
        ? Deferred.succeed(started, undefined).pipe(Effect.asVoid)
        : Effect.void,
    );
    yield* client.handleServerNotification("thread/realtime/closed", (p) =>
      p.threadId === threadId ? finish("closed") : Effect.void,
    );
    yield* client.handleServerNotification("thread/realtime/error", (p) =>
      p.threadId === threadId ? finish("failed") : Effect.void,
    );
    const sent = new Set<string>();
    yield* client.handleServerRequest("item/tool/call", (p) =>
      Effect.gen(function* () {
        const message = isMessage(p.arguments) ? p.arguments.message.trim() : "";
        if (
          !message ||
          p.threadId !== threadId ||
          p.tool !== projectTool.name ||
          sent.has(p.turnId) ||
          (yield* Deferred.isDone(closed))
        ) {
          return {
            success: false,
            contentItems: [{ type: "inputText" as const, text: "Request not sent." }],
          };
        }
        sent.add(p.turnId);
        const text = yield* input.send(threadId + ":" + p.turnId, message);
        return { success: true, contentItems: [{ type: "inputText" as const, text }] };
      }),
    );
    yield* Effect.addFinalizer(() =>
      finish("closed").pipe(
        Effect.andThen(
          client
            .request("thread/realtime/stop", { threadId })
            .pipe(Effect.timeout("2 seconds"), Effect.interruptible),
        ),
        Effect.ignore,
      ),
    );
    const ended = Effect.raceFirst(
      Deferred.await(closed),
      client.awaitTermination.pipe(Effect.orElseSucceed(() => "failed" as const)),
    );
    const sdp = yield* client
      .request("thread/realtime/start", {
        threadId,
        version: "v3",
        outputModality: "audio",
        transport: { type: "webrtc", sdp: input.offer },
        initialItems: input.history,
      })
      .pipe(
        Effect.andThen(Deferred.await(started)),
        Effect.andThen(Deferred.await(answer)),
        Effect.raceFirst(ended.pipe(Effect.andThen(Effect.fail("failed" as const)))),
      );
    return { sdp, closed: ended };
  },
  Effect.timeout("30 seconds"),
  Effect.mapError((error) =>
    error === "unsupported" || error === "login" ? error : ("failed" as const),
  ),
);
