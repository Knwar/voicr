import { h } from './dom';

export const plainName = (f: File) => f.name.replace(/\.[^.]+$/, '') || 'Untitled';
export const isCaptions = (f: File) => /\.(srt|vtt)$/i.test(f.name);
export const isVideo = (f: File) => f.type.startsWith('video/') || /\.(mkv|mov|mp4|webm)$/i.test(f.name);
export const VIDEO_TYPES = 'video/*,.mkv,.mov';
export const CAPTION_TYPES = '.srt,.vtt,text/vtt';
export const cannotPlay = (f: File) => `${f.name} cannot be played by this browser. MP4 (H.264) and WebM files work best.`;

/** Browser-made recordings often leave out their length. Seeking far past the end makes Chrome work it out. */
export async function findLength(v: HTMLVideoElement) {
  if (v.duration !== Infinity) return;
  await new Promise<void>((ok) => { v.addEventListener('durationchange', () => ok(), { once: true }); v.currentTime = 1e7; });
  v.currentTime = 0;
}

/** How much the picture varies. Black, white and faded frames come out near zero. */
function variety(c: HTMLCanvasElement): number {
  const s = h('canvas', { width: 32, height: 18 }), g = s.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(c, 0, 0, 32, 18);
  const d = g.getImageData(0, 0, 32, 18).data;
  const l = Array.from({ length: d.length / 4 }, (_, i) => (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3);
  const mean = l.reduce((a, b) => a + b, 0) / l.length;
  return Math.sqrt(l.reduce((a, b) => a + (b - mean) ** 2, 0) / l.length);
}

/** A random frame of the video for its project card, or null if the browser cannot play the file. */
export async function snapshot(file: File): Promise<{ thumb: Blob | null; duration: number } | null> {
  const url = URL.createObjectURL(file);
  const v = h('video', { muted: true, playsInline: true, preload: 'auto' });
  const event = (name: string, start: () => void) => new Promise<boolean>((ok) => {
    const t = setTimeout(() => ok(false), 10000);
    v.addEventListener(name, () => { clearTimeout(t); ok(true); }, { once: true });
    v.addEventListener('error', () => { clearTimeout(t); ok(false); }, { once: true });
    start();
  });
  try {
    if (!(await event('loadeddata', () => { v.src = url; })) || !v.videoWidth) return null;
    await findLength(v);
    const c = h('canvas', { width: 480, height: Math.round((480 * v.videoHeight) / v.videoWidth) });
    // A few tries, so a fade to black does not become the picture.
    for (let i = 0; i < 5; i++) {
      if (!(await event('seeked', () => { v.currentTime = v.duration * (0.1 + 0.8 * Math.random()); }))) return { thumb: null, duration: v.duration };
      c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
      if (variety(c) > 12) break;
    }
    return { thumb: await new Promise((ok) => c.toBlob(ok, 'image/webp', 0.82)), duration: v.duration };
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}
