import { dbDelete, dbGet, dbKeys, dbSet } from './db';
import { download, h, pickFile, toast } from './dom';
import { app, on, replaceSettings, setSetting } from './project';
import { BASICS, contrast, DEFAULTS, type Field, FIELDS, FONTS, GROUPS, type Group, resolve, sanitize, type Settings, THEMES } from './settings';

const LOOKS = 'voiceover-prompter-looks';
type Looks = Record<string, Settings>;
const looks = (): Looks => { try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(LOOKS) ?? '{}')).map(([k, v]) => [k, sanitize(v)])); } catch { return {}; } };
const saveLooks = (l: Looks) => { try { localStorage.setItem(LOOKS, JSON.stringify(l)); } catch { toast('This browser is not letting the page save looks.', 'error'); } };

export const keyLabel = (code: string) => ({ ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Equal: '=', Minus: '-', BracketLeft: '[', BracketRight: ']' } as Record<string, string>)[code] ?? code.replace(/^(Key|Digit)/, '');

const extraFonts: [string, string][] = [];
const fontRefreshers: (() => void)[] = [];
const refreshFonts = () => fontRefreshers.forEach((f) => f());

async function addFont(name: string, data: ArrayBuffer) {
  document.fonts.add(await new FontFace(name, data).load());
  const v = `"${name}", sans-serif`;
  if (!extraFonts.some(([x]) => x === v)) extraFonts.unshift([v, name]);
}
export async function loadSavedFonts() {
  try {
    for (const k of await dbKeys()) if (k.startsWith('font:')) { const b = await dbGet<ArrayBuffer>(k); if (b) await addFont(k.slice(5), b).catch(() => dbDelete(k)); }
    refreshFonts();
  } catch { /* storage is off: built-in fonts still work */ }
}
async function uploadFont(f: Field) {
  const file = await pickFile('.ttf,.otf,.woff,.woff2');
  if (!file) return;
  const name = file.name.replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 60) || 'My font';
  try {
    const data = await file.arrayBuffer();
    await addFont(name, data);
    setSetting(f.key, `"${name}", sans-serif`);
    refreshFonts();
    await dbSet('font:' + name, data).catch(() => toast('The font works now but could not be saved for next time.', 'error'));
  } catch { toast('That file is not a font this browser can use. Try a TTF, OTF or WOFF2 file.', 'error'); }
}
async function computerFonts() {
  const query = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
  if (!query) return toast('This browser cannot list installed fonts. Upload a font file instead.', 'error');
  try {
    const families = [...new Set((await query()).map((x) => x.family))].filter((x) => !/["\\;{}<>]/.test(x)).sort();
    for (const x of families) { const v = `"${x}", sans-serif`; if (!extraFonts.some(([y]) => y === v)) extraFonts.push([v, x]); }
    refreshFonts();
    toast(families.length ? `${families.length} fonts from this computer added to the font lists.` : 'Font access was not allowed, so the lists are unchanged.');
  } catch { toast('Font access was not allowed. You can upload a font file instead.', 'error'); }
}

/** One setting as a labelled list, for use inside a dialog. */
export function settingSelect(key: string) {
  const f = FIELDS.find((x) => x.key === key)!;
  const s = h('select', { onchange: () => setSetting(key, s.value) }, ...('options' in f ? f.options : []).map(([value, t]) => h('option', { value }, t)));
  s.value = String(app.settings[key]);
  return h('label', { className: 'row' }, h('span', { className: 'lab' }, f.label), s);
}

function control(f: Field, prefix = 's-'): HTMLElement {
  const id = prefix + f.key;
  const hint = f.hint ? h('small', {}, f.hint) : null;
  let input: HTMLElement;
  let sync: () => void;
  if (f.type === 'range') {
    const attrs = { min: String(f.min), max: String(f.max), step: String(f.step) };
    const r = h('input', { type: 'range', id, ...attrs });
    const n = h('input', { type: 'number', ...attrs, 'aria-label': f.label });
    r.oninput = () => setSetting(f.key, Number(r.value));
    n.onchange = () => { const v = n.valueAsNumber; setSetting(f.key, Number.isFinite(v) ? Math.min(f.max, Math.max(f.min, v)) : app.settings[f.key]); };
    sync = () => { r.value = String(app.settings[f.key]); n.value = String(app.settings[f.key]); };
    input = h('span', { className: 'range' }, r, n, h('span', { className: 'unit' }, f.unit?.trim() ?? ''));
  } else if (f.type === 'toggle') {
    const c = h('input', { type: 'checkbox', id, onchange: () => setSetting(f.key, c.checked) });
    sync = () => { c.checked = !!app.settings[f.key]; };
    input = c;
  } else if (f.type === 'color') {
    const c = h('input', { type: 'color', id, oninput: () => setSetting(f.key, c.value) });
    const t = h('input', { type: 'text', size: 8, 'aria-label': `${f.label} hex value` });
    t.onchange = () => { const v = t.value.trim().replace(/^#?/, '#').toLowerCase(); if (/^#[0-9a-f]{6}$/.test(v)) setSetting(f.key, v); else { sync(); toast('Use a six-digit colour such as #f0b84a.', 'error'); } };
    sync = () => { c.value = t.value = String(resolve(app.settings)[f.key]); };
    input = h('span', { className: 'color' }, c, t);
  } else if (f.type === 'key') {
    const b = h('button', { id, className: 'key' });
    let waiting = false;
    b.onclick = () => { waiting = true; b.textContent = 'Press a key'; b.focus(); };
    b.onblur = () => { waiting = false; sync(); };
    b.onkeydown = (e) => {
      if (!waiting) return;
      e.preventDefault(); e.stopPropagation();
      if (['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) return;
      waiting = false;
      if (e.key !== 'Escape') {
        // A key already in use swaps places, so two actions never share one.
        const other = GROUPS.at(-1)!.fields.find((x) => x.key !== f.key && app.settings[x.key] === e.code);
        const old = app.settings[f.key];
        replaceSettings({ ...app.settings, [f.key]: e.code, ...(other ? { [other.key]: old } : {}) });
      }
      sync();
    };
    sync = () => { if (!waiting) b.textContent = keyLabel(String(app.settings[f.key])); };
    input = b;
  } else {
    const s = h('select', { id, onchange: () => setSetting(f.key, s.value) });
    const fill = () => {
      const opts: [string, string][] = 'options' in f ? f.options : [...FONTS, ...extraFonts];
      const v = String(app.settings[f.key]);
      const all = opts.some(([o]) => o === v) ? opts : [[v, v.split(',')[0].replace(/"/g, '')] as [string, string], ...opts];
      s.replaceChildren(...all.map(([value, label]) => h('option', { value }, label)));
      s.value = v;
    };
    if (f.type === 'font') fontRefreshers.push(fill);
    fill();
    sync = () => { if (![...s.options].some((o) => o.value === app.settings[f.key])) fill(); s.value = String(app.settings[f.key]); };
    input = f.type === 'font' ? h('span', { className: 'fontpick' }, s, h('button', { onclick: () => uploadFont(f) }, 'Upload'), h('button', { onclick: computerFonts }, 'Installed fonts')) : s;
  }
  sync();
  on((t) => { if (t === 'settings') sync(); });
  return h('div', { className: 'field' }, h('label', { htmlFor: id }, f.label, hint), input);
}

const PLACES: [string, Settings][] = [
  ['Near camera', { capX: 50, capY: 0 }], ['Middle', { capX: 50, capY: 50 }], ['Bottom', { capX: 50, capY: 96 }],
];
const places = () => h('div', { className: 'row' }, ...PLACES.map(([l, v]) => h('button', { onclick: () => replaceSettings({ ...app.settings, ...v }) }, l)));
const CHECKS: Record<string, [string, string, string][]> = {
  'Caption text': [['capColor', 'capBg', 'Caption text on its background']],
  'Reading cues': [['capDone', 'capBg', 'Words already due on the caption background']],
  Interface: [['text', 'surface', 'Text on panels'], ['text', 'bg', 'Text on the background'], ['muted', 'surface', 'Secondary text on panels'], ['onAccent', 'accent', 'Text on accent']],
};

function group(g: Group) {
  const note = h('p', { className: 'fast' });
  const check = () => {
    const r = resolve(app.settings);
    note.textContent = (CHECKS[g.title] ?? []).filter(([a, b]) => contrast(String(r[a]), String(r[b])) < 4.5).map(([, , l]) => `${l} is hard to read.`).join(' ');
  };
  check();
  on((t) => { if (t === 'settings') check(); });
  const reset = () => {
    const keep = resolve(app.settings);
    const colors = g.fields.some((f) => f.type === 'color') && app.settings.theme === 'custom';
    replaceSettings({ ...(colors ? keep : app.settings), ...Object.fromEntries(g.fields.map((f) => [f.key, DEFAULTS[f.key]])) });
  };
  return h('details', {}, h('summary', {}, g.title),
    g.title.startsWith('Caption box') ? places() : null,
    ...g.fields.map((f) => control(f)), note, h('button', { onclick: reset }, 'Reset this group'));
}

export function settingsPanel(close: () => void) {
  const themes = h('div', { className: 'themes', role: 'group', 'aria-label': 'Colour theme' });
  const mine = h('div', { className: 'row' });
  const renderThemes = () => {
    const entries: [string, string, Settings][] = [['auto', 'Match system', resolve({ ...app.settings, theme: 'auto' })], ...Object.entries(THEMES).map(([k, t]) => [k, t.label, t.colors] as [string, string, Settings])];
    if (app.settings.theme === 'custom') entries.push(['custom', 'Custom', app.settings]);
    themes.replaceChildren(...entries.map(([k, label, c]) => h('button', { 'aria-pressed': String(app.settings.theme === k), onclick: () => replaceSettings({ ...app.settings, theme: k }) },
      h('span', { className: 'swatch', style: `background:${c.bg};border-color:${c.line}` }, h('i', { style: `background:${c.text}` }), h('i', { style: `background:${c.accent}` }), h('i', { style: `background:${c.record}` })), label)));
  };
  const renderLooks = () => mine.replaceChildren(...Object.entries(looks()).map(([n, s]) => h('span', { className: 'take' },
    h('button', { onclick: () => { replaceSettings(s); toast(`${n} applied.`); } }, n),
    h('button', { className: 'plain', 'aria-label': `Delete look ${n}`, onclick: () => { const l = looks(); delete l[n]; saveLooks(l); renderLooks(); } }, 'Delete'))));
  const name = h('input', { type: 'text', placeholder: 'Name this setup', maxLength: 40, 'aria-label': 'Name for this setup' });
  let last = app.settings.theme;
  on((t) => { if (t === 'settings' && (app.settings.theme !== last || last === 'custom')) { last = app.settings.theme; renderThemes(); } });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => replaceSettings({ ...app.settings }));
  renderThemes(); renderLooks();
  return h('section', { className: 'panel-body settings', 'aria-label': 'Settings' },
    h('div', { className: 'row' }, h('h2', {}, 'Settings'), h('span', { className: 'grow' }), h('button', { onclick: close }, 'Done')),
    themes,
    ...Object.entries(BASICS).map(([view, keys]) => h('div', { className: 'basics', 'data-for': view }, view === 'voiceover' ? places() : null, ...keys.map(([k, label]) => control({ ...FIELDS.find((f) => f.key === k)!, label }, `${view}-`)))),
    h('details', { className: 'all' }, h('summary', {}, 'All settings'),
    h('form', { className: 'row', onsubmit: (e: Event) => { e.preventDefault(); const n = name.value.trim(); if (!n) return name.focus(); saveLooks({ ...looks(), [n]: app.settings }); name.value = ''; renderLooks(); toast(`${n} saved.`); } }, name, h('button', {}, 'Save setup')),
    mine,
    ...GROUPS.map(group),
    h('div', { className: 'row' },
      h('button', { onclick: () => download(new Blob([JSON.stringify(app.settings, null, 2)], { type: 'application/json' }), 'prompter-settings.json') }, 'Export settings'),
      h('button', { onclick: async () => {
        const f = await pickFile('.json,application/json');
        if (!f) return;
        try { replaceSettings(sanitize(JSON.parse(await f.text()))); toast('Settings imported.'); } catch { toast('That is not a settings file from this page.', 'error'); }
      } }, 'Import settings'),
      h('button', { onclick: () => { const before = app.settings; replaceSettings({ ...DEFAULTS }); toast('All settings reset.', 'info', ['Undo', () => replaceSettings(before)]); } }, 'Reset everything'))));
}
