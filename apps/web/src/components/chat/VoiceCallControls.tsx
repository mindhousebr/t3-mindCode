import { useAtomValue } from "@effect/atom-react";
import { createVoiceCall, type CallTarget } from "@t3tools/client-runtime/voice-call";
import { useGT } from "gt-react";
import { AudioLinesIcon, MicIcon, MicOffIcon, PhoneOffIcon } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { browserVoiceMedia } from "../../speech/voiceCallMedia";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../ui/dialog";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { VoiceWaveform } from "./VoiceInputPill";

export function useComposerCall() {
  const [call] = useState(() => createVoiceCall(connectionAtomRuntime, appAtomRegistry));
  const state = useSyncExternalStore(call.subscribe, call.getSnapshot);
  return { call, state };
}

function CallDuration() {
  const [seconds, setSeconds] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize elapsed time with the device clock.
  useEffect(() => {
    const start = Date.now();
    const timer = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="text-xs tabular-nums">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}

function CallWaveform({ call }: { call: ReturnType<typeof useComposerCall>["call"] }) {
  const [level, setLevel] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribe to the microphone's level.
  useEffect(() => call.subscribeLevel(setLevel), [call]);
  return (
    <div className="flex w-14">
      <VoiceWaveform level={level} />
    </div>
  );
}

export function VoiceCallControls({
  session,
  target,
  disabled,
}: {
  session: ReturnType<typeof useComposerCall>;
  target: CallTarget;
  disabled: boolean;
}) {
  const { call, state } = session;
  const gt = useGT();
  const allowed = useAtomValue(call.permissionAtom(target.environmentId));
  const [confirm, setConfirm] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Close the microphone on unmount or permission loss.
  useEffect(() => (allowed ? call.end : undefined), [call, allowed]);
  if (!allowed) return null;
  if (state.phase === "idle") {
    const title = gt`Call Codex`;
    const error =
      state.error === "login"
        ? gt`Sign in to Codex with ChatGPT to call.`
        : state.error === "unsupported"
          ? gt`Use an existing Codex chat, a recent Codex CLI and a browser with WebRTC.`
          : state.error === "busy"
            ? gt`This chat already has a call.`
            : state.error === "microphone"
              ? gt`Allow microphone access and try again.`
              : state.error
                ? gt`Call failed. Check your connection and Codex voice access, then try again.`
                : null;
    return (
      <>
        {error ? (
          <span
            role="alert"
            className="absolute bottom-full right-0 mb-2 max-w-xs rounded-lg border bg-popover p-2 text-xs text-popover-foreground"
          >
            {error}
          </span>
        ) : null}
        <SharedTooltipTrigger
          label={title}
          render={
            <Button
              type="button"
              size="icon-sm-pill"
              aria-label={title}
              disabled={disabled}
              onClick={() => setConfirm(true)}
            />
          }
        >
          <AudioLinesIcon />
        </SharedTooltipTrigger>
        <Dialog open={confirm} onOpenChange={setConfirm}>
          <DialogPopup className="max-w-md">
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              <DialogDescription>{gt`ChatGPT receives live audio and recent messages. Spoken requests can change files using this chat's permissions and count toward your plan. Hanging up leaves submitted tasks running.`}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setConfirm(false)}
              >{gt`Cancel`}</Button>
              <Button
                type="button"
                disabled={disabled}
                onClick={() => {
                  setConfirm(false);
                  call.start(target, browserVoiceMedia());
                }}
              >{gt`Start call`}</Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      </>
    );
  }
  const mute = state.phase === "live" && state.muted ? gt`Unmute microphone` : gt`Mute microphone`;
  const end = gt`End call`;
  return (
    <div className="flex shrink-0 items-center gap-1 rounded-full border bg-background px-1">
      {state.phase === "connecting" ? (
        <span role="status" className="px-1 text-xs">{gt`Calling…`}</span>
      ) : (
        <>
          <CallDuration />
          <CallWaveform call={call} />
          <SharedTooltipTrigger
            label={mute}
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={mute}
                aria-pressed={state.muted}
                onClick={call.toggleMute}
              />
            }
          >
            {state.muted ? <MicOffIcon /> : <MicIcon />}
          </SharedTooltipTrigger>
        </>
      )}
      <SharedTooltipTrigger
        label={end}
        render={
          <Button
            type="button"
            size="icon-sm"
            variant="destructive"
            aria-label={end}
            onClick={call.end}
          />
        }
      >
        <PhoneOffIcon />
      </SharedTooltipTrigger>
    </div>
  );
}
