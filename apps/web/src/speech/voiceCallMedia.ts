import type { VoiceMedia } from "@t3tools/client-runtime/voice-call";
import { chooseRecordingMicrophone } from "./browserMicrophones";
import { requestMicrophone } from "./requestMicrophone";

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
