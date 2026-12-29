import { type Caption, sortCaptions } from './captions';
import { dbDelete, dbGet, dbKeys, dbSet } from './db';
import { DEFAULTS, FIELDS, sanitize, type Settings, type Value, withValue } from './settings';
import { type Choices, type Segment, segments, type Take } from './voice';

type Topic = 'settings' | 'video' | 'captions' | 'text' | 'takes' | 'selection' | 'mode' | 'save';
const listeners = new Set<(t: Topic) => void>();
export const on = (fn: (t: Topic) => void) => void listeners.add(fn);
export const emit = (t: Topic) => listeners.forEach((fn) => fn(t));

export const app = {
  settings: DEFAULTS,
  videoFile: null as File | null,
  duration: 0,
  captions: [] as Caption[],
  takes: [] as Take[],
  choices: {} as Choices,
  selected: null as string | null,
  mode: 'edit' as 'edit' | 'countdown' | 'recording' | 'timing',
  reading: false,
  saveError: '',
  canSave: true,
};

export const takeMap = () => new Map(app.takes.map((t) => [t.id, t]));
export const currentSegments = (): Segment[] => segments(app.captions, app.choices, app.takes, app.duration);
export const num = (k: string) => Number(app.settings[k]);
export const syncSeconds = () => num('sync') / 1000;

const KEY = 'voiceover-prompter-settings';
export function loadSettings() {
  try { app.settings = sanitize(JSON.parse(localStorage.getItem(KEY) ?? 'null')); } catch { app.settings = { ...DEFAULTS }; }
}
export function replaceSettings(s: Settings) {
  app.settings = s;
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private window: settings last until the tab closes */ }
  emit('settings');
}
export const setSetting = (k: string, v: Value) => replaceSettings(withValue(app.settings, k, v));
/** Steps a slider setting up or down, staying within its limits. */
export function nudge(k: string, by: number) {
  const f = FIELDS.find((x) => x.key === k);
  if (f?.type === 'range') setSetting(k, Math.max(f.min, Math.min(f.max, num(k) + by)));
}

async function guard(work: () => Promise<unknown>) {
  if (!app.canSave) return;
  try { await work(); if (app.saveError) { app.saveError = ''; emit('save'); } }
  catch (e) {
    app.saveError = (e as Error)?.name === 'QuotaExceededError'
      ? 'This browser is out of storage, so new work is not being saved. Export your takes before closing the tab.'
      : 'This browser is not saving your work. Export your takes before closing the tab.';
    emit('save');
  }
}

let timer = 0;
export function saveSoon() {
  clearTimeout(timer);
  timer = window.setTimeout(saveNow, 400);
}
function saveNow() {
  clearTimeout(timer);
  return guard(() => dbSet('project', { captions: app.captions, choices: app.choices }));
}

// Undo covers captions and which take is chosen. Recordings themselves are only removed on request.
const history: string[] = [];
export function checkpoint() {
  const s = JSON.stringify([app.captions, app.choices]);
  if (history.at(-1) !== s) history.push(s);
  if (history.length > 100) history.shift();
}
export function undo(): boolean {
  const now = JSON.stringify([app.captions, app.choices]);
  let s = history.pop();
  while (s === now) s = history.pop();
  if (!s) return false;
  [app.captions, app.choices] = JSON.parse(s);
  // A take deleted since then cannot come back, so its lines go back to unrecorded.
  const kept = takeMap();
  app.choices = Object.fromEntries(Object.entries(app.choices).filter(([, id]) => kept.has(id)));
  changed();
  return true;
}
function changed() {
  sortCaptions(app.captions);
  if (!app.captions.some((c) => c.id === app.selected)) app.selected = app.captions[0]?.id ?? null;
  emit('captions');
  saveSoon();
}
export function edit(fn: () => void) { checkpoint(); fn(); changed(); }

export async function addTake(t: Take, choices: Choices) {
  checkpoint();
  app.takes.push(t);
  app.choices = choices;
  emit('takes');
  await guard(() => dbSet('take:' + t.id, t));
  await saveNow();
}
export async function removeTake(id: string) {
  app.takes = app.takes.filter((t) => t.id !== id);
  app.choices = Object.fromEntries(Object.entries(app.choices).filter(([, v]) => v !== id));
  emit('takes');
  await guard(() => dbDelete('take:' + id));
  saveSoon();
}
export async function setVideo(f: File) {
  app.videoFile = f;
  await guard(() => dbSet('video', f));
}
export async function clearProject() {
  Object.assign(app, { videoFile: null, duration: 0, captions: [], takes: [], choices: {}, selected: null });
  history.length = 0;
  clearTimeout(timer);
  await guard(async () => { for (const k of await dbKeys()) if (k === 'video' || k === 'project' || k.startsWith('take:')) await dbDelete(k); });
}
export async function restore(): Promise<File | null> {
  try {
    const p = await dbGet<{ captions: Caption[]; choices: Choices }>('project');
    if (p) { app.captions = p.captions; app.choices = p.choices; app.selected = p.captions[0]?.id ?? null; }
    for (const k of await dbKeys()) if (k.startsWith('take:')) { const t = await dbGet<Take>(k); if (t) app.takes.push(t); }
    app.takes.sort((a, b) => a.n - b.n);
    return (await dbGet<File>('video')) ?? null;
  } catch {
    app.saveError = 'This browser is not letting the page store anything, so work will be lost when the tab closes.';
    return null;
  }
}
