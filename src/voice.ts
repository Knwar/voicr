import type { Caption } from './captions';
import { Resampler } from './resample';

export interface Take {
  id: string;
  n: number;
  /** Video time of the first sample. */
  start: number;
  rate: number;
  /** 32-bit float as the browser delivers it. Takes made by the first version are 16-bit. */
  pcm: Float32Array<ArrayBuffer> | Int16Array<ArrayBuffer>;
  /** Line id for a single-line retake, otherwise a continuous pass. */
  lineId?: string;
  cam?: Blob;
  /** Video time at which the camera file starts. */
  camStart?: number;
  warning?: string;
}

/** Line id to take id. The WHOLE key is used when a project has no captions. */
export type Choices = Record<string, string>;
export const WHOLE = '*';

export interface Slot { id: string; from: number; to: number }
export interface Segment { takeId: string; from: number; to: number }

export const takeEnd = (t: Take) => t.start + t.pcm.length / t.rate;

/** Each line owns the time around it, up to halfway into the gap on each side. */
export function slots(captions: Caption[], duration: number): Slot[] {
  if (!captions.length) return [{ id: WHOLE, from: 0, to: duration }];
  let from = 0;
  return captions.map((c, i) => {
    const next = captions[i + 1];
    const to = Math.max(from, next ? (c.end + next.start) / 2 : Math.max(duration, c.end));
    const slot = { id: c.id, from, to };
    from = to;
    return slot;
  });
}

/** Fraction of the spoken line (not its surrounding gap) that a take covers. */
function coverage(take: Take, from: number, to: number): number {
  return Math.max(0, Math.min(takeEnd(take), to) - Math.max(take.start, from)) / Math.max(0.01, to - from);
}

export const takesFor = (takes: Take[], c: Caption) =>
  takes.filter((t) => (t.lineId ? t.lineId === c.id : coverage(t, c.start, c.end) > 0.3));

/** Which lines a new recording should become the chosen take for. */
export function assignTake(take: Take, captions: Caption[], choices: Choices): Choices {
  const next = { ...choices };
  if (!captions.length) next[WHOLE] = take.id;
  else if (take.lineId) next[take.lineId] = take.id;
  else for (const c of captions) {
    const cov = coverage(take, c.start, c.end);
    // A line cut off by pressing stop only fills an empty slot; it never replaces a full take.
    if (cov >= 0.9 || (cov > 0.3 && !next[c.id])) next[c.id] = take.id;
  }
  return next;
}

export function segments(captions: Caption[], choices: Choices, takes: Take[], duration: number): Segment[] {
  const byId = new Map(takes.map((t) => [t.id, t]));
  const out: Segment[] = [];
  for (const s of slots(captions, duration)) {
    const take = byId.get(choices[s.id]);
    if (!take) continue;
    const last = out.at(-1);
    // Neighbouring lines from the same take stay one piece, so there is no edit between them.
    if (last?.takeId === take.id && Math.abs(last.to - s.from) < 1e-6) last.to = s.to;
    else out.push({ takeId: take.id, from: s.from, to: s.to });
  }
  return out;
}

const FADE = 0.012;

const scaleOf = (t: Take) => (t.pcm instanceof Int16Array ? 1 / 32768 : 1);

/**
 * Adds the chosen takes into `out`, whose first frame is at video time `t0`. `sync` moves the voice later when positive.
 * Takes are placed on whole output frames (at most 0.01 ms away), so samples at the same rate are copied, not blended.
 */
export function mixVoice(out: Float32Array[], t0: number, rate: number, segs: Segment[], takes: Map<string, Take>, gain = 1, sync = 0) {
  const first = Math.round(t0 * rate);
  const fade = FADE * rate;
  for (const s of segs) {
    const take = takes.get(s.takeId);
    if (!take) continue;
    const start = Math.round((take.start + sync) * rate);
    const from = Math.max(Math.round(s.from * rate), start);
    const to = Math.min(Math.round(s.to * rate), start + Math.floor((take.pcm.length * rate) / take.rate));
    const a = Math.max(first, from), b = Math.min(first + out[0].length, to);
    if (a >= b) continue;
    const read = Resampler.get(take.rate, rate);
    const k = scaleOf(take) * gain;
    for (let f = a; f < b; f++) {
      const v = read.at(take.pcm, 0, f - start) * k * Math.min(1, (f - from) / fade, (to - f) / fade);
      for (const ch of out) ch[f - first] += v;
    }
  }
}

export function joinChunks(chunks: Float32Array[]): Float32Array<ArrayBuffer> {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let i = 0;
  for (const c of chunks) { out.set(c, i); i += c.length; }
  return out;
}

/** Peak levels at 100 per second, for drawing. */
export function peaks(take: Take): Float32Array {
  const step = take.rate / 100;
  const scale = scaleOf(take);
  const out = new Float32Array(Math.ceil(take.pcm.length / step));
  for (let i = 0; i < take.pcm.length; i++) {
    const k = Math.floor(i / step);
    const v = Math.abs(take.pcm[i]) * scale;
    if (v > out[k]) out[k] = v;
  }
  return out;
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
}
