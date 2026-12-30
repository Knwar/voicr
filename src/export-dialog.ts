import { toSrt, toVtt } from './captions';
import { dialog, download, h } from './dom';
import { type Bubble, exportAudio, exportCamera, exportFace, exportLines, exportMp4 } from './export';
import type { Depth } from './files';
import { app, currentSegments, num, setSetting, syncSeconds, takeMap } from './project';
import { settingSelect } from './settings-panel';

const USUAL = ['video', 'voiceWav', 'srt'];
const PICKED = 'voiceover-prompter-exports';
const remembered = (): string[] => { try { const v = JSON.parse(localStorage.getItem(PICKED) ?? ''); if (Array.isArray(v)) return v; } catch { /* first visit */ } return ['video', 'voiceWav']; };

type Make = (o: { progress: (f: number) => void; signal: AbortSignal; writable?: FileSystemWritableFileStream }) => Promise<Blob | null>;
interface Item { id: string; label: string; hint: string; ok: boolean; files: () => { name: string; make: Make }[] }
type Pickers = { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle>; showDirectoryPicker?: (o: object) => Promise<FileSystemDirectoryHandle> };

/** Never overwrites a file that is already in the chosen folder. */
async function freshFile(dir: FileSystemDirectoryHandle, name: string): Promise<FileSystemFileHandle> {
  const dot = name.lastIndexOf('.');
  for (let i = 1; ; i++) {
    const n = i === 1 ? name : `${name.slice(0, dot)}-${i}${name.slice(dot)}`;
    try { await dir.getFileHandle(n); } catch (e) {
      if ((e as Error).name === 'NotFoundError') return dir.getFileHandle(n, { create: true });
      if ((e as Error).name !== 'TypeMismatchError') throw e;
    }
  }
}

export function exportDialog(base: string, bubble: () => Bubble, title = 'Export') {
  const segs = currentSegments(), takes = takeMap(), voice = segs.length > 0, text = app.captions.length > 0;
  const missing = app.captions.filter((c) => !app.choices[c.id]).length;
  const cams = [...new Set(segs.map((s) => s.takeId))].map((id) => takes.get(id)!).filter((t) => t.cam);
  const job = (original: boolean) => ({
    video: app.videoFile!, duration: app.duration, segs, takes, sync: syncSeconds(), kbps: num('aacKbps'),
    voiceGain: num('voiceGain') / 100, originalGain: original ? num('originalGain') / 100 : 0,
  });
  const withCam = h('input', { type: 'checkbox', checked: true });
  const depth = () => String(app.settings.wavDepth) as Depth;
  const film = (original: boolean): Make => (o) => exportMp4({ ...job(original), ...o, bubble: cams.length && withCam.checked ? bubble() : null });
  const sound = (original: boolean, type: 'wav' | 'm4a'): Make => (o) => exportAudio({ ...job(original), ...o }, type, depth());
  const plain = (s: () => string, type: string): Make => async () => new Blob([s()], { type });
  const one = (name: string, make: Make) => () => [{ name: base + name, make }];

  const groups: [string, Item[]][] = [
    ['Video', [
      { id: 'video', label: 'Video with voiceover (MP4)', hint: 'Your voice over the original sound', ok: voice, files: one('-voiceover.mp4', film(true)) },
      { id: 'videoVoice', label: 'Video with voice only (MP4)', hint: 'Original sound removed', ok: voice, files: one('-voice-only.mp4', film(false)) },
    ]],
    ['Audio', [
      { id: 'voiceWav', label: 'Voice (WAV)', hint: 'Best quality, for editing', ok: voice, files: one('-voice.wav', sound(false, 'wav')) },
      { id: 'voiceM4a', label: 'Voice (M4A)', hint: 'MP4 audio only, small file', ok: voice, files: one('-voice.m4a', sound(false, 'm4a')) },
      { id: 'mixWav', label: 'Voice and original sound (WAV)', hint: 'The full soundtrack', ok: voice, files: one('-mix.wav', sound(true, 'wav')) },
      { id: 'mixM4a', label: 'Voice and original sound (M4A)', hint: 'The full soundtrack, small file', ok: voice, files: one('-mix.m4a', sound(true, 'm4a')) },
      { id: 'lines', label: 'One WAV per line (ZIP)', hint: 'Numbered and named after each line', ok: voice && text, files: one('-lines.zip', (o) => exportLines({ ...job(false), ...o }, app.captions, app.choices, depth())) },
    ]],
    ['Camera', [
      { id: 'face', label: 'Full-screen camera video (MP4)', hint: 'Your face and voice in one file, as long as the main video. Black where nothing was filmed', ok: cams.length > 0,
        files: one('-camera.mp4', (o) => exportFace({ ...job(false), ...o, mirror: !!app.settings.camMirror })) },
      { id: 'camera', label: 'Camera recordings', hint: cams.length > 1 ? `${cams.length} separate files, one per take` : 'As recorded, with sound', ok: cams.length > 0, files: () => cams.map((t) => ({
        name: `${base}-camera-take-${t.n}-from-${Math.max(0, t.camStart!).toFixed(2)}s.mp4`, make: (o) => exportCamera(t.cam!, o) })) },
    ]],
    ['Text', [
      { id: 'srt', label: 'Captions (SRT)', hint: '', ok: text, files: one('.srt', plain(() => toSrt(app.captions), 'application/x-subrip')) },
      { id: 'vtt', label: 'Captions (VTT)', hint: '', ok: text, files: one('.vtt', plain(() => toVtt(app.captions), 'text/vtt')) },
      { id: 'script', label: 'Script (TXT)', hint: 'Text without timings', ok: text, files: one('-script.txt', plain(() => app.captions.map((c) => c.text.replace(/\s*\n\s*/g, ' ')).join('\n') + '\n', 'text/plain')) },
    ]],
  ];
  const before = remembered();
  const boxes = new Map<Item, HTMLInputElement>();
  const chosen = () => [...boxes].filter(([, b]) => b.checked && !b.disabled).map(([i]) => i);
  const refresh = () => { const n = chosen().length; go.disabled = !n; go.textContent = n > 1 ? `Export ${n} selected` : 'Export selected'; };
  const row = (it: Item) => {
    const b = h('input', { type: 'checkbox', disabled: !it.ok, checked: it.ok && before.includes(it.id), onchange: () => {
      const hidden = before.filter((id) => ![...boxes].some(([i, x]) => i.id === id && !x.disabled));
      try { localStorage.setItem(PICKED, JSON.stringify([...chosen().map((i) => i.id), ...hidden])); } catch { /* only forgets the choice */ }
      refresh();
    } });
    boxes.set(it, b);
    return h('label', { className: it.ok ? '' : 'off' }, b, h('span', {}, it.label, it.hint ? h('small', {}, it.hint) : null));
  };
  // The usual choices come first. The rest open with one click, or straight away if one was used last time.
  const usual = h('div', { className: 'usual' }, ...groups.flatMap(([, items]) => items).filter((i) => USUAL.includes(i.id)).map(row));
  const others = groups.map(([name, items]) => [name, items.filter((i) => !USUAL.includes(i.id))] as const);
  const rest = h('div', { className: 'exports' }, ...others.map(([name, items]) => h('div', {}, h('h3', {}, name), ...items.map(row))));

  const gain = (key: string, label: string, max: number) => {
    const o = h('output', {}, num(key) + '%');
    const i = h('input', { type: 'range', min: '0', max: String(max), value: String(num(key)), oninput: () => { setSetting(key, Number(i.value)); o.textContent = i.value + '%'; } });
    return h('label', { className: 'row' }, h('span', { className: 'lab' }, label), i, o);
  };
  const options = h('div', { className: 'options' }, gain('voiceGain', 'Voice', 300), gain('originalGain', 'Original sound', 100),
    settingSelect('wavDepth'), settingSelect('aacKbps'),
    cams.length ? h('label', { className: 'row' }, withCam, 'Add my camera picture to videos') : null);

  const list = h('fieldset', {}, usual, h('details', { open: chosen().some((i) => !USUAL.includes(i.id)) }, h('summary', {}, 'More formats and sound options'), rest, options));

  const bar = h('progress', { max: 1, value: 0, hidden: true, 'aria-label': 'Export progress' });
  const status = h('p', { role: 'status' });
  const go = h('button', { className: 'primary' }, 'Export selected');
  let running: AbortController | null = null;
  go.onclick = async () => {
    if (running) return running.abort();
    status.textContent = '';
    const files = chosen().flatMap((i) => i.files());
    const pickers = window as unknown as Pickers;
    let dir: FileSystemDirectoryHandle | undefined, single: FileSystemFileHandle | undefined;
    try {
      if (files.length > 1 && pickers.showDirectoryPicker) dir = await pickers.showDirectoryPicker({ mode: 'readwrite' });
      else if (files.length === 1 && pickers.showSaveFilePicker) single = await pickers.showSaveFilePicker({ suggestedName: files[0].name });
    } catch (e) { if ((e as Error).name === 'AbortError') return; }
    running = new AbortController();
    const { signal } = running;
    list.disabled = true; bar.hidden = false; go.textContent = 'Stop export';
    let saved = 0;
    const failed: string[] = [];
    for (const [i, f] of files.entries()) {
      if (signal.aborted) break;
      status.textContent = `Making ${f.name}, ${i + 1} of ${files.length}. Keep this tab open.`;
      bar.value = i / files.length;
      let handle: FileSystemFileHandle | undefined, writable: FileSystemWritableFileStream | undefined;
      try {
        handle = dir ? await freshFile(dir, f.name) : single;
        writable = await handle?.createWritable();
        const blob = await f.make({ writable, signal, progress: (p) => { bar.value = (i + Math.min(1, p)) / files.length; } });
        signal.throwIfAborted();
        if (blob && writable) { await writable.write(blob); await writable.close(); }
        else if (blob) download(blob, f.name);
        saved++;
      } catch (e) {
        await writable?.abort().catch(() => {});
        // Remove the empty file this export just created in the folder.
        if (dir && handle) await dir.removeEntry(handle.name).catch(() => {});
        if (!signal.aborted) failed.push(`${f.name} could not be made. ${(e as Error).message}`);
      }
    }
    status.textContent = [signal.aborted ? `Export stopped. ${saved} of ${files.length} files saved.` : saved ? `${saved} ${saved === 1 ? 'file' : 'files'} saved.` : '', ...failed].filter(Boolean).join(' ');
    running = null; list.disabled = false; bar.hidden = true; refresh();
  };
  refresh();
  const d = dialog(title, [
    !voice ? h('p', { className: 'fast' }, 'Record something first to export video or audio.') : missing ? h('p', { className: 'fast' }, `${missing} of ${app.captions.length} lines have no recording and will be silent.`) : null,
    list, bar, status, h('div', { className: 'row end' }, h('button', { onclick: () => d.close() }, 'Close'), go),
  ], () => running?.abort());
  d.classList.add('wide');
}

