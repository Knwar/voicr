export interface Caption { id: string; start: number; end: number; text: string }

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

const TIME = String.raw`(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})`;
const TIMING = new RegExp(`^\\s*${TIME}\\s*-->\\s*${TIME}`);

const seconds = (h: string | undefined, m: string, s: string, ms: string) =>
  ((Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s)) * 1000 + Number(ms.padEnd(3, '0'))) / 1000;

const clean = (text: string) => text
  .replace(/<[^>\n]*>/g, '').replace(/\{\\[^}]*\}/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&(?:lrm|rlm);/g, '').replace(/&amp;/g, '&')
  .trim();

/** Reads SRT and WebVTT. Blocks without a timing line (NOTE, STYLE, headers) are skipped. */
export function parseCaptions(source: string): Caption[] {
  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const out: Caption[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = TIMING.exec(lines[i]);
    if (!m) continue;
    const text: string[] = [];
    while (i + 1 < lines.length && lines[i + 1].trim() && !TIMING.test(lines[i + 1])) text.push(lines[++i]);
    // Files with no blank line between cues leave the next cue's number at the end of the text.
    if (TIMING.test(lines[i + 1] ?? '') && /^\d+$/.test(text.at(-1)?.trim() ?? '')) text.pop();
    const start = seconds(m[1], m[2], m[3], m[4]);
    const end = seconds(m[5], m[6], m[7], m[8]);
    const body = clean(text.join('\n'));
    if (body && end > start) out.push({ id: uid(), start, end, text: body });
  }
  return sortCaptions(out);
}

export const sortCaptions = (c: Caption[]) => c.sort((a, b) => a.start - b.start || a.end - b.end);

export function formatTime(t: number, sep = '.', hours = false): string {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const h = Math.floor(ms / 3600000);
  return (hours || h ? p(h) + ':' : '') + p(Math.floor(ms / 60000) % 60) + ':' + p(Math.floor(ms / 1000) % 60) + sep + p(ms % 1000, 3);
}

/** Accepts "75.5", "1:15.5" and "0:01:15,500". */
export function parseTime(s: string): number | null {
  const parts = s.trim().replace(',', '.').split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d*)?$/.test(p))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

export const toSrt = (c: Caption[]) =>
  c.map((x, i) => `${i + 1}\n${formatTime(x.start, ',', true)} --> ${formatTime(x.end, ',', true)}\n${x.text.replace(/\n\s*\n/g, '\n')}\n`).join('\n');

export const toVtt = (c: Caption[]) =>
  'WEBVTT\n\n' + c.map((x) => `${formatTime(x.start, '.', true)} --> ${formatTime(x.end, '.', true)}\n${x.text.replace(/\n\s*\n/g, '\n').replace(/&/g, '&amp;').replace(/</g, '&lt;')}\n`).join('\n');

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export const charCount = (s: string) => [...segmenter.segment(s.replace(/\s+/g, ' ').trim())].length;
export const readingRate = (c: Caption) => charCount(c.text) / Math.max(0.05, c.end - c.start);

/** One prompt line per script line, or per sentence. `।` is the Gurmukhi/Devanagari full stop. */
export function splitScript(text: string, by: 'line' | 'sentence'): string[] {
  const lines = text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (by === 'line') return lines;
  return lines.flatMap((l) => l.match(/[^.!?।…]+(?:[.!?।…]+["'”’)]*|$)|[.!?।…]+/g) ?? [l]).map((s) => s.trim()).filter(Boolean);
}

/** Spreads lines over the duration in proportion to their length, as a starting point. */
export function spreadLines(lines: string[], duration: number): Caption[] {
  const weights = lines.map((l) => charCount(l) + 4);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let t = 0;
  return lines.map((text, i) => {
    const slot = (weights[i] / total) * duration;
    const c = { id: uid(), start: t, end: t + slot * 0.92, text };
    t += slot;
    return c;
  });
}

export const captionAt = (c: Caption[], t: number) => c.findLastIndex((x) => x.start <= t && t < x.end);
export const nextIndex = (c: Caption[], t: number) => c.findIndex((x) => x.start > t);
