import { type Caption, sortCaptions, uid } from './captions';
import { dbAll, dbChange, dbDelete, dbGet, dbKeys, dbSet } from './db';
import { plainName, snapshot } from './media';
import { DEFAULTS, FIELDS, sanitize, type Settings, type Value, withValue } from './settings';
import { type Choices, type Segment, segments, type Take } from './voice';

type Topic = 'project' | 'settings' | 'video' | 'captions' | 'text' | 'takes' | 'selection' | 'mode' | 'save' | 'hearing';
const listeners = new Set<(t: Topic) => void>();
export const on = (fn: (t: Topic) => void) => void listeners.add(fn);
export const emit = (t: Topic) => listeners.forEach((fn) => fn(t));

export type Kind = 'voiceover' | 'teleprompter';
/** What the start screen shows for a project. The work itself is stored next to it and only read when opened. */
export interface Project {
  id: string; kind: Kind; name: string; updated: number;
  named?: boolean; // the user chose the name, so a script no longer changes it
  thumb?: Blob | null; // undefined: not made yet, null: there is no picture to show
  duration?: number; lines?: number; recorded?: number; opening?: string;
}
interface Work { captions: Caption[]; choices: Choices; script: string; stars?: string[] }

export const app = {
  project: null as Project | null,
  settings: DEFAULTS,
  script: '',
  videoFile: null as File | null,
  duration: 0,
  captions: [] as Caption[],
  takes: [] as Take[],
  choices: {} as Choices,
  stars: [] as string[],
  /** The take being listened to. It plays in place of the chosen one, without being chosen. */
  hearing: null as { line: string; take: string; all: boolean } | null,
  selected: null as string | null,
  mode: 'edit' as 'edit' | 'countdown' | 'recording' | 'timing',
  reading: false,
  saveError: '',
};

export const takeMap = () => new Map(app.takes.map((t) => [t.id, t]));
export const currentSegments = (): Segment[] => segments(app.captions, app.choices, app.takes, app.duration);
/** What the ears get: the chosen takes, or the one being listened to. Exports only use the chosen ones. */
export const heardSegments = (): Segment[] => segments(app.captions, app.hearing ? { ...app.choices, [app.hearing.line]: app.hearing.take } : app.choices, app.takes, app.duration);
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

// One failed save stays visible until that same thing is saved, whatever else succeeds in between.
const unsaved = new Set<string>();
async function guard(what: string, work: () => Promise<unknown>) {
  try { await work(); unsaved.delete(what); if (!unsaved.size) app.saveError = ''; }
  catch (e) {
    unsaved.add(what);
    app.saveError = (e as Error)?.name === 'QuotaExceededError'
      ? 'This browser is out of storage, so new work is not being saved. Export your takes, then delete projects you no longer need.'
      : 'This browser is not saving your work. Export your takes before closing the tab.';
  }
  emit('save');
}

const work = (): Work => ({ captions: app.captions, choices: app.choices, script: app.script, stars: app.stars });
const openingOf = (script: string) => script.replace(/\[[^\]]*\]/g, '').trim().slice(0, 240);
/** Brings the start screen's summary up to date. */
function describe(p: Project) {
  p.updated = Date.now();
  if (p.kind === 'teleprompter') {
    p.opening = openingOf(app.script);
    if (!p.named) p.name = scriptName(app.script);
  } else Object.assign(p, { duration: app.duration, lines: app.captions.length, recorded: app.captions.filter((c) => app.choices[c.id]).length });
}
export const scriptName = (script: string) => openingOf(script).split(/\s+/).slice(0, 6).join(' ').slice(0, 50) || 'Untitled script';

let timer = 0;
export function saveSoon() {
  clearTimeout(timer);
  timer = window.setTimeout(saveNow, 400);
}
async function saveNow() {
  clearTimeout(timer); timer = 0;
  const p = app.project;
  if (!p) return;
  describe(p);
  await guard('work', () => dbChange({ ['data:' + p.id]: work(), ['meta:' + p.id]: p }));
}
export async function saveScript(script: string) { app.script = script; await saveNow(); }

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

const takeKey = (id: string) => `take:${app.project!.id}:${id}`;
export async function addTake(t: Take, choices: Choices) {
  checkpoint();
  app.takes.push(t);
  app.choices = choices;
  emit('takes');
  await guard('take' + t.id, () => dbSet(takeKey(t.id), t));
  await saveNow();
}
export async function removeTakes(ids: string[]) {
  const gone = new Set(ids);
  app.takes = app.takes.filter((t) => !gone.has(t.id));
  app.choices = Object.fromEntries(Object.entries(app.choices).filter(([, v]) => !gone.has(v)));
  app.stars = app.stars.filter((id) => !gone.has(id));
  emit('takes');
  await Promise.all(ids.map((id) => guard('take' + id, () => dbDelete(takeKey(id)))));
  saveSoon();
}
export function star(id: string) {
  app.stars = app.stars.includes(id) ? app.stars.filter((x) => x !== id) : [...app.stars, id];
  emit('takes');
  saveSoon();
}
export async function setVideo(f: File) {
  const { id } = app.project!;
  app.videoFile = f;
  await guard('video', () => dbSet('video:' + id, f));
  await saveNow();
  void snapshot(f).then((s) => patchProject(id, { thumb: s?.thumb ?? null })).catch(() => {});
}

// ---------- Projects ----------
export const listProjects = async (kind: Kind) => (await dbAll<Project>('meta:')).filter((p) => p.kind === kind).sort((a, b) => b.updated - a.updated);

/** Changes a project's name or picture without counting as an edit. */
export async function patchProject(id: string, change: Partial<Project>) {
  const p = app.project?.id === id ? app.project : await dbGet<Project>('meta:' + id);
  if (p) await dbSet('meta:' + id, Object.assign(p, change));
}
/** Pictures for projects that do not have one yet. */
export async function addThumb(id: string) {
  const f = await dbGet<File>('video:' + id);
  const s = f && await snapshot(f);
  await patchProject(id, s ? { thumb: s.thumb, duration: s.duration } : { thumb: null });
}

// A project is open in one tab at a time, so two tabs cannot overwrite each other's work.
let release: (() => void) | undefined;
async function hold(id: string): Promise<boolean> {
  if (!navigator.locks) return true;
  for (let i = 0; i < 6; i++) { // a page being reloaded can take a moment to let go
    const got = await new Promise<boolean>((ok) => void navigator.locks.request('voicr:' + id, { ifAvailable: true }, (lock) => {
      ok(!!lock);
      return lock ? new Promise<void>((done) => { release = done; }) : undefined;
    }));
    if (got) return true;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  return false;
}
const letGo = () => { release?.(); release = undefined; };

export async function deleteProject(id: string): Promise<boolean> {
  if (!(await hold(id))) return false;
  try { await dbChange({}, ['meta:' + id, 'data:' + id, 'video:' + id], [`take:${id}:`]); } finally { letGo(); }
  return true;
}

/** Makes a project and leaves it open. If it cannot be stored it still works until the tab closes, with a warning. */
export async function createProject(p: Pick<Project, 'kind' | 'name' | 'thumb' | 'duration'>, w: Partial<Work> & { video?: File | null }): Promise<string> {
  const id = uid();
  await hold(id);
  Object.assign(app, { project: { id, updated: 0, ...p }, videoFile: w.video ?? null, duration: p.duration ?? 0, captions: w.captions ?? [], script: w.script ?? '', selected: w.captions?.[0]?.id ?? null });
  describe(app.project!);
  await guard('project', () => dbChange({ ['meta:' + id]: app.project, ['data:' + id]: work(), ...(w.video ? { ['video:' + id]: w.video } : {}) }));
  void navigator.storage?.persist?.();
  return id;
}

export async function openProject(id: string): Promise<'open' | 'missing' | 'busy'> {
  const p = await dbGet<Project>('meta:' + id);
  if (!p) return 'missing';
  if (!(await hold(id))) return 'busy';
  try {
    const [w, takes, video] = await Promise.all([dbGet<Work>('data:' + id), dbAll<Take>(`take:${id}:`), dbGet<File>('video:' + id)]);
    Object.assign(app, { project: p, stars: [], hearing: null, ...w, takes: takes.sort((a, b) => a.n - b.n), selected: w?.captions[0]?.id ?? null, videoFile: video ?? null });
  } catch (e) { letGo(); throw e; }
  return 'open';
}

/** Finishes any waiting save, then empties the page's copy. */
export async function closeProject() {
  if (timer) await saveNow();
  Object.assign(app, { project: null, videoFile: null, duration: 0, captions: [], takes: [], choices: {}, stars: [], hearing: null, script: '', selected: null, saveError: '' });
  unsaved.clear(); history.length = 0;
  letGo();
}

/** Earlier versions kept one voiceover and one script. Each becomes a project, all in one step so nothing is lost halfway. */
export async function upgrade() {
  const move = async () => {
    const old = (await dbKeys()).filter((k) => k === 'video' || k === 'project' || k === 'prompter' || /^take:[^:]+$/.test(k));
    if (!old.length) return;
    const put: Record<string, unknown> = {};
    const add = (p: Partial<Project>, w: Partial<Work>) => {
      const id = uid();
      put['meta:' + id] = { id, updated: Date.now(), ...p };
      put['data:' + id] = { captions: [], choices: {}, script: '', ...w };
      return id;
    };
    const script = await dbGet<string>('prompter');
    if (script) add({ kind: 'teleprompter', name: scriptName(script), opening: openingOf(script) }, { script });
    const video = await dbGet<File>('video'), w = await dbGet<{ captions: Caption[]; choices: Choices }>('project');
    const takes = old.filter((k) => k.startsWith('take:'));
    if (video || w?.captions.length || takes.length) {
      const id = add({ kind: 'voiceover', name: video ? plainName(video) : 'My voiceover', lines: w?.captions.length ?? 0, recorded: w?.captions.filter((c) => w.choices[c.id]).length ?? 0 }, w ?? {});
      if (video) put['video:' + id] = video;
      for (const k of takes) put[k.replace('take:', `take:${id}:`)] = await dbGet(k);
    }
    await dbChange(put, old);
  };
  await (navigator.locks ? navigator.locks.request('voicr-upgrade', move) : move());
}
