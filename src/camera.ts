import { dialog, h } from './dom';
import { app, num } from './project';
import type { Recorder } from './recorder';
import { settingSelect } from './settings-panel';

export interface Feed { width: number; height: number; fps: number }

/** Bits spent on each pixel of each frame. */
const DETAIL: Record<string, number> = { small: 0.08, high: 0.15, best: 0.3 };
export const cameraBits = (f: Feed, detail: string) => Math.round(Math.max(2e6, f.width * f.height * f.fps * (DETAIL[detail] ?? DETAIL.high)));

/** The H.264 level names the largest picture and speed a player has to be ready for. */
function level({ width, height, fps }: Feed): string {
  const hd = 1920 * 1088, size = width * height, speed = size * fps;
  if (size <= hd) return speed <= hd * 30 ? '28' : speed <= hd * 60 ? '2A' : '33';
  return speed <= 3840 * 2176 * 30 ? '33' : '34';
}
// avc3 and WebM survive the browser switching video encoders mid-recording, which ends an avc1 file early.
// Plain MP4 comes last, for browsers that offer nothing else.
export const cameraTypes = (f: Feed) => [`video/mp4;codecs=avc3.6400${level(f)},mp4a.40.2`, 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'];

export const wantedFeed = (): Feed => ({ width: Math.round((num('camRes') * 16) / 9), height: num('camRes'), fps: num('camFps') });
/** What the camera really delivers, which can be less than what was asked for. */
export function feedOf(stream: MediaStream): Feed {
  const s = stream.getVideoTracks()[0].getSettings(), w = wantedFeed();
  return { width: s.width ?? w.width, height: s.height ?? w.height, fps: Math.round(s.frameRate ?? w.fps) };
}
const short = (f: Feed) => Math.min(f.width, f.height);
export const feedName = (f: Feed) => `${short(f) === 2160 ? '4K' : `${short(f)}p`}, ${f.fps} fps`;

export function cameraDialog(rec: Recorder, onclose: () => void) {
  const size = settingSelect('camRes'), speed = settingSelect('camFps'), detail = settingSelect('camDetail');
  const now = h('p', { role: 'status' }), less = h('p', { className: 'fast' });
  const limit = (row: HTMLElement, max: number) => {
    for (const o of row.querySelectorAll('option')) { o.disabled = Number(o.value) > max; o.textContent = o.textContent!.replace(/ \(.*/, '') + (o.disabled ? ' (not on this camera)' : ''); }
  };
  function draw() {
    if (!rec.cam) { now.textContent = 'Starting the camera…'; less.textContent = ''; return; }
    const caps = rec.cam.getVideoTracks()[0].getCapabilities?.() ?? {}, feed = feedOf(rec.cam), want = wantedFeed();
    limit(size, Math.min(caps.width?.max ?? Infinity, caps.height?.max ?? Infinity));
    limit(speed, Math.ceil(caps.frameRate?.max ?? Infinity));
    const mb = (cameraBits(feed, String(app.settings.camDetail)) * 60) / 8e6;
    now.textContent = `Recording at ${feed.width} × ${feed.height}, ${feed.fps} fps. About ${mb < 1000 ? `${Math.round(mb / 10) * 10} MB` : `${(mb / 1000).toFixed(1)} GB`} a minute.`;
    less.textContent = short(feed) < want.height || feed.fps < want.fps - 1 ? `You asked for ${feedName(want)}. This is the closest the camera can do.` : '';
  }
  draw();
  const d = dialog('Camera quality', [size, speed, detail, now, less,
    h('p', { className: 'muted' }, 'Takes you already recorded keep the quality they were made with.'),
    h('div', { className: 'row end' }, h('button', { className: 'primary', onclick: () => d.close() }, 'Done'))], onclose);
  return { draw };
}
