import { cameraBits, cameraTypes, feedOf, wantedFeed } from './camera';
import { uid } from './captions';
import { clipInfo } from './export';
import { audio } from './player';
import { app } from './project';
import { median, type Take, joinChunks } from './voice';

export function deviceError(e: unknown, what: string): string {
  const n = (e as Error)?.name;
  if (n === 'NotAllowedError') return `The ${what} is blocked. Allow it from the icon in the address bar, then try again.`;
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return `No ${what} was found. Connect one, or choose another device.`;
  if (n === 'NotReadableError') return `Another app is using the ${what}. Close it, then try again.`;
  return `The ${what} could not start. ${(e as Error)?.message ?? ''}`;
}

export class Recorder {
  mic: MediaStream | null = null;
  cam: MediaStream | null = null;
  micId = '';
  camId = '';
  active = false;
  private source?: MediaStreamAudioSourceNode;
  private node?: AudioWorkletNode;
  private meter?: AnalyserNode;
  private chunks: Float32Array[] = [];
  private first = 0;
  private clocks: number[] = [];
  private camRec?: MediaRecorder;
  private camParts: Blob[] = [];
  private camClock = 0;
  private camFps = 0;
  private camFailed = false;
  private camTurn = 0;
  private loaded?: Promise<void>;
  onLost: (what: string) => void = () => {};
  constructor(private video: HTMLVideoElement) {}

  async openMic() {
    this.closeMic();
    const s = app.settings;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      deviceId: this.micId ? { exact: this.micId } : undefined, channelCount: { ideal: 1 },
      echoCancellation: !!s.echo, noiseSuppression: !!s.noise, autoGainControl: !!s.agc,
    } });
    const c = audio();
    await (this.loaded ??= c.audioWorklet.addModule('./capture-worklet.js'));
    this.mic = stream;
    this.micId = stream.getAudioTracks()[0].getSettings().deviceId ?? this.micId;
    this.source = c.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(c, 'capture', { numberOfOutputs: 1 });
    this.meter = new AnalyserNode(c, { fftSize: 2048 });
    this.source.connect(this.meter);
    // The worklet outputs silence; connecting it keeps every browser running it.
    this.source.connect(this.node).connect(c.destination);
    this.node.port.onmessage = ({ data }) => {
      if (!this.active) return;
      if (!this.chunks.length) this.first = data.time;
      this.chunks.push(data.data);
    };
    stream.getAudioTracks()[0].addEventListener('ended', () => { if (this.mic === stream) { this.closeMic(); this.onLost('microphone'); } });
  }
  closeMic() {
    this.source?.disconnect(); this.node?.disconnect();
    this.mic?.getTracks().forEach((t) => t.stop());
    this.mic = null;
  }
  async openCam() {
    this.closeCam();
    const turn = this.camTurn, want = wantedFeed();
    const stream = await navigator.mediaDevices.getUserMedia({ video: {
      deviceId: this.camId ? { exact: this.camId } : undefined, width: { ideal: want.width }, height: { ideal: want.height }, frameRate: { ideal: want.fps },
    } });
    // Closed, or opened again with other settings, while this one was still starting.
    if (turn !== this.camTurn) return stream.getTracks().forEach((t) => t.stop());
    this.cam = stream;
    this.camId = stream.getVideoTracks()[0].getSettings().deviceId ?? this.camId;
    stream.getVideoTracks()[0].addEventListener('ended', () => { if (this.cam === stream) { this.closeCam(); this.onLost('camera'); } });
  }
  closeCam() { this.camTurn++; this.cam?.getTracks().forEach((t) => t.stop()); this.cam = null; }

  level(): number {
    if (!this.mic || !this.meter) return 0;
    const b = new Float32Array(this.meter.fftSize);
    this.meter.getFloatTimeDomainData(b);
    return b.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  }

  begin() {
    this.chunks = []; this.clocks = []; this.camParts = []; this.camRec = undefined; this.camClock = 0; this.camFailed = false;
    this.active = true;
    if (this.cam && this.mic && typeof MediaRecorder !== 'undefined') {
      // The camera file carries the mic too, so it can be lined up in any editor.
      const stream = new MediaStream([...this.cam.getVideoTracks(), ...this.mic.getAudioTracks()]);
      const feed = feedOf(this.cam), mimeType = cameraTypes(feed).find((t) => MediaRecorder.isTypeSupported(t));
      const r = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: cameraBits(feed, String(app.settings.camDetail)) });
      this.camFps = feed.fps;
      r.onstart = () => { this.camClock = audio().currentTime; };
      r.ondataavailable = (e) => { if (e.data.size) this.camParts.push(e.data); };
      r.onerror = () => { this.camFailed = true; };
      r.start(1000);
      this.camRec = r;
    }
  }
  /** Called often while the video runs: relates the audio clock to the video clock. */
  tick() {
    const v = this.video;
    if (this.active && !v.paused && !v.seeking && v.readyState >= 3 && v.currentTime > 0) this.clocks.push(v.currentTime - audio().currentTime);
  }
  async finish(lineId?: string): Promise<Take | null> {
    if (!this.active) return null;
    this.active = false;
    const rec = this.camRec;
    if (rec?.state === 'inactive') this.camFailed = true;
    if (rec && rec.state !== 'inactive') await new Promise<void>((ok) => { rec.onstop = () => ok(); rec.stop(); });
    if (!this.chunks.length || this.clocks.length < 3) return null;
    const c = audio();
    const offset = median(this.clocks);
    const edge = Math.max(1, Math.floor(this.clocks.length / 5));
    const drift = Math.abs(median(this.clocks.slice(0, edge)) - median(this.clocks.slice(-edge)));
    const latency = (this.mic?.getAudioTracks()[0]?.getSettings() as { latency?: number } | undefined)?.latency ?? 0;
    const take: Take = {
      id: uid(), n: Math.max(0, ...app.takes.map((t) => t.n)) + 1, lineId,
      start: this.first + offset - latency, rate: c.sampleRate, pcm: joinChunks(this.chunks),
    };
    this.chunks = [];
    if (drift > 0.08) take.warning = 'The video stuttered during this take, so it may be out of sync.';
    if (rec && this.camFailed) take.warning = [take.warning, 'The camera stopped before the end. Your voice was recorded in full.'].filter(Boolean).join(' ');
    if (this.camParts.length && rec) {
      take.cam = new Blob(this.camParts, { type: rec.mimeType });
      take.camStart = this.camClock + offset;
      const saved = await clipInfo([take.cam]).catch(() => null);
      if (saved && saved.rate < this.camFps * 0.7) take.warning = [take.warning, `The camera saved about ${Math.round(saved.rate)} frames a second instead of ${this.camFps}. More light, or a lower camera quality, can help.`].filter(Boolean).join(' ');
    }
    return take;
  }
}
