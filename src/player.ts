import { app, currentSegments, num, syncSeconds, takeMap } from './project';
import { mixVoice, type Segment, type Take } from './voice';

let ctx: AudioContext | undefined;
/** Created on first use, which must follow a click or key press. */
export function audio(): AudioContext {
  ctx ??= new AudioContext({ latencyHint: 'interactive' });
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** Plays the chosen takes against the video, scheduled a little ahead on the audio clock. */
export class VoicePlayer {
  private nodes = new Set<AudioBufferSourceNode>();
  private segs: Segment[] = [];
  private takes = new Map<string, Take>();
  private anchor = 0; // audio clock minus video time
  private next = 0;
  private running = false;
  constructor(private video: HTMLVideoElement) {
    for (const e of ['pause', 'waiting', 'seeking', 'ended']) video.addEventListener(e, () => this.stop());
    for (const e of ['playing', 'seeked']) video.addEventListener(e, () => this.start());
    window.setInterval(() => this.pump(), 120);
  }
  private now = () => { const c = audio(); return c.currentTime - this.video.currentTime - (c.outputLatency || c.baseLatency || 0); };
  start() {
    this.stop();
    if (this.video.paused || app.mode === 'recording' || app.mode === 'countdown') return;
    this.segs = currentSegments();
    this.takes = takeMap();
    if (!this.segs.length) return;
    this.anchor = this.now();
    this.next = this.video.currentTime;
    this.running = true;
    this.pump();
  }
  private pump() {
    if (!this.running) return;
    const c = audio();
    if (Math.abs(this.now() - this.anchor) > 0.06) return this.start();
    while (this.next < this.video.currentTime + 1) {
      const buf = c.createBuffer(1, Math.round(c.sampleRate / 2), c.sampleRate);
      mixVoice([buf.getChannelData(0)], this.next, c.sampleRate, this.segs, this.takes, num('voiceGain') / 100, syncSeconds());
      const at = this.next + this.anchor;
      const node = new AudioBufferSourceNode(c, { buffer: buf });
      node.connect(c.destination);
      const late = c.currentTime - at;
      if (late < buf.duration) node.start(Math.max(at, c.currentTime), Math.max(0, late));
      this.nodes.add(node);
      node.onended = () => this.nodes.delete(node);
      this.next += buf.length / c.sampleRate;
    }
  }
  stop() {
    this.running = false;
    for (const n of this.nodes) { try { n.stop(); } catch { /* never started */ } }
    this.nodes.clear();
  }
}

export function beep(high: boolean) {
  const c = audio();
  const o = new OscillatorNode(c, { frequency: high ? 1200 : 800 });
  const g = new GainNode(c, { gain: 0.12 });
  g.gain.setTargetAtTime(0, c.currentTime + 0.06, 0.015);
  o.connect(g).connect(c.destination);
  o.start(); o.stop(c.currentTime + 0.2);
}
