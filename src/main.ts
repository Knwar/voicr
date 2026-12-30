import './style.css';
import { captionAt, formatTime, parseCaptions, splitScript, spreadLines, uid } from './captions';
import { confirmBox, dialog, h, menuButton, pickFile, toast, toastTray } from './dom';
import { type Bubble, bubbleRect } from './export';
import { exportDialog } from './export-dialog';
import { home } from './home';
import { linesPanel } from './lines';
import { CAPTION_TYPES, cannotPlay, findLength, isCaptions, isVideo, VIDEO_TYPES } from './media';
import { audio, beep, VoicePlayer } from './player';
import {
  addTake, app, closeProject, edit, emit, heardSegments, type Kind, loadSettings, nudge, num, on, openProject, patchProject, setSetting, setVideo, syncSeconds, takeMap, undo, upgrade,
} from './project';
import { CaptionBox, type Timing, viewAt } from './prompter';
import { deviceError, Recorder } from './recorder';
import { cssVars } from './settings';
import { keyLabel, loadSavedFonts, settingsPanel } from './settings-panel';
import { paintHeard } from './takes';
import { teleprompter } from './teleprompter';
import { timeline } from './timeline';
import { cameraDialog, feedName, feedOf } from './camera';
import { assignTake, camTime, hearRange, lineRange, slots, takeEnd } from './voice';

loadSettings();

// ---------- Elements ----------
const video = h('video', { playsInline: true, preload: 'auto' });
const camView = h('video', { playsInline: true, muted: true });
const bubble = h('div', { className: 'bubble', hidden: true }, camView);
const frame = h('div', { className: 'frame' }, video, bubble);
const box = new CaptionBox();
const empty = h('div', { className: 'empty' });
const hudText = h('span');
const hudStop = h('button', { className: 'rec' });
const hud = h('div', { className: 'hud' }, hudText, hudStop, h('button', { onclick: () => setReading(false), className: 'exit' }, 'Close reading view'));
const stage = h('div', { className: 'stage' }, frame, box.el, empty, hud);
const tl = timeline(video);
const rec = new Recorder(video);
const voice = new VoicePlayer(video);

const playBtn = h('button', { onclick: () => togglePlay() }, 'Play');
const clock = h('output', { className: 'clock' }, '00:00.000');
const recBtn = h('button', { className: 'rec', onclick: () => toggleRecord() }, 'Record from here');
const micSel = h('select', { 'aria-label': 'Microphone' });
const camSel = h('select', { 'aria-label': 'Camera' });
const camBtn = h('button', { hidden: true, title: 'Camera quality', onclick: () => { if (idle()) camPopup = cameraDialog(rec, () => { camPopup = null; }); } });
let camPopup: { draw: () => void } | null = null;
const meter = h('div', { className: 'meter', role: 'img', 'aria-label': 'Microphone level' }, h('i'));
const transport = h('div', { className: 'transport' }, playBtn, recBtn, clock, h('span', { className: 'grow' }), micSel, meter, camSel, camBtn);

const undoBtn = h('button', { onclick: () => doUndo() }, 'Undo');
const lines = linesPanel({
  play: (c) => playRange(c.start, c.end), retake: (id) => record(id), now: () => video.currentTime,
  importCaptions: () => openCaptions(), script: () => scriptDialog(),
  hear: (line, takes) => hear(line, takes), stop: () => { if (app.hearing) video.pause(); },
});
const settings = settingsPanel(() => showSettings(false));
const panel = h('aside', { className: 'panel' }, lines, settings);
const setBtn = h('button', { onclick: () => showSettings(!!settings.hidden) }, 'Settings');
type View = 'home' | Kind;
let view: View = 'home';
/** The side panel holds the lines of a voiceover. On the other screens it only appears for the settings. */
function showSettings(open: boolean) {
  settings.hidden = !open; lines.hidden = open;
  panel.hidden = !open && view !== 'voiceover';
  setBtn.setAttribute('aria-pressed', String(open));
}

const teleMic = h('select', { 'aria-label': 'Microphone' });
const tele = teleprompter({ rec, startMic: () => startMic(), micSelect: teleMic, float: () => void toggleFloat(), reading: (x) => setReading(x) });
const start = home((id) => { location.hash = id; });

const modes = (['voiceover', 'teleprompter'] as Kind[]).map((k) => h('a', { href: '#' + k }, k === 'voiceover' ? 'Voiceover' : 'Teleprompter'));
const nameBox = h('input', { type: 'text', className: 'name', maxLength: 80, dir: 'auto', 'aria-label': 'Project name', onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') nameBox.blur(); } });
nameBox.onchange = () => {
  const p = app.project!, name = nameBox.value.trim();
  if (name) void patchProject(p.id, { name, named: true }).catch(() => toast('The new name could not be saved.', 'error'));
  else nameBox.value = p.name;
  status();
};
const more = menuButton('More', () => [
  [app.duration ? 'Change video' : 'Open video', openVideo], [app.captions.length ? 'Replace captions' : 'Open captions', () => openCaptions()], ['Paste a script', scriptDialog],
  [rec.cam ? 'Turn camera off' : 'Record my camera too', () => void setCam(!rec.cam)],
  [floating ? 'Close floating captions' : 'Float captions', () => toggleFloat()], ['Reading view', () => setReading(true)],
]);
const banner = h('div', { className: 'banner', role: 'alert', hidden: true });
document.querySelector('#app')!.append(
  h('header', {},
    h('div', { className: 'at-home' }, h('h1', {}, 'Voicr'), h('nav', { className: 'modes', 'aria-label': 'Mode' }, ...modes)),
    h('div', { className: 'in-project' }, h('button', { onclick: () => { location.hash = view; } }, h('span', { 'aria-hidden': 'true' }, '‹ '), 'Projects'), nameBox),
    h('span', { className: 'grow' }), h('div', { className: 'in-voiceover' }, undoBtn, more), setBtn,
    h('div', { className: 'in-voiceover' }, h('button', { className: 'primary', onclick: () => openExport() }, 'Export'))),
  banner, h('main', {}, start.el, h('div', { className: 'work' }, stage, transport, tl.el, tele.el), panel), toastTray);

// ---------- Appearance ----------
let floating: Window | null = null;
const floatBox = new CaptionBox();
function applyLook() {
  const vars = cssVars(app.settings);
  for (const root of [document.documentElement, floating?.document.documentElement]) if (root) for (const [k, v] of vars) root.style.setProperty(k, v);
  const s = app.settings;
  document.body.dataset.side = String(s.panelSide);
  tele.view.classList.toggle('no-mark', !s.teleMark);
  for (const b of [box, floatBox]) (b.el.firstChild as HTMLElement).style.transform = `scale(${s.mirrorX ? -1 : 1}, ${s.mirrorY ? -1 : 1})`;
  (tele.view.firstChild as HTMLElement).style.transform = `scale(${s.mirrorX ? -1 : 1}, ${s.mirrorY ? -1 : 1})`;
  box.el.style.left = s.capX + '%'; box.el.style.top = s.capY + '%';
  box.el.style.transform = `translate(-${s.capX}%, -${s.capY}%)`;
  layout(); volume(); tl.refresh();
}
function layout() {
  const W = stage.clientWidth, H = stage.clientHeight;
  // While editing, captions shrink with the stage so they look as they will in the reading view.
  stage.style.setProperty('--cap-scale', String(app.reading ? 1 : Math.min(1, W / innerWidth)));
  const a = video.videoWidth / video.videoHeight || 16 / 9;
  const k = app.reading ? num('videoScale') / 100 : 1;
  const w = Math.min(W * k, H * k * a);
  frame.style.width = w + 'px'; frame.style.height = w / a + 'px';
  const s = app.settings, camA = camView.videoWidth / camView.videoHeight || 16 / 9;
  const r = bubbleRect(bubbleSettings(), w, w / a, camA);
  Object.assign(bubble.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px', borderRadius: s.camShape === 'circle' ? '50%' : s.camShape === 'rounded' ? r.w * 0.08 + 'px' : '0' });
  bubble.style.setProperty('--b', (num('camBorder') / 100) * w + 'px');
  camView.style.transform = s.camMirror ? 'scaleX(-1)' : '';
}
const bubbleSettings = (): Bubble => ({ shape: String(app.settings.camShape), size: num('camSize'), x: num('camX'), y: num('camY'), mirror: !!app.settings.camMirror, border: num('camBorder'), borderColor: String(cssVars(app.settings).find(([k]) => k === '--cam-border')![1]) });
function volume() {
  const live = app.mode === 'recording' || app.mode === 'countdown';
  const v = (live ? num('monitor') : app.takes.length ? num('originalGain') : 100) / 100;
  video.volume = v; video.muted = v === 0;
}
new ResizeObserver(layout).observe(stage);
camView.addEventListener('loadedmetadata', layout);

// Drag the captions anywhere on the stage.
box.el.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const s = stage.getBoundingClientRect(), b = box.el.getBoundingClientRect();
  const dx = e.clientX - b.left, dy = e.clientY - b.top;
  box.el.setPointerCapture(e.pointerId);
  const pct = (v: number, room: number) => (room > 1 ? Math.round(Math.max(0, Math.min(1, v / room)) * 200) / 2 : 50);
  const move = (m: PointerEvent) => {
    app.settings = { ...app.settings, capX: pct(m.clientX - dx - s.left, s.width - b.width), capY: pct(m.clientY - dy - s.top, s.height - b.height) };
    emit('settings');
  };
  box.el.addEventListener('pointermove', move);
  box.el.addEventListener('lostpointercapture', () => { box.el.removeEventListener('pointermove', move); setSetting('capX', app.settings.capX); }, { once: true });
});

function setReading(onOff: boolean) {
  if (!onOff && app.mode !== 'edit') return stopAll();
  app.reading = onOff;
  document.body.classList.toggle('reading', onOff);
  if (!onOff && document.fullscreenElement) void document.exitFullscreen();
  layout();
}

// ---------- Floating window ----------
async function toggleFloat() {
  if (floating) return floating.close();
  const api = (window as unknown as { documentPictureInPicture?: { requestWindow(o: object): Promise<Window> } }).documentPictureInPicture;
  if (!api) return toast('This browser has no floating windows. Chrome and Edge do. The reading view works everywhere.', 'error');
  try {
    const w = await api.requestWindow(tele.open ? { width: 760, height: 380 } : { width: 760, height: 220 });
    for (const sheet of document.styleSheets) w.document.head.append(h('style', {}, [...sheet.cssRules].map((r) => r.cssText).join('\n')));
    document.fonts.forEach((f) => { try { w.document.fonts.add(f); } catch { /* falls back to the next font */ } });
    w.document.body.className = 'float';
    const script = tele.open;
    w.document.body.append(script ? tele.view : floatBox.el);
    if (script) tele.floated(true);
    w.document.title = script ? 'Script' : 'Captions';
    w.addEventListener('pagehide', () => { floating = null; if (script) tele.floated(false); });
    w.document.addEventListener('keydown', onKey);
    floating = w;
    applyLook();
  } catch { toast('The floating window could not open. Try the button again.', 'error'); }
}

// ---------- Files ----------
const baseName = () => app.project!.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'voiceover';
let videoUrl = '';
async function loadVideo(file: File, save = true): Promise<boolean> {
  const url = URL.createObjectURL(file);
  const old = videoUrl;
  const probe = (src: string) => new Promise<boolean>((ok) => {
    const done = (v: boolean) => { video.removeEventListener('loadedmetadata', good); video.removeEventListener('error', bad); ok(v); };
    const good = () => done(true), bad = () => done(false);
    video.addEventListener('loadedmetadata', good); video.addEventListener('error', bad);
    video.src = src;
  });
  if (!(await probe(url)) || !video.videoWidth) {
    URL.revokeObjectURL(url);
    if (old) await probe(old); else { video.removeAttribute('src'); video.load(); }
    toast(cannotPlay(file), 'error');
    return false;
  }
  await findLength(video);
  if (old) URL.revokeObjectURL(old);
  videoUrl = url;
  app.duration = video.duration;
  app.videoFile = file;
  if (save) await setVideo(file);
  emit('video');
  return true;
}
async function openVideo() { const f = await pickFile(VIDEO_TYPES); if (f && idle()) await loadVideo(f); }
async function openCaptions(file?: File) {
  const f = file ?? (await pickFile(CAPTION_TYPES));
  if (!f || !idle()) return;
  const caps = parseCaptions(await f.text());
  if (!caps.length) return toast(`No timed captions were found in ${f.name}. Use an SRT or VTT file, or Paste script for plain text.`, 'error');
  if (app.captions.length && !(await confirmBox('Replace the captions?', `The ${app.captions.length} current lines are replaced by ${caps.length} from ${f.name}. Undo brings them back.`, 'Replace'))) return;
  edit(() => { app.captions = caps; app.selected = caps[0].id; app.choices = reuse(); });
  toast(`${caps.length} lines added.`);
}
/** Continuous takes still fit when captions are replaced; line retakes do not. */
const reuse = () => app.takes.filter((t) => !t.lineId).reduce((c, t) => assignTake(t, app.captions, c), {});
const idle = () => { if (app.mode === 'edit') return true; toast('Stop recording first.', 'error'); return false; };
addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
addEventListener('drop', async (e) => {
  if (!e.dataTransfer?.files.length) return;
  e.preventDefault();
  const files = [...e.dataTransfer.files];
  if (view === 'home') return start.drop(files);
  if (view !== 'voiceover' || !idle()) return;
  for (const f of files) {
    if (isCaptions(f)) await openCaptions(f);
    else if (isVideo(f)) await loadVideo(f);
    else toast(`${f.name} is not a video or a caption file.`, 'error');
  }
});

// ---------- Playback ----------
let playUntil = Infinity;
const needVideo = () => { if (app.duration) return true; toast('Open a video first.', 'error'); return false; };
async function play() {
  audio();
  try { await video.play(); } catch (e) { if ((e as Error).name !== 'AbortError') toast('The video could not play. Try again.', 'error'); }
}
function togglePlay() {
  if (app.mode === 'recording' || app.mode === 'countdown') return void finishRecording();
  if (!needVideo()) return;
  playUntil = Infinity; waiting = [];
  if (video.paused) void play(); else video.pause();
}
function playRange(a: number, b: number) {
  if (app.mode !== 'edit' || !needVideo()) return;
  endHearing();
  video.currentTime = a; playUntil = b; void play();
}
let waiting: string[] = []; // takes still to be heard
function hear(line: string, ids: string[], all = ids.length > 1) {
  if (app.mode !== 'edit' || !needVideo()) return;
  const take = app.takes.find((t) => t.id === ids[0]);
  const r = take && (hearRange(app.captions, line, app.duration, take, syncSeconds()) ?? lineRange(app.captions, line, app.duration));
  if (!r) return toast('This line starts after the video ends, so its takes cannot be played. Move it earlier first.', 'error');
  waiting = ids.slice(1);
  app.hearing = { line, take: take.id, all };
  video.currentTime = r.from; playUntil = r.to;
  emit('hearing');
  void play();
}
function endHearing() {
  waiting = [];
  if (app.hearing) { app.hearing = null; emit('hearing'); }
}
const hearNext = () => { waiting = waiting.filter((id) => app.takes.some((t) => t.id === id)); if (!waiting.length || !app.hearing) return false; hear(app.hearing.line, waiting, true); return true; };
video.addEventListener('pause', () => { if (video.paused && !(video.ended && hearNext())) endHearing(); });

// ---------- Recording ----------
let run = 0; // changes whenever a recording is started or cancelled
let count = 0;
let recLine: string | undefined;
let recStart = 0;
let stopAt = Infinity;
let wasReading = false;
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const setMode = (m: typeof app.mode) => { app.mode = m; document.body.dataset.mode = m; volume(); emit('mode'); };

async function seekTo(t: number) {
  if (Math.abs(video.currentTime - t) < 0.001 && !video.seeking) return;
  await new Promise<void>((ok) => { video.addEventListener('seeked', () => ok(), { once: true }); video.currentTime = t; });
}
function toggleRecord() {
  if (app.mode === 'recording' || app.mode === 'countdown') void finishRecording();
  else if (app.mode === 'edit') void record();
}
async function record(lineId?: string) {
  if (app.mode !== 'edit' || !needVideo()) return;
  const me = ++run;
  if (app.settings.fullscreen) document.documentElement.requestFullscreen?.().catch(() => {});
  video.pause();
  if (!rec.mic && !(await startMic())) { if (document.fullscreenElement) void document.exitFullscreen(); return; }
  if (me !== run) return;
  recLine = lineId; stopAt = Infinity; recStart = video.currentTime >= app.duration - 0.05 ? 0 : video.currentTime;
  if (lineId) {
    const s = slots(app.captions, app.duration).find((x) => x.id === lineId);
    const c = app.captions.find((x) => x.id === lineId);
    if (!s || !c) return;
    if (c.start >= app.duration) return toast('This line starts after the video ends. Move it earlier first.', 'error');
    recStart = Math.max(0, Math.min(s.from, c.start) - num('preroll'));
    // Long gaps after a line do not need to be sat through.
    stopAt = Math.min(app.duration, Math.min(s.to, c.end + 1.5) + num('postroll'));
  }
  wasReading = app.reading;
  setMode('countdown');
  if (app.settings.focusOnRecord) setReading(true);
  await seekTo(recStart);
  for (count = num('countdown'); count > 0; count--) {
    if (app.settings.beep) beep(count === 1);
    await wait(1000);
    if (me !== run) return;
  }
  if (me !== run) return;
  if (!rec.mic) { cancelRecording(); return; }
  setMode('recording');
  try { rec.begin(); await video.play(); } catch (e) { cancelRecording(); toast(`Recording could not start. ${(e as Error).message}`, 'error'); }
}
function cancelRecording() {
  run++; count = 0;
  void rec.finish();
  setMode('edit'); setReading(wasReading);
}
let finishing: Promise<void> | null = null;
function finishRecording(): Promise<void> | void {
  if (app.mode === 'countdown') return cancelRecording();
  if (app.mode === 'recording') finishing ??= keepRecording().finally(() => { finishing = null; });
  return finishing ?? undefined;
}
async function keepRecording() {
  run++;
  const line = recLine;
  const take = await rec.finish(line).catch(() => null);
  video.pause();
  setMode('edit'); setReading(wasReading);
  if (!take) return toast('That was too short to keep. Nothing was saved.', 'error');
  await addTake(take, assignTake(take, app.captions, app.choices));
  const c = line ? app.captions.find((x) => x.id === line) : app.captions.find((x) => x.end > recStart);
  if (c) { app.selected = c.id; emit('selection'); }
  video.currentTime = c && line ? c.start : recStart;
  toast(take.warning ? `Take ${take.n} saved. ${take.warning}` : `Take ${take.n} saved.`, take.warning ? 'error' : 'info', ['Play it', () => playRange(c && line ? c.start : recStart, takeEnd(take))]);
  const after = app.settings.afterRecord;
  const complete = app.captions.length ? app.captions.every((x) => app.choices[x.id]) : takeEnd(take) >= app.duration - 0.5;
  if (after === 'always' || (after === 'full' && !line && complete)) openExport(`Take ${take.n} saved. What would you like to export?`);
}
function stopAll() {
  if (app.mode === 'timing') endTiming();
  else if (app.mode !== 'edit') void finishRecording();
  else if (app.reading) setReading(false);
  else video.pause();
}
video.addEventListener('pause', () => { if (app.mode === 'recording') void finishRecording(); });
video.addEventListener('ended', () => { if (app.mode === 'timing') endTiming(); });
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && app.mode !== 'edit') stopAll(); });
hudStop.onclick = () => (app.mode === 'edit' ? record() : stopAll());
addEventListener('beforeunload', (e) => { if (app.mode === 'recording' || (app.saveError && app.takes.length)) e.preventDefault(); });

// ---------- Microphone and camera ----------
async function listDevices() {
  const all = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? [];
  const fill = (sel: HTMLSelectElement, kind: string, name: string, open: boolean, id: string) => {
    const found = all.filter((d) => d.kind === kind && d.deviceId);
    const list = found.length ? found.map((d, i) => [d.deviceId, d.label || `${name} ${i + 1}`]) : [['default', `Turn on ${name.toLowerCase()}`]];
    sel.replaceChildren(h('option', { value: '' }, `${name} off`), ...list.map(([value, label]) => h('option', { value }, label)));
    sel.value = open ? id : '';
    if (open && !sel.value) sel.selectedIndex = 1;
  };
  for (const s of [micSel, teleMic]) fill(s, 'audioinput', 'Microphone', !!rec.mic, rec.micId);
  fill(camSel, 'videoinput', 'Camera', !!rec.cam, rec.camId);
  camSel.hidden = camBtn.hidden = !rec.cam;
  if (rec.cam) camBtn.textContent = feedName(feedOf(rec.cam));
  camPopup?.draw();
}
const secure = (what: string) => { if (navigator.mediaDevices) return true; toast(`The ${what} only works when this page is opened from https or localhost.`, 'error'); return false; };
async function startMic() {
  if (!secure('microphone')) return false;
  try {
    await rec.openMic();
    if (!app.project) { rec.closeMic(); return false; } // the project was closed while Chrome asked for permission
    return true;
  } catch (e) { toast(deviceError(e, 'microphone'), 'error'); return false; } finally { await listDevices(); }
}
for (const s of [micSel, teleMic]) s.onchange = async () => {
  if (!idle()) return listDevices();
  if (!s.value) { rec.closeMic(); return listDevices(); }
  rec.micId = s.value === 'default' ? '' : s.value; await startMic();
};
async function setCam(onOff: boolean) {
  if (idle()) {
    if (!onOff) rec.closeCam();
    else if (secure('camera')) try { await rec.openCam(); if (!app.project) rec.closeCam(); } catch (e) { toast(deviceError(e, 'camera'), 'error'); }
  }
  await listDevices();
}
camSel.onchange = () => { if (camSel.value && idle()) rec.camId = camSel.value === 'default' ? '' : camSel.value; void setCam(!!camSel.value); };
rec.onLost = (what) => { toast(`The ${what} was disconnected.`, 'error'); if (what === 'microphone' && app.mode !== 'edit') void finishRecording(); void listDevices(); };
navigator.mediaDevices?.addEventListener('devicechange', listDevices);
let micOpts = '';
const micKey = () => ['echo', 'noise', 'agc'].map((k) => app.settings[k]).join();
micOpts = micKey();
const camKey = () => `${app.settings.camRes} ${app.settings.camFps}`;
let camOpts = camKey();

// Shows the live camera, or the camera recording that belongs to the current moment.
let camSrc: string | MediaStream | null = null;
const camUrls = new Map<string, string>();
function updateBubble(t: number) {
  const recording = app.mode === 'recording' || app.mode === 'countdown';
  const seg = recording ? undefined : bubbleSegs.find((s) => s.from <= t && t < s.to);
  const take = seg && bubbleTakes.get(seg.takeId);
  const at = camTime(take, t, syncSeconds());
  let src: string | MediaStream | null = null;
  if (take?.cam && at !== null) {
    if (!camUrls.has(take.id)) camUrls.set(take.id, URL.createObjectURL(take.cam));
    src = camUrls.get(take.id)!;
  } else if (rec.cam && app.duration && (recording ? app.settings.camWhileRecording : video.paused)) src = rec.cam;
  if (src !== camSrc) {
    camSrc = src;
    camView.srcObject = src instanceof MediaStream ? src : null;
    if (typeof src === 'string') camView.src = src; else if (!src) camView.removeAttribute('src');
    if (src instanceof MediaStream) void camView.play().catch(() => {});
  }
  bubble.hidden = !src;
  if (typeof src === 'string' && at !== null && camView.readyState >= 1 && !camView.seeking) {
    if (Math.abs(camView.currentTime - at) > (video.paused ? 0.04 : 0.15)) camView.currentTime = at;
    if (video.paused !== camView.paused) { if (video.paused) camView.pause(); else void camView.play().catch(() => {}); }
  }
}
let bubbleSegs = heardSegments();
let bubbleTakes = takeMap();

// ---------- Script and timing ----------
let timing: Timing | null = null;
let timed: { start: number; end: number; text: string }[] = [];
function scriptDialog() {
  if (!idle() || !needVideo()) return;
  const text = h('textarea', { rows: 10, dir: 'auto', placeholder: 'Paste your script here', 'aria-label': 'Script' });
  const by = h('select', { 'aria-label': 'Split the script by' }, h('option', { value: 'sentence' }, 'One line per sentence'), h('option', { value: 'line' }, 'One line per line break'));
  const get = () => { const l = splitScript(text.value, by.value as 'line' | 'sentence'); if (!l.length) { text.focus(); toast('Paste some text first.', 'error'); } return l; };
  const d = dialog('Paste a script', [text, by,
    h('p', { className: 'muted' }, `Spread it evenly gives every line a slot based on its length. To time it yourself, the video plays and you press ${keyLabel(String(app.settings.kTap))} as each line should start, or ${keyLabel(String(app.settings.kTapEnd))} to end a line and leave a gap.`),
    app.captions.length ? h('p', { className: 'muted' }, 'This replaces the current lines. Undo brings them back.') : null,
    h('div', { className: 'row end' }, h('button', { onclick: () => d.close() }, 'Cancel'),
      h('button', { onclick: () => { const l = get(); if (!l.length) return; d.close(); edit(() => { app.captions = spreadLines(l, app.duration); app.choices = reuse(); }); } }, 'Spread it evenly'),
      h('button', { className: 'primary', onclick: async () => {
        const l = get(); if (!l.length) return;
        d.close(); timing = { lines: l, index: -1, open: false }; timed = [];
        setMode('timing'); setReading(true); await seekTo(0); await play();
      } }, 'Time it myself'))]);
}
function tap(startNext: boolean) {
  if (!timing) return;
  const t = video.currentTime;
  if (timing.open) { timed.at(-1)!.end = Math.max(t, timed.at(-1)!.start + 0.1); timing.open = false; }
  if (timing.index + 1 >= timing.lines.length) return endTiming();
  if (startNext) { timing.index++; timing.open = true; timed.push({ start: t, end: t, text: timing.lines[timing.index] }); }
}
function endTiming() {
  if (!timing) return;
  const { lines: all, open } = timing;
  const t = video.currentTime;
  timing = null;
  video.pause();
  if (open) timed.at(-1)!.end = Math.max(t, timed.at(-1)!.start + 0.5);
  setMode('edit'); setReading(false);
  if (!timed.length) return toast('No lines were timed, so nothing changed.');
  const from = timed.at(-1)!.end, rest = all.slice(timed.length);
  const tail = spreadLines(rest, Math.max(app.duration - from, rest.length * 0.5)).map((c) => ({ ...c, start: c.start + from, end: c.end + from }));
  edit(() => { app.captions = [...timed.map((c) => ({ id: uid(), ...c })), ...tail]; app.choices = reuse(); });
  toast(rest.length ? `${timed.length} lines timed. The other ${rest.length} were spread over the time left.` : `All ${timed.length} lines timed.`);
}

// ---------- Export ----------
function openExport(title?: string) {
  if (!idle() || !needVideo() || document.querySelector('dialog[open]')) return;
  video.pause();
  exportDialog(baseName(), bubbleSettings, title);
}

// ---------- Keyboard ----------
function doUndo() { if (idle() && !undo()) toast('Nothing to undo.'); }
function step(dir: number) {
  if (!app.captions.length || app.mode !== 'edit') return;
  const i = app.captions.findIndex((c) => c.id === app.selected);
  const c = app.captions[Math.max(0, Math.min(app.captions.length - 1, i + dir))];
  app.selected = c.id; video.currentTime = c.start; emit('selection');
}
function onKey(e: KeyboardEvent) {
  if (view === 'home') return;
  if (document.querySelector('dialog[open]')) return;
  const el = e.target as HTMLElement;
  const field = /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && !['checkbox'].includes((el as HTMLInputElement).type);
  if (e.key === 'Escape') { if (field) el.blur(); else if (tele.open) { if (app.reading) setReading(false); else tele.stop(); } else stopAll(); return; }
  if (field && app.mode === 'edit') return;
  if (!tele.open && (e.metaKey || e.ctrlKey) && e.code === 'KeyZ' && !e.shiftKey) { e.preventDefault(); return doUndo(); }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (/^(BUTTON|SUMMARY)$/.test(el.tagName) && (e.code === 'Space' || e.code === 'Enter')) return;
  if (el === tl.el && e.code.startsWith('Arrow')) return;
  const acts: Record<string, () => void> = {
    kPlay: togglePlay, kRecord: toggleRecord, kRetake: () => { if (app.selected) void record(app.selected); },
    kPrev: () => step(-1), kNext: () => step(1), kFocus: () => setReading(!app.reading), kFloat: () => void toggleFloat(),
    kBigger: () => nudge('capSize', 2), kSmaller: () => nudge('capSize', -2), kTap: () => tap(true), kTapEnd: () => tap(false),
  };
  if (tele.open) {
    Object.assign(acts, { kPlay: tele.toggle, kPrev: () => tele.line(-1), kNext: () => tele.line(1), kSlower: () => nudge('teleSpeed', -5), kFaster: () => nudge('teleSpeed', 5) });
    for (const x of ['kRecord', 'kRetake', 'kTap', 'kTapEnd']) delete acts[x];
  }
  const k = Object.keys(acts).find((x) => app.settings[x] === e.code);
  if (!k || (e.repeat && !['kPrev', 'kNext', 'kBigger', 'kSmaller', 'kSlower', 'kFaster'].includes(k))) return;
  e.preventDefault(); acts[k]();
}
document.addEventListener('keydown', onKey);
// After a mouse click, hand the keyboard back to the shortcuts.
document.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button'); if (b && e.detail > 0 && !b.classList.contains('key')) b.blur(); });
tl.el.addEventListener('pick', (e) => { app.selected = (e as CustomEvent<string>).detail; emit('selection'); });

// ---------- Refresh ----------
function status() {
  const has = !!app.duration, live = app.mode === 'recording' || app.mode === 'countdown';
  document.body.classList.toggle('no-video', !has);
  empty.hidden = has;
  if (!has) empty.replaceChildren(
    h('p', {}, app.captions.length || app.takes.length ? 'Open the video for this project again to carry on.' : 'Open a video, or drop one here with its SRT or VTT captions.'),
    h('button', { className: 'primary', onclick: openVideo }, 'Open video'), h('p', { className: 'muted' }, 'Files stay on this computer. Nothing is uploaded.'));
  recBtn.disabled = playBtn.disabled = !has;
  hudStop.textContent = app.mode === 'countdown' ? 'Cancel' : live ? 'Stop recording' : app.mode === 'timing' ? 'Finish timing' : 'Record';
  if (app.project && document.activeElement !== nameBox) nameBox.value = app.project.name;
  document.title = live ? 'Recording: Voicr' : app.project ? `${app.project.name} | Voicr` : 'Voicr';
}
on((t) => {
  if (t === 'settings') { applyLook(); if (micKey() !== micOpts) { micOpts = micKey(); if (rec.mic && app.mode === 'edit') void startMic(); } if (camKey() !== camOpts) { camOpts = camKey(); if (rec.cam || camPopup) void setCam(true); } camPopup?.draw(); }
  if (t === 'captions' || t === 'takes' || t === 'video' || t === 'settings' || t === 'hearing') { bubbleSegs = heardSegments(); bubbleTakes = takeMap(); if (!video.paused && !video.seeking) voice.start(); }
  if (t === 'takes') { volume(); for (const [id, url] of camUrls) if (!bubbleTakes.has(id)) { URL.revokeObjectURL(url); camUrls.delete(id); } }
  if (t === 'video') layout();
  if (t === 'save') { banner.hidden = !app.saveError; banner.textContent = app.saveError; }
  if (t !== 'settings' && t !== 'text' && t !== 'selection') status();
});

let peak = 0;
let lastClock = '';
function tick() {
  const t = video.currentTime;
  rec.tick();
  if (app.mode === 'recording' && t >= stopAt) void finishRecording();
  if (app.mode === 'edit' && !video.paused) {
    if (t >= playUntil) { playUntil = Infinity; if (!hearNext()) video.pause(); }
    const i = captionAt(app.captions, t);
    if (!app.hearing && i >= 0 && app.captions[i].id !== app.selected && !lines.contains(document.activeElement)) { app.selected = app.captions[i].id; emit('selection'); }
  }
}
function paint() {
  tick();
  const t = video.currentTime;
  const v = viewAt(t, timing, count);
  box.render(v);
  if (floating) floatBox.render(v);
  tele.render();
  updateBubble(t);
  paintHeard(t);
  if (!app.reading) tl.draw();
  const c = `${formatTime(t)} / ${formatTime(app.duration)}`;
  const record = app.mode === 'countdown' ? 'Cancel' : app.mode === 'recording' ? 'Stop recording' : t > 0.05 && t < app.duration - 0.05 ? 'Record from here' : 'Record';
  if (recBtn.textContent !== record) recBtn.textContent = record;
  if (c !== lastClock) { clock.textContent = lastClock = c; playBtn.textContent = video.paused ? 'Play' : 'Pause'; }
  if (rec.mic) {
    peak = Math.max(rec.level(), peak * 0.93);
    (meter.firstChild as HTMLElement).style.transform = `scaleX(${Math.min(1, Math.sqrt(peak))})`;
    meter.classList.toggle('hot', peak > 0.98);
  } else (meter.firstChild as HTMLElement).style.transform = 'scaleX(0)';
  hudText.textContent = app.mode === 'recording' ? `Recording ${formatTime(Math.max(0, t - recStart)).slice(0, -4)}${peak > 0.98 ? ' Too loud' : rec.mic && peak < 0.004 ? ' No sound from mic' : ''}`
    : app.mode === 'timing' ? `${keyLabel(String(app.settings.kTap))} starts a line, ${keyLabel(String(app.settings.kTapEnd))} ends it` : '';
}
for (const e of ['play', 'pause']) video.addEventListener(e, () => { playBtn.textContent = video.paused ? 'Play' : 'Pause'; });
// The floating window keeps painting while this tab is hidden. The timer covers hidden tabs and hands over between windows.
let lastPaint = 0;
let frameId = 0;
function loop() {
  const me = ++frameId;
  lastPaint = performance.now();
  paint();
  (floating ?? window).requestAnimationFrame(() => { if (me === frameId) loop(); });
}
setInterval(() => { if (performance.now() - lastPaint > 200) loop(); }, 100);

// ---------- Moving between screens ----------
// The address holds the screen or the project, so Back, Forward and reload all work.
let entered = '';
function show(v: View) {
  view = v;
  document.body.dataset.view = v;
  start.el.hidden = v !== 'home';
  if (v === 'teleprompter') tele.show(); else tele.hide();
  showSettings(false);
  status(); layout();
}
/** Keeps whatever is in progress, then puts the open project away. */
async function leave() {
  if (!app.project) return;
  if (app.mode === 'timing') endTiming(); else await finishRecording();
  run++;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  toastTray.replaceChildren(); // their buttons belong to the project being closed
  floating?.close(); setReading(false); video.pause(); tele.stop();
  rec.closeMic(); rec.closeCam();
  await closeProject();
  entered = '';
  if (videoUrl) URL.revokeObjectURL(videoUrl);
  videoUrl = ''; video.removeAttribute('src'); video.load();
  announce();
  await listDevices();
}
const announce = () => { for (const t of ['project', 'save', 'video', 'captions', 'takes'] as const) emit(t); };
async function go() {
  const to = location.hash.slice(1);
  if (app.project?.id !== to) await leave();
  if (!to || to === 'voiceover' || to === 'teleprompter') {
    const kind = to || 'voiceover';
    modes.forEach((a) => { if (a.hash === '#' + kind) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    show('home');
    return start.show(kind as Kind);
  }
  if (entered === to) return;
  const found = app.project ? 'open' : await openProject(to);
  if (found !== 'open') {
    toast(found === 'busy' ? 'This project is already open in another tab.' : 'That project is no longer in this browser.', 'error');
    return location.replace('#voiceover');
  }
  entered = to;
  if (app.videoFile) await loadVideo(app.videoFile, false);
  announce();
  show(app.project!.kind);
}
let going = Promise.resolve();
const route = () => (going = going.then(go).catch((e: Error) => toast(`That could not be opened. ${e.message}`, 'error')));
addEventListener('hashchange', route);
// Another tab may have changed the list.
document.addEventListener('visibilitychange', () => { if (!document.hidden && view === 'home') void start.render(); });

async function begin() {
  applyLook(); show('home');
  void loadSavedFonts().then(applyLook);
  void listDevices();
  await upgrade().catch(() => toast('Your earlier work is safe, but could not be turned into a project. Free up some disk space and reload.', 'error'));
  await route();
  document.body.dataset.ready = 'yes';
}
loop();
void begin();
