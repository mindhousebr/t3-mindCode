import type { VoiceMedia } from "./voiceCall.ts";

// The native clients already ship a WebView with WebRTC. Keep media inside the
// local page. Only the offer, answer and call controls cross the native bridge.
export const voicePage = {
  baseURL: "https://voice.mindcode.invalid/",
  html: `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; media-src blob:"><audio playsinline></audio>
<script>
const post = data => window.ReactNativeWebView.postMessage(data);
const player = document.querySelector('audio');
let mic, peer, meter, audio, closed=false;
function closeCall(){
 closed=true;
 clearInterval(meter);
 if(audio)audio.close().catch(()=>{});
 if(mic) mic.getTracks().forEach(t=>t.stop());
 if(peer) peer.close();
 player.srcObject=null;
}
function fail(reason){
 if(!closed)post(reason);
 closeCall();
}
function measure(){
 try{
   audio=new AudioContext();
   const analyser=audio.createAnalyser();
   analyser.fftSize=2048;
   const samples=new Float32Array(analyser.fftSize);
   audio.createMediaStreamSource(mic).connect(analyser);
   audio.resume().catch(()=>{});
   let level=0;
   meter=setInterval(()=>{
     analyser.getFloatTimeDomainData(samples);
     let energy=0;
     for(const s of samples)energy+=s*s;
     const target=Math.min(1,Math.sqrt(energy/samples.length)*4);
     level=target+(level-target)*Math.exp(-100/(target>level?75:200));
     post('level:'+level.toFixed(3));
   },100);
 }catch{}
}
async function connect(){
 try{
   mic=await navigator.mediaDevices.getUserMedia({audio:true});
   if(closed)return closeCall();
   peer=new RTCPeerConnection();
   mic.getAudioTracks().forEach(t=>{t.onended=()=>fail('failed');peer.addTrack(t,mic)});
   peer.createDataChannel('oai-events');
   peer.ontrack=e=>{
     player.srcObject=new MediaStream([e.track]);
     player.play().then(()=>{post('live');if(!meter)measure()},()=>fail('failed'));
   };
   peer.onconnectionstatechange=()=>{
     if(['failed','closed','disconnected'].includes(peer.connectionState))fail('failed');
   };
   await peer.setLocalDescription(await peer.createOffer());
   if(!closed)post('offer:'+peer.localDescription.sdp);
 }catch{fail(mic?'failed':'microphone')}
}
window.voiceAnswer=sdp=>peer.setRemoteDescription({type:'answer',sdp}).catch(()=>fail('failed'));
window.voiceMute=value=>mic.getAudioTracks().forEach(t=>t.enabled=!value);
window.onpagehide=()=>fail('failed');
document.onvisibilitychange=()=>{if(document.hidden && mic)fail('failed')};
post('ready');
</script>`,
};

export class MobileVoiceMedia implements VoiceMedia {
  private events?: Parameters<VoiceMedia["start"]>[0];
  private run: ((source: string) => void) | undefined;
  private closed = false;
  private readonly request: () => Promise<boolean>;
  constructor(request: () => Promise<boolean>) {
    this.request = request;
  }
  start(events: Parameters<VoiceMedia["start"]>[0]) {
    this.events = events;
  }
  attach = (run: (source: string) => void) => {
    this.run = run;
  };
  message = (data: string) => {
    if (this.closed || !this.events) return;
    if (data === "ready") {
      void this.request().then(
        (granted) => {
          if (this.closed) return;
          if (granted) this.run?.("connect();true;");
          else this.events?.failed("microphone");
        },
        () => this.events?.failed("microphone"),
      );
    } else if (data.startsWith("level:")) {
      const level = Number(data.slice(6));
      if (level >= 0 && level <= 1) this.events.level(level);
    } else if (data.startsWith("offer:v=0")) this.events.offer(data.slice(6));
    else if (data === "live") this.events.connected();
    else this.events.failed(data === "microphone" ? "microphone" : "failed");
  };
  fail = () => this.events?.failed();
  answer(sdp: string) {
    this.run?.("window.voiceAnswer(" + JSON.stringify(sdp) + ");true;");
  }
  mute(muted: boolean) {
    this.run?.("window.voiceMute(" + String(muted) + ");true;");
  }
  close() {
    this.closed = true;
    this.run?.("closeCall();true;");
    this.run = undefined;
  }
}
