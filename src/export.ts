import {
  ALL_FORMATS, AudioSample, Conversion, AudioSampleSink, AudioSampleSource, BlobSource, BufferTarget, CanvasSource, EncodedPacketSink,
  EncodedVideoPacketSource, getFirstEncodableAudioCodec, getFirstEncodableVideoCodec, Input, type InputAudioTrack, type InputVideoTrack,
  Mp4OutputFormat, Output, QUALITY_HIGH, StreamTarget, type StreamTargetChunk, type VideoSample, VideoSampleSink,
} from 'mediabunny';
import type { Caption } from './captions';
import { type Depth, encodePcm, safeName, wavBlob, zip } from './files';
import { Resampler } from './resample';
import { camTime, type Choices, mixVoice, type Segment, slots, type Take } from './voice';

export interface Bubble { shape: string; size: number; x: number; y: number; mirror: boolean; border: number; borderColor: string }
export interface Job {
  video: Blob; duration: number; segs: Segment[]; takes: Map<string, Take>;
  voiceGain: number; originalGain: number; sync: number; kbps: number;
  progress: (f: number) => void; signal: AbortSignal; writable?: WritableStream<StreamTargetChunk>;
}
export interface Mp4Job extends Job { bubble: Bubble | null }
export interface FaceJob extends Job { mirror: boolean }

/** Reads the original sound in order, at any output rate, as stereo or mono. */
class OriginalSound {
  private it: AsyncGenerator<AudioSample, void, unknown>;
  private bufs: Float32Array[];
  private base = 0; // source frame index of bufs[0]
  private done = false;
  constructor(track: InputAudioTrack, private rate: number, readonly channels: number) {
    this.it = new AudioSampleSink(track).samples();
    this.bufs = Array.from({ length: channels }, () => new Float32Array(0));
  }
  private async pull() {
    const { value: s, done } = await this.it.next();
    if (done || !s) { this.done = true; return; }
    const planes = Array.from({ length: s.numberOfChannels }, (_, planeIndex) => {
      const p = new Float32Array(s.numberOfFrames);
      s.copyTo(p, { planeIndex, format: 'f32-planar' });
      return p;
    });
    if (planes.length > 2) { // keep centre-channel dialogue from surround sound
      const [l, r, c] = planes;
      for (let i = 0; i < l.length; i++) { l[i] = (l[i] + 0.7 * c[i]) * 0.6; r[i] = (r[i] + 0.7 * c[i]) * 0.6; }
    }
    const at = Math.round(s.timestamp * this.rate);
    const empty = this.bufs[0].length === 0;
    if (empty) this.base = at;
    const gap = Math.max(0, at - (this.base + this.bufs[0].length));
    this.bufs = this.bufs.map((b, i) => {
      const n = new Float32Array(b.length + gap + s.numberOfFrames);
      n.set(b); n.set(planes[i], b.length + gap);
      return n;
    });
    s.close();
  }
  /** Adds the sound for the output frames starting at `first`. Calls have to move forwards. */
  async add(out: Float32Array[], first: number, outRate: number, gain: number) {
    const read = Resampler.get(this.rate, outRate);
    const last = first + out[0].length;
    const need = Math.ceil((last * this.rate) / outRate) + read.reach + 1;
    while (!this.done && this.base + this.bufs[0].length < need) await this.pull();
    out.forEach((o, c) => {
      const b = this.bufs[Math.min(c, this.bufs.length - 1)];
      for (let i = 0; i < o.length; i++) o[i] += read.at(b, this.base, first + i) * gain;
    });
    const drop = Math.min(this.bufs[0].length, Math.max(0, Math.floor((last * this.rate) / outRate) - this.base - read.reach - 1));
    this.bufs = this.bufs.map((b) => b.slice(drop));
    this.base += drop;
  }
  close() { void this.it.return(); }
}

/** Steps through one camera recording, always giving the newest frame at or before the requested time. */
class CamFrames {
  private it: AsyncGenerator<VideoSample, void, unknown>;
  private cur: VideoSample | null = null;
  private ahead: VideoSample | null = null;
  private done = false;
  constructor(sink: VideoSampleSink, from: number) { this.it = sink.samples(Math.max(0, from)); }
  async at(t: number): Promise<VideoSample | null> {
    while (!this.done) {
      if (!this.ahead) {
        const r = await this.it.next();
        if (r.done) { this.done = true; break; }
        this.ahead = r.value;
      }
      if (this.ahead!.timestamp > t && this.cur) break;
      this.cur?.close();
      this.cur = this.ahead; this.ahead = null;
    }
    return this.cur;
  }
  close() { this.cur?.close(); this.ahead?.close(); void this.it.return(); }
}

/** The camera picture that belongs to each moment, taken from whichever take is in use there. Calls have to move forwards. */
class Camera {
  private sinks = new Map<string, VideoSampleSink | null>();
  private inputs: Input[] = [];
  private frames: CamFrames | null = null;
  private seg: Segment | undefined;
  constructor(private job: Job) {}
  private async sink(take: Take) {
    let sink = this.sinks.get(take.id);
    if (sink === undefined) {
      const input = new Input({ source: new BlobSource(take.cam!), formats: ALL_FORMATS });
      this.inputs.push(input);
      const track = await input.getPrimaryVideoTrack();
      sink = track && (await track.canDecode()) ? new VideoSampleSink(track) : null;
      this.sinks.set(take.id, sink);
    }
    return sink;
  }
  async at(t: number): Promise<VideoSample | null> {
    const seg = this.job.segs.find((x) => x.from <= t && t < x.to);
    if (seg !== this.seg) { this.frames?.close(); this.frames = null; this.seg = seg; }
    const take = seg && this.job.takes.get(seg.takeId), at = camTime(take, t, this.job.sync);
    if (at === null) return null;
    if (!this.frames) {
      const sink = await this.sink(take!);
      if (!sink) return null;
      this.frames = new CamFrames(sink, at);
    }
    return this.frames.at(at);
  }
  close() { this.frames?.close(); this.inputs.forEach((i) => i.dispose()); }
}

/** Bubble placement inside a W by H picture; shared with the on-screen preview. */
export function bubbleRect(b: Pick<Bubble, 'size' | 'x' | 'y' | 'shape'>, W: number, H: number, camAspect: number) {
  const w = (Math.min(W, H * 1.78) * b.size) / 100;
  const h = b.shape === 'circle' ? w : w / camAspect;
  return { x: ((W - w) * b.x) / 100, y: ((H - h) * b.y) / 100, w, h };
}

function drawBubble(g: OffscreenCanvasRenderingContext2D, s: VideoSample, b: Bubble, W: number, H: number) {
  const aspect = s.displayWidth / s.displayHeight;
  const r = bubbleRect(b, W, H, aspect);
  const border = (b.border / 100) * W;
  const path = () => {
    g.beginPath();
    if (b.shape === 'circle') g.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
    else g.roundRect(r.x, r.y, r.w, r.h, b.shape === 'rounded' ? r.w * 0.08 : 0);
  };
  const k = Math.max(r.w / s.displayWidth, r.h / s.displayHeight);
  const dw = s.displayWidth * k, dh = s.displayHeight * k;
  g.save();
  path(); g.clip();
  g.translate(r.x + r.w / 2, r.y + r.h / 2);
  if (b.mirror) g.scale(-1, 1);
  s.draw(g, -dw / 2, -dh / 2, dw, dh);
  g.restore();
  if (border > 0) {
    g.save(); path(); g.clip(); path();
    g.strokeStyle = b.borderColor; g.lineWidth = border * 2; g.stroke(); g.restore();
  }
}

interface Sound { channels: number; rate: number; chunks: (rate: number) => AsyncGenerator<Float32Array[], void, unknown> }

/** The mixed sound for the whole video, one second at a time. */
async function openSound(track: InputAudioTrack | null, job: Job): Promise<Sound> {
  const use = track && job.originalGain > 0 && (await track.canDecode()) ? track : null;
  const srcRate = use ? await use.getSampleRate() : 48000;
  const channels = use ? Math.min(2, await use.getNumberOfChannels()) : 1;
  return { channels, rate: srcRate === 44100 ? 44100 : 48000, async *chunks(rate) {
    const orig = use && new OriginalSound(use, srcRate, channels);
    const total = Math.round(job.duration * rate);
    try {
      for (let f = 0; f < total; f += rate) {
        job.signal.throwIfAborted();
        const out = Array.from({ length: channels }, () => new Float32Array(Math.min(rate, total - f)));
        await orig?.add(out, f, rate, job.originalGain);
        mixVoice(out, f / rate, rate, job.segs, job.takes, job.voiceGain, job.sync);
        yield out;
      }
    } finally { orig?.close(); }
  } };
}

async function encodeSound(output: Output, sound: Sound, job: Job, progress: (f: number) => void) {
  const { channels } = sound;
  let rate = sound.rate;
  let codec = await getFirstEncodableAudioCodec(['aac'], { numberOfChannels: channels, sampleRate: rate });
  if (!codec) { rate = 48000; codec = await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: channels, sampleRate: rate }); }
  if (!codec) throw new Error('This browser cannot encode sound. Try a current version of Chrome or Edge.');
  // Encoders refuse very high rates for a single channel.
  const src = new AudioSampleSource({ codec, bitrate: Math.min(job.kbps, channels === 1 ? 256 : 320) * 1000 });
  output.addAudioTrack(src);
  return async () => {
    let f = 0;
    for await (const out of sound.chunks(rate)) {
      const n = out[0].length;
      const data = new Float32Array(n * channels);
      out.forEach((ch, c) => ch.forEach((v, i) => { data[c * n + i] = Math.max(-1, Math.min(1, v)); }));
      const s = new AudioSample({ data, format: 'f32-planar', numberOfChannels: channels, sampleRate: rate, timestamp: f / rate });
      await src.add(s);
      s.close();
      f += n;
      progress(f / rate / job.duration);
    }
    src.close();
  };
}

export async function exportAudio(job: Job, type: 'wav' | 'm4a', depth: Depth): Promise<Blob> {
  const input = job.originalGain > 0 ? new Input({ source: new BlobSource(job.video), formats: ALL_FORMATS }) : null;
  try {
    const sound = await openSound((await input?.getPrimaryAudioTrack()) ?? null, job);
    if (type === 'wav') {
      const parts: ArrayBuffer[] = [];
      let frames = 0;
      for await (const out of sound.chunks(48000)) {
        parts.push(encodePcm(out, depth));
        frames += out[0].length;
        job.progress(frames / 48000 / job.duration);
        await new Promise((ok) => setTimeout(ok)); // keep the page responsive
      }
      return wavBlob(parts, frames, 48000, sound.channels, depth);
    }
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const run = await encodeSound(output, sound, job, job.progress);
    try { await output.start(); await run(); await output.finalize(); } catch (e) { await output.cancel().catch(() => {}); throw e; }
    return new Blob([target.buffer!], { type: 'audio/mp4' });
  } finally { input?.dispose(); }
}

/** An MP4 that goes straight to disk when the browser allows it, so its size is not limited by memory. */
function openMp4(writable: Job['writable']) {
  const target = writable ? new StreamTarget(writable, { chunked: true }) : new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: writable ? false : 'in-memory' }), target });
  return { output, result: () => (target instanceof BufferTarget ? new Blob([target.buffer!], { type: 'video/mp4' }) : null) };
}

async function openClip<T>(cam: Blob, use: (track: InputVideoTrack, input: Input) => Promise<T>): Promise<T> {
  const input = new Input({ source: new BlobSource(cam), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error('This browser cannot read the camera recording.');
    return await use(track, input);
  } finally { input.dispose(); }
}

/** The largest size, frame rate and data rate among some camera recordings. */
export async function clipInfo(cams: Blob[]) {
  const all = { width: 0, height: 0, rate: 0, bits: 0 };
  for (const cam of cams) await openClip(cam, async (track) => {
    const w = await track.getDisplayWidth(), h = await track.getDisplayHeight(), s = await track.computePacketStats(300);
    if (w * h > all.width * all.height) { all.width = w; all.height = h; }
    all.rate = Math.max(all.rate, s.averagePacketRate); all.bits = Math.max(all.bits, s.averageBitrate);
  });
  return all;
}
/** Encoding a second time needs some room above the recording's own rate, or detail is lost. */
const copyBits = (bits: number) => Math.round(Math.min(200e6, Math.max(8e6, bits * 1.4)));
/** Cameras drift around their frame rate. This is the standard one they mean. */
export const standardRate = (r: number) => (r > 55 ? 60 : r > 40 ? 50 : r > 26 || r < 23 ? 30 : r > 24.5 ? 25 : 24);

/** Repackages a camera recording as a standard MP4. The picture is re-encoded because many editors reject avc3 and WebM. */
export async function exportCamera(cam: Blob, job: Pick<Job, 'progress' | 'signal' | 'writable'>): Promise<Blob | null> {
  const { bits } = await clipInfo([cam]);
  return openClip(cam, async (_, input) => {
    const { output, result } = openMp4(job.writable);
    const c = await Conversion.init({ input, output, video: { codec: 'avc', forceTranscode: true, bitrate: copyBits(bits) }, audio: { codec: 'aac' } });
    if (!c.isValid || c.discardedTracks.length) throw new Error('This browser cannot turn the camera recording into an MP4.');
    c.onProgress = job.progress;
    const stop = () => void c.cancel();
    job.signal.addEventListener('abort', stop);
    try { await c.execute(); } finally { job.signal.removeEventListener('abort', stop); }
    return result();
  });
}

/** One file per recorded line, cut where the line's own time begins and ends. */
export async function exportLines(job: Job, captions: Caption[], choices: Choices, depth: Depth): Promise<Blob> {
  const rate = 48000;
  const files: { name: string; data: Blob }[] = [];
  const all = slots(captions, job.duration);
  for (const [i, s] of all.entries()) {
    job.signal.throwIfAborted();
    job.progress(i / all.length);
    const take = job.takes.get(choices[s.id]);
    if (!take) continue;
    const from = Math.max(s.from, take.start + job.sync, 0);
    const to = Math.min(s.to, take.start + job.sync + take.pcm.length / take.rate);
    if (to - from < 0.02) continue;
    const out = new Float32Array(Math.round((to - from) * rate));
    mixVoice([out], from, rate, [{ takeId: take.id, from, to }], job.takes, job.voiceGain, job.sync);
    files.push({ name: `${String(i + 1).padStart(3, '0')}-${safeName(captions[i].text)}.wav`, data: wavBlob([encodePcm([out], depth)], out.length, rate, 1, depth) });
    await new Promise((ok) => setTimeout(ok));
  }
  if (!files.length) throw new Error('No lines have been recorded yet.');
  return zip(files);
}

/** Writes one MP4 from a picture and the mixed sound. */
async function writeMp4(job: Job, original: InputAudioTrack | null, picture: (output: Output) => Promise<() => Promise<void>>): Promise<Blob | null> {
  const { output, result } = openMp4(job.writable);
  const addVideo = await picture(output);
  const addAudio = await encodeSound(output, await openSound(original, job), job, () => {});
  try {
    await output.start();
    await Promise.all([addVideo(), addAudio()]);
    job.signal.throwIfAborted();
    await output.finalize();
  } catch (e) {
    if (output.state !== 'finalized') await output.cancel().catch(() => {});
    throw e;
  }
  return result();
}

export async function exportMp4(job: Mp4Job): Promise<Blob | null> {
  const input = new Input({ source: new BlobSource(job.video), formats: ALL_FORMATS });
  try {
    const vTrack = await input.getPrimaryVideoTrack();
    if (!vTrack) throw new Error('This file has no picture that can be exported.');
    const bubble = job.bubble && job.segs.some((s) => job.takes.get(s.takeId)?.cam) ? job.bubble : null;

    // Without a camera picture the original video is copied as it is: fast, and with no quality loss.
    const codec = await vTrack.getCodec();
    const first = await vTrack.getFirstTimestamp();
    const copy = !bubble && (codec === 'avc' || codec === 'hevc') && first >= 0;
    return await writeMp4(job, await input.getPrimaryAudioTrack(), async (output) => {
      if (!copy) return encodeVideo(vTrack, output, bubble, job);
      const src = new EncodedVideoPacketSource(codec);
      output.addVideoTrack(src, { rotation: await vTrack.getRotation() });
      return async () => {
        const decoderConfig = (await vTrack.getDecoderConfig()) ?? undefined;
        for await (const p of new EncodedPacketSink(vTrack).packets()) {
          job.signal.throwIfAborted();
          await src.add(p, { decoderConfig });
          job.progress(p.timestamp / job.duration);
        }
        src.close();
      };
    });
  } finally { input.dispose(); }
}

/** Something to draw the frames on, and the track they end up in. */
async function openCanvas(output: Output, width: number, height: number, bitrate: number | typeof QUALITY_HIGH = QUALITY_HIGH) {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const W = even(width), H = even(height);
  const codec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: W, height: H });
  if (!codec) throw new Error('This browser cannot encode video at this size.');
  const canvas = new OffscreenCanvas(W, H);
  const g = canvas.getContext('2d', { alpha: false })!;
  const src = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 });
  output.addVideoTrack(src);
  return { W, H, g, src };
}

async function encodeVideo(track: InputVideoTrack, output: Output, bubble: Bubble | null, job: Job) {
  if (!(await track.canDecode())) throw new Error('This browser cannot decode this video, so it cannot make an MP4 from it. You can still export the voice.');
  const { W, H, g, src } = await openCanvas(output, await track.getDisplayWidth(), await track.getDisplayHeight());
  return async () => {
    const camera = new Camera(job);
    try {
      for await (const s of new VideoSampleSink(track).samples()) {
        try {
          job.signal.throwIfAborted();
          const t = Math.max(0, s.timestamp);
          s.draw(g, 0, 0, W, H);
          const face = bubble && (await camera.at(t));
          if (face) drawBubble(g, face, bubble, W, H);
          await src.add(t, s.duration || 1 / 30);
          job.progress(t / job.duration);
        } finally { s.close(); }
      }
    } finally { camera.close(); }
    src.close();
  };
}

/** The camera clips in use as one full-size video. It is as long as the main video, so the two line up from the start. */
export async function exportFace(job: FaceJob): Promise<Blob | null> {
  const used = [...new Set(job.segs.map((s) => job.takes.get(s.takeId)?.cam))].filter((c) => !!c);
  if (!used.length) throw new Error('No camera recording is in use.');
  const { width, height, rate, bits } = await clipInfo(used), fps = standardRate(rate);
  return writeMp4(job, null, async (output) => {
    const { W, H, g, src } = await openCanvas(output, width, height, copyBits(bits));
    return async () => {
      const camera = new Camera(job), total = Math.max(1, Math.round(job.duration * fps));
      try {
        for (let i = 0; i < total; i++) {
          job.signal.throwIfAborted();
          const t = i / fps, s = await camera.at(t);
          g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
          if (s) {
            // A take from another camera can have a different shape. It is fitted in whole.
            const k = Math.min(W / s.displayWidth, H / s.displayHeight), w = s.displayWidth * k, h = s.displayHeight * k;
            g.save(); g.translate(W / 2, H / 2);
            if (job.mirror) g.scale(-1, 1);
            s.draw(g, -w / 2, -h / 2, w, h);
            g.restore();
          }
          await src.add(t, 1 / fps);
          job.progress(t / job.duration);
        }
      } finally { camera.close(); }
      src.close();
    };
  });
}

/** A small picture from a camera recording, as an image address. */
export const facePicture = (cam: Blob, at: number) => openClip(cam, async (track) => {
  const s = await new VideoSampleSink(track).getSample(at);
  if (!s) return '';
  const c = document.createElement('canvas');
  c.width = 256; c.height = Math.round((256 * s.displayHeight) / s.displayWidth);
  s.draw(c.getContext('2d')!, 0, 0, c.width, c.height);
  s.close();
  return c.toDataURL('image/webp', 0.8);
});
