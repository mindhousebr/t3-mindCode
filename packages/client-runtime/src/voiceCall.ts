import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS, type VoiceCallInput, type VoiceCallEvent } from "@t3tools/contracts/rpc";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { EnvironmentRegistry } from "./connection/registry.ts";
import { guardedCommandStream } from "./state/runtime.ts";
import * as Effect from "effect/Effect";
import { createCommandPermissions } from "./state/commandPermissions.ts";
import { runStreamInEnvironment } from "./state/environmentStreams.ts";

export type CallTarget = Omit<VoiceCallInput, "offer"> & { environmentId: EnvironmentId };
type CallFailure =
  | Exclude<Extract<VoiceCallEvent, { type: "ended" }>["reason"], "closed">
  | "microphone";
export interface VoiceMedia {
  start(events: {
    offer: (sdp: string) => void;
    connected: () => void;
    failed: (reason?: CallFailure) => void;
    /** How loud the microphone is, from 0 to 1. */
    level: (level: number) => void;
  }): void;
  answer(sdp: string): void;
  mute(muted: boolean): void;
  close(): void;
}

type CallState =
  | { phase: "idle"; error?: CallFailure }
  | { phase: "connecting"; media: VoiceMedia }
  | { phase: "live"; media: VoiceMedia; muted: boolean };

export function createVoiceCall<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  registry: AtomRegistry.AtomRegistry,
) {
  const permissions = createCommandPermissions(runtime, WS_METHODS.voiceCall);
  const listeners = new Set<() => void>();
  const levelListeners = new Set<(level: number) => void>();
  let state: CallState = { phase: "idle" };
  let release: (() => void) | undefined;
  const update = (next: CallState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const end = () => {
    release?.();
  };
  function start({ environmentId, ...target }: CallTarget, media: VoiceMedia) {
    if (release) return;
    let unsubscribe: (() => void) | undefined;
    const cancelTimeout = Effect.runCallback(
      Effect.delay(
        Effect.sync(() => finish("failed")),
        "40 seconds",
      ),
    );
    function finish(error?: CallFailure) {
      if (release !== finish) return;
      release = undefined;
      cancelTimeout();
      media.close();
      unsubscribe?.();
      update(error ? { phase: "idle", error } : { phase: "idle" });
    }
    release = finish;
    update({ phase: "connecting", media });
    media.start({
      failed: (reason) => finish(reason ?? "failed"),
      level(level) {
        for (const listener of levelListeners) listener(level);
      },
      connected() {
        if (release !== finish || state.phase !== "connecting") return;
        cancelTimeout();
        update({ phase: "live", media, muted: false });
      },
      offer(offer) {
        if (release !== finish || unsubscribe) return;
        const stream = runStreamInEnvironment(
          environmentId,
          guardedCommandStream(runtime, registry, WS_METHODS.voiceCall, { ...target, offer }),
        ).pipe(Stream.concat(Stream.succeed<VoiceCallEvent>({ type: "ended", reason: "closed" })));
        const atom = runtime.atom(stream).pipe(Atom.setIdleTTL(0), Atom.withLabel("voice-call"));
        unsubscribe = registry.subscribe(
          atom,
          (result) => {
            if (release !== finish) return;
            if (AsyncResult.isFailure(result)) finish("failed");
            if (!AsyncResult.isSuccess(result)) return;
            const event = result.value;
            if (event.type === "answer") media.answer(event.sdp);
            else finish(event.reason === "closed" ? undefined : event.reason);
          },
          { immediate: true },
        );
        if (release !== finish) unsubscribe();
      },
    });
  }
  return {
    permissionAtom: permissions.permissionAtom,
    start,
    end,
    toggleMute() {
      if (state.phase !== "live") return;
      state.media.mute(!state.muted);
      update({ ...state, muted: !state.muted });
    },
    getSnapshot: (): CallState => state,
    /** Kept out of the snapshot: it arrives many times a second and only the waveform needs it. */
    subscribeLevel(listener: (level: number) => void) {
      levelListeners.add(listener);
      return () => {
        levelListeners.delete(listener);
      };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
