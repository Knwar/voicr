import { confirmBox, dialog, h } from './dom';
import { facePicture } from './export';
import { app, edit, removeTakes, star, syncSeconds } from './project';
import { camTime, hearRange, lineRange, lineTakes, peaks, shortList, type Take, theRest, WHOLE } from './voice';

export interface Hear {
  /** Plays these takes of a line one after another, without choosing any. */
  hear: (line: string, takes: string[]) => void;
  stop: () => void;
}

const icon = (path: string, extra = '') => `<svg viewBox="0 0 16 16" aria-hidden="true" ${extra}><path d="${path}"/></svg>`;
const PLAY = icon('M4 2v12l10-6z'), STOP = icon('M3 3h10v10H3z');
const BIN = icon('M2.5 4.5h11M6 4.5V2.8h4v1.7M4 4.5l.6 8.7h6.8l.6-8.7M6.7 7v3.8M9.3 7v3.8', 'class="drawn"');
const STAR = icon('M8 1.8l1.9 4 4.4.6-3.2 3 .8 4.4L8 11.7l-3.9 2.1.8-4.4-3.2-3 4.4-.6z', 'class="drawn"');

const BARS = 48;
/** Every take of a line is drawn over the same stretch of time, so early and late starts can be compared. */
function wave(t: Take, line: string) {
  const r = lineRange(app.captions, line, app.duration);
  let d = '';
  if (r) {
    const p = peaks(t), start = t.start + syncSeconds(), step = (r.to - r.from) / BARS;
    for (let i = 0; i < BARS; i++) {
      const a = Math.floor((r.from + i * step - start) * 100), b = Math.max(a + 1, Math.floor((r.from + (i + 1) * step - start) * 100));
      if (b <= 0 || a >= p.length) continue;
      let v = 0;
      for (let k = Math.max(0, a); k < b && k < p.length; k++) v = Math.max(v, p[k]);
      const y = Math.max(0.04, Math.min(1, Math.sqrt(v)));
      d += `M${i} ${(1 - y).toFixed(3)}h.55v${(2 * y).toFixed(3)}h-.55z`;
    }
  }
  const svg = (name: string) => `<svg class="${name}" viewBox="0 0 ${BARS} 2" preserveAspectRatio="none"><path d="${d}"/></svg>`;
  return h('span', { className: 'wave', 'aria-hidden': 'true', innerHTML: svg('') + svg('played') });
}

const faces = new WeakMap<Take, Map<string, string>>();
let queue = Promise.resolve();
/** A camera picture from the middle of the line. They are made one at a time, and only for rows still on screen. */
function face(t: Take, middle: number) {
  const at = camTime(t, middle, syncSeconds()) ?? 0, key = at.toFixed(1);
  const made = faces.get(t) ?? new Map<string, string>();
  faces.set(t, made);
  const img = h('img', { alt: `Camera picture of take ${t.n}`, className: app.settings.camMirror ? 'mirror' : '' });
  const box = h('span', { className: 'face' }, img);
  const show = () => { if (made.get(key)) img.src = made.get(key)!; };
  if (made.has(key)) show();
  else queue = queue.then(async () => {
    if (!box.isConnected) return;
    if (!made.has(key)) made.set(key, await facePicture(t.cam!, at).catch(() => ''));
    show();
  });
  return box;
}

/** Moves the played part of the waveform along. Called on every frame. */
export function paintHeard(time: number) {
  const r = app.hearing && lineRange(app.captions, app.hearing.line, app.duration);
  if (!r) return;
  const p = Math.max(0, Math.min(100, ((time - r.from) / (r.to - r.from)) * 100)).toFixed(1) + '%';
  document.querySelectorAll<HTMLElement>('.take.playing .wave').forEach((w) => w.style.setProperty('--played', p));
}

/** Replacing the rows would drop the keyboard focus, so it goes back to the same button. */
export function refill(list: HTMLElement, rows: HTMLElement[]) {
  const key = (document.activeElement as HTMLElement | null)?.dataset.key;
  const had = !!key && list.contains(document.activeElement);
  list.replaceChildren(...rows);
  if (had) list.querySelector<HTMLElement>(`[data-key="${key}"]`)?.focus();
}

/** The takes of one line. `all` is the pop-up, which shows every take and has the tools for sorting through many. */
export function takeList(line: string, act: Hear, redraw: () => void) {
  let asking = '';
  const choose = (id: string | null) => edit(() => { if (id) app.choices[line] = id; else delete app.choices[line]; });
  const ask = (id: string) => { asking = id; redraw(); };

  function loss(t: Take): string {
    const lines = Object.values(app.choices).filter((id) => id === t.id).length, here = app.choices[line] === t.id;
    if (lines > 1) return `${lines} lines use it. They will be silent until you choose other takes.`;
    if (here) return line === WHOLE ? 'It is in use, so the video will have no voice until you choose another take.' : 'It is in use, so this line will be silent until you choose another take.';
    if (lines) return 'Another line uses it, and will be silent until you choose another take there.';
    return t.lineId || line === WHOLE ? 'The recording is removed for good.' : 'It also covers other lines, and is removed for good.';
  }

  function row(t: Take, all: boolean) {
    if (asking === t.id) {
      const keep = h('button', { 'data-key': 'bin' + t.id, onclick: () => ask('') }, 'Keep');
      return h('div', { className: 'take asking', role: 'group', 'aria-label': `Delete take ${t.n}?`, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ask(''); } } },
        h('span', { className: 'grow' }, h('strong', {}, `Delete take ${t.n}?`), h('small', {}, loss(t))),
        keep, h('button', { className: 'danger', onclick: () => { asking = ''; void removeTakes([t.id]); } }, 'Delete'));
    }
    const used = app.choices[line] === t.id, playing = app.hearing?.take === t.id && app.hearing.line === line;
    const r = hearRange(app.captions, line, app.duration, t, syncSeconds());
    const starred = app.stars.includes(t.id);
    const tool = (name: string, key: string, html: string, onclick: () => void, className = 'plain icon', pressed?: string) =>
      h('button', { className, title: name, 'aria-label': name, 'aria-pressed': pressed, 'data-key': key + t.id, innerHTML: html, onclick });
    return h('div', { className: `take${used ? ' chosen' : ''}${playing ? ' playing' : ''}`, role: 'group', 'aria-label': `Take ${t.n}` },
      tool(`${playing ? 'Stop' : 'Play'} take ${t.n}`, 'play', playing ? STOP : PLAY, () => (playing ? act.stop() : act.hear(line, [t.id])), 'icon round'),
      t.cam ? face(t, r ? (r.from + r.to) / 2 : t.start) : null,
      h('span', { className: 'about' }, h('strong', {}, `Take ${t.n}`),
        h('small', {}, `${(r ? r.to - r.from : 0).toFixed(1)} s`), t.warning ? h('small', { className: 'fast', title: t.warning }, all ? t.warning : 'Check') : null),
      wave(t, line),
      h('button', { className: used ? 'plain using' : '', 'aria-pressed': String(used), 'data-key': 'use' + t.id, 'aria-label': `Use take ${t.n}`, title: used ? 'Click again to use no take here' : `Use take ${t.n}`, onclick: () => choose(used ? null : t.id) }, used ? 'In use' : all ? 'Use this take' : 'Use'),
      all ? tool(`Star take ${t.n}`, 'star', STAR, () => star(t.id), 'plain icon star', String(starred)) : null,
      tool(`Delete take ${t.n}`, 'bin', BIN, () => { if (playing) act.stop(); ask(t.id); }));
  }

  const mine = () => lineTakes(app.takes, app.captions, line);
  return { mine, rows: (takes: Take[], all: boolean) => takes.map((t) => row(t, all)) };
}

/** Three places at most, however many takes there are. From the fourth take on, the last place opens the pop-up. */
export function shortTakes(line: string, act: Hear, openAll: () => void) {
  const el = h('div', { className: 'takes' });
  const draw = () => {
    const takes = list.mine(), few = shortList(takes, app.choices[line]);
    refill(el, [...list.rows(few, false), ...(few.length < takes.length ? [h('button', { className: 'all-takes', 'data-key': 'all', onclick: openAll }, `Show all ${takes.length} takes`)] : [])]);
  };
  const list = takeList(line, act, draw);
  draw();
  return { el, draw };
}

export function takesDialog(line: string, act: Hear, onclose: () => void) {
  let starredOnly = false;
  const c = app.captions.find((x) => x.id === line);
  const box = h('div', { className: 'takes every' });
  const all = h('button', { onclick: () => { if (app.hearing?.all) act.stop(); else act.hear(line, shown().map((t) => t.id)); } });
  const filter = h('button', { onclick: () => { starredOnly = !starredOnly; draw(); } });
  const count = h('span', { className: 'muted' });
  const rest = h('button', { className: 'danger', onclick: async () => {
    const { gone, elsewhere } = theRest(list.mine(), line, app.choices, app.stars);
    const n = gone.length;
    const also = elsewhere ? ` So ${elsewhere === 1 ? 'does 1 take' : `do ${elsewhere} takes`} that other lines use.` : '';
    if (!(await confirmBox(`Delete ${n} ${n === 1 ? 'take' : 'takes'}?`, `The take in use and the starred ones stay.${also} The others are removed for good.`, `Delete ${n}`))) return;
    act.stop();
    await removeTakes(gone.map((t) => t.id));
  } }, 'Delete the rest');
  const list = takeList(line, act, () => draw());
  const shown = () => list.mine().filter((t) => !starredOnly || app.stars.includes(t.id)).reverse();
  function draw() {
    const takes = list.mine(), stars = takes.filter((t) => app.stars.includes(t.id)).length;
    if (!stars) starredOnly = false;
    count.textContent = `${takes.length} ${takes.length === 1 ? 'take' : 'takes'}, newest first`;
    all.textContent = app.hearing?.all ? 'Stop' : 'Play all in turn';
    all.hidden = shown().length < 2 && !app.hearing?.all;
    filter.textContent = `Starred (${stars})`; filter.hidden = !stars; filter.setAttribute('aria-pressed', String(starredOnly));
    // With nothing in use or starred there would be no "rest", only everything.
    const { gone, kept } = theRest(takes, line, app.choices, app.stars);
    rest.hidden = !gone.length || !kept;
    refill(box, takes.length ? list.rows(shown(), true) : [h('p', { className: 'muted' }, 'No takes left for this line.')]);
  }
  draw();
  const d = dialog(c ? `Takes for line ${app.captions.indexOf(c) + 1}` : 'All takes', [
    c ? h('p', { className: 'muted', dir: 'auto' }, c.text) : null,
    h('div', { className: 'row' }, count, h('span', { className: 'grow' }), filter, all),
    box,
    h('div', { className: 'row' }, rest, h('span', { className: 'grow' }), h('button', { className: 'primary', onclick: () => d.close() }, 'Done')),
  ], () => { act.stop(); onclose(); });
  d.classList.add('wide', 'sorting');
  return { draw };
}
