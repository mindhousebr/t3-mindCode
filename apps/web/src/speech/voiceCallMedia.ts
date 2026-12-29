import type { VoiceMedia } from "@t3tools/client-runtime/voice-call";
import { READ_ALOUD_LEVEL_INTERVAL_MS, smoothReadAloudLevel } from "@t3tools/shared/read-aloud";
import { chooseRecordingMicrophone } from "./browserMicrophones";
import { requestMicrophone } from "./requestMicrophone";

const LEVEL_SAMPLES = 1024;
// The gain dictation's meter uses, so the same voice draws the same bars in both.
const LEVEL_GAIN = 4;

/** Reports how loud the microphone is. A browser that can't measure it still gets the call. */
function measureMicrophone(mic: MediaStream, signal: AbortSignal, listen: (level: number) => void) {
  try {
    const context = new AudioContext();
    signal.addEventListener("abort", () => void context.close(), { once: true });
    const analyser = context.createAnalyser();
    analyser.fftSize = LEVEL_SAMPLES;
    context.createMediaStreamSource(mic).connect(analyser);
    void context.resume().catch(() => {});
    const samples = new Float32Array(LEVEL_SAMPLES);
    let level = 0;
    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      let energy = 0;
      for (const sample of samples) energy += sample * sample;
      const target = Math.min(1, Math.sqrt(energy / samples.length) * LEVEL_GAIN);
      level = smoothReadAloudLevel(level, target);
      listen(level);
    }, READ_ALOUD_LEVEL_INTERVAL_MS);
    signal.addEventListener("abort", () => window.clearInterval(timer), { once: true });
  } catch {
    // The waveform stays flat.
  }
}

export function browserVoiceMedia(): VoiceMedia {
  const controller = new AbortController();
  const { signal } = controller;
  let pc: RTCPeerConnection | undefined;
  let mic: MediaStream | undefined;
  let audio: HTMLAudioElement | undefined;
  let failure: (() => void) | undefined;
  return {
    start(events) {
      const fail = () => events.failed();
      failure = fail;
      window.addEventListener("pagehide", fail, { signal });
      async function connect() {
        if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) {
          events.failed("unsupported");
          return;
        }
        const id = await chooseRecordingMicrophone();
        signal.throwIfAborted();
        mic = await requestMicrophone(id, signal);
        signal.throwIfAborted();
        measureMicrophone(mic, signal, events.level);
        const peer = new RTCPeerConnection();
        pc = peer;
        const player = new Audio();
        audio = player;
        for (const track of mic.getAudioTracks()) {
          track.addEventListener("ended", fail, { signal });
          peer.addTrack(track, mic);
        }
        peer.createDataChannel("oai-events");
        peer.addEventListener(
          "connectionstatechange",
          () => {
            if (["failed", "closed", "disconnected"].includes(peer.connectionState)) fail();
          },
          { signal },
        );
        peer.addEventListener(
          "track",
          ({ track }) => {
            track.addEventListener("ended", fail, { signal });
            player.srcObject = new MediaStream([track]);
            void player.play().then(events.connected, fail);
          },
          { signal },
        );
        await peer.setLocalDescription(await peer.createOffer());
        if (!signal.aborted && peer.localDescription) events.offer(peer.localDescription.sdp);
      }
      void connect().catch(() => events.failed(mic ? "failed" : "microphone"));
    },
    answer(sdp) {
      void pc?.setRemoteDescription({ type: "answer", sdp }).catch(() => failure?.());
    },
    mute(muted) {
      for (const track of mic?.getAudioTracks() ?? []) track.enabled = !muted;
    },
    close() {
      controller.abort();
      mic?.getTracks().forEach((track) => track.stop());
      pc?.close();
      if (audio) {
        audio.pause();
        audio.srcObject = null;
      }
    },
  };
}
