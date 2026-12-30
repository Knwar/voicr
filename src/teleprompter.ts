import { parseCaptions } from './captions';
import { confirmBox, dialog, h, pickFile, toast } from './dom';
import { advance, type Word, words } from './follow';
import { canListen, installPack, languages, Listener } from './listen';
import { isCaptions } from './media';
import { app, nudge, num, on, saveScript, setSetting } from './project';
import type { Recorder } from './recorder';
import { FIELDS, TELE_MODES } from './settings';
import { keyLabel } from './settings-panel';

// Chrome has no offline speech pack for these, so word following cannot work.
const NO_PACK: [RegExp, string][] = [[/\p{Script=Gurmukhi}/gu, 'Punjabi'], [/\p{Script=Bengali}/gu, 'Bengali'], [/\p{Script=Tamil}/gu, 'Tamil'], [/\p{Script=Telugu}/gu, 'Telugu'], [/\p{Script=Gujarati}/gu, 'Gujarati'], [/\p{Script=Arabic}/gu, 'Urdu or Arabic']];

interface Row { top: number; height: number; first: number; count: number }
interface Deps { rec: Recorder; startMic: () => Promise<boolean>; micSelect: HTMLSelectElement; float: () => void; reading: (on: boolean) => void }

const clock = (s: number) => { const t = Math.max(0, Math.round(s)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };

/** Used for a new script and for changing one. */
export function scriptEditor(title: string, value: string, done: (script: string) => void) {
  const box = h('textarea', { rows: 14, dir: 'auto', value, placeholder: 'Paste or type your script here', 'aria-label': 'Script' });
  const info = h('p', { className: 'muted' });
  const tell = () => { const n = words(box.value).filter((w) => !w.cue).length; info.textContent = `${n ? `${n} words, about ${clock((n / num('teleSpeed')) * 60)}. ` : ''}Put notes to yourself in [brackets] and they will be skipped.`; };
  box.oninput = tell; tell();
  const load = async () => {
    const f = await pickFile('.txt,.md,text/plain,.srt,.vtt');
    if (!f) return;
    const t = await f.text();
    box.value = isCaptions(f) ? parseCaptions(t).map((c) => c.text).join('\n') : t;
    tell();
  };
  const d = dialog(title, [box, info, h('div', { className: 'row' }, h('button', { onclick: load }, 'Open a file'), h('span', { className: 'grow' }), h('button', { onclick: () => d.close() }, 'Cancel'),
    h('button', { className: 'primary', onclick: () => {
      const script = box.value.replace(/\r\n?/g, '\n').trim();
      if (!script) { box.focus(); return toast('Paste or type some text first.', 'error'); }
      d.close(); done(script);
    } }, 'Use this script'))]);
}

export function teleprompter({ rec, startMic, micSelect, float, reading }: Deps) {
  let script = '';
  let list: Word[] = [];
  let spoken: string[] = [];
  let spans: HTMLElement[] = [];
  let pos = 0; // words already read; fractional while moving at a set speed
  let shown = 0;
  let y = 0;
  let rows: Row[] = [];
  let shape = '';
  let running = false;
  let run = 0;
  let count = 0;
  let heldUntil = 0;
  let last = 0;
  let heardVoice = 0, floor = 0.004;
  let began = { at: 0, pos: 0 };
  let wake: WakeLockSentinel | undefined;

  const text = h('div', { className: 'tele-text' });
  const scroller = h('div', { className: 'tele-scroll', tabIndex: 0, role: 'region', 'aria-label': 'Script' }, text);
  const counter = h('div', { className: 'tele-count' });
  const flip = h('div', { className: 'tele-flip' }, scroller, h('div', { className: 'tele-guide' }));
  const mini = h('button', { className: 'primary', onclick: () => toggle() });
  const miniState = h('span', { className: 'tele-state' });
  const sizer = (name: string, label: string, by: number) => h('button', { title: name, 'aria-label': name, onclick: () => nudge('capSize', by) }, label);
  const view = h('div', { className: 'tele-view' }, flip, counter,
    h('div', { className: 'tele-mini' }, miniState, sizer('Smaller text', 'A−', -2), sizer('Larger text', 'A+', 2), mini));
  const away = h('div', { className: 'empty', hidden: true }, h('p', {}, 'The script is in the floating window.'), h('button', { onclick: float }, 'Bring it back'));

  const go = h('button', { className: 'primary', onclick: () => toggle() });
  const mode = h('select', { 'aria-label': 'How the script moves', onchange: () => { const v = mode.value; stop(); setSetting('teleMode', v); } }, ...TELE_MODES.map(([value, label]) => h('option', { value }, label)));
  const limits = FIELDS.find((f) => f.key === 'teleSpeed') as unknown as Record<'min' | 'max' | 'step', string>;
  const speed = h('input', { type: 'range', min: limits.min, max: limits.max, step: limits.step, 'aria-label': 'Speed in words per minute', oninput: () => setSetting('teleSpeed', Number(speed.value)) });
  const speedText = h('span');
  const speedBox = h('label', { className: 'row' }, speed, speedText);
  const lang = h('select', { 'aria-label': 'Language you will speak', onchange: () => { const v = lang.value; stop(); setSetting('teleLang', v); } });
  const state = h('output', { className: 'tele-state' });
  const left = h('span', { className: 'tele-left' });
  const extra = h('div', { className: 'transport options-bar', hidden: true }, mode, lang, micSelect, h('button', { onclick: () => reading(!app.reading) }, 'Reading view'));
  const more = h('button', { 'aria-expanded': 'false', onclick: () => { extra.hidden = !extra.hidden; more.setAttribute('aria-expanded', String(!extra.hidden)); } }, 'Options');
  const bar = h('div', { className: 'transport' }, go, h('button', { onclick: () => { place(0); } }, 'Back to top'), speedBox, state, h('span', { className: 'grow' }), left,
    h('button', { onclick: () => editScript() }, 'Edit script'), h('button', { onclick: float }, 'Float script'), more);
  const el = h('div', { className: 'tele', hidden: true }, h('div', { className: 'tele-stage' }, view, away), bar, extra);

  const kind = () => String(app.settings.teleMode);
  const say = (s: string) => { if (state.textContent !== s) state.textContent = miniState.textContent = s; };

  // ---------- The script ----------
  function setScript(value: string) {
    const before = spoken;
    script = value;
    list = words(value).filter((w) => !w.cue);
    spoken = list.map((w) => w.text);
    spans = [];
    text.replaceChildren();
    let at = 0, i = 0;
    for (const line of value.split('\n')) {
      const p = h('p', { dir: 'auto' });
      const end = at + line.length;
      let c = at;
      for (; i < list.length && list[i].from < end; i++) {
        addPlain(p, value.slice(c, list[i].from));
        // Punctuation right after a word belongs to it, so it dims with it.
        c = Math.min(end, list[i].to + /^[^\s\p{L}\p{N}\[]*/u.exec(value.slice(list[i].to, end))![0].length);
        const s = h('span', {}, value.slice(list[i].from, c));
        s.dataset.i = String(i); spans.push(s); p.append(s);
      }
      addPlain(p, value.slice(c, end));
      text.append(p);
      at = end + 1;
    }
    // Fixing a word further down keeps the place.
    const kept = Math.floor(pos);
    shown = 0; shape = '';
    place(kept <= spoken.length && before.slice(0, kept).every((w, k) => w === spoken[k]) ? kept : 0);
  }
  function addPlain(p: HTMLElement, s: string) {
    for (const part of s.split(/(\[[^\]]*\])/)) if (part) p.append(part.startsWith('[') ? h('i', {}, part) : part);
  }
  function editScript() {
    stop();
    scroller.focus({ preventScroll: true }); // focus returns here afterwards, so the shortcuts work straight away
    scriptEditor('Script', script, (v) => { setScript(v); void saveScript(v); });
  }

  // ---------- Moving ----------
  function place(p: number) {
    pos = Math.max(0, Math.min(spoken.length, p));
    listener.forget();
    began = { at: performance.now(), pos };
  }
  function line(dir: number) {
    measure();
    const r = rowAt(pos);
    // Going back from the middle of a row first returns to its start.
    const to = rows[Math.max(0, Math.min(rows.length - 1, dir < 0 && pos - r.first > 1 ? rows.indexOf(r) : rows.indexOf(r) + dir))];
    if (to) place(to.first);
  }
  const none: Row = { top: 0, height: 1, first: 0, count: 1 };
  const rowAt = (p: number) => rows.findLast((r) => r.first <= p) ?? rows[0] ?? none;
  function measure() {
    const now = [scroller.clientWidth, scroller.clientHeight, text.offsetHeight, spans.length, app.settings.capFont].join();
    if (now === shape || !scroller.clientHeight) return;
    shape = now;
    rows = [];
    spans.forEach((s, i) => {
      const r = rows.at(-1), top = s.offsetTop;
      if (r && Math.abs(top - r.top) < r.height * 0.5) r.count++;
      else rows.push({ top, height: s.offsetHeight || 1, first: i, count: 1 });
    });
    y = goal();
  }
  /** Where the page should be scrolled to, so the place being read sits on the guide. */
  function goal() {
    const r = rowAt(pos), next = rows[rows.indexOf(r) + 1];
    const part = app.settings.teleGlide ? Math.min(1, (pos - r.first) / r.count) : 0;
    const top = r.top + part * ((next?.top ?? r.top + r.height) - r.top);
    return Math.max(0, top + r.height / 2 - guide());
  }
  const guide = () => (num('teleGuide') / 100) * scroller.clientHeight;

  // Scrolling by hand always wins. The line left on the guide becomes the new place.
  let dragging = false;
  const hold = () => { heldUntil = performance.now() + 700; };
  scroller.addEventListener('wheel', (e) => { if (!e.ctrlKey) hold(); }, { passive: true });
  scroller.addEventListener('touchmove', hold, { passive: true });
  scroller.addEventListener('pointerdown', (e) => { if (e.target === scroller) dragging = true; });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) scroller.addEventListener(t, () => { dragging = false; });
  scroller.addEventListener('scroll', () => {
    if (!dragging && performance.now() > heldUntil) return;
    hold(); measure();
    y = scroller.scrollTop;
    const g = y + guide();
    const near = rows.reduce((a, r) => (Math.abs(r.top + r.height / 2 - g) < Math.abs(a.top + a.height / 2 - g) ? r : a), rows[0] ?? none);
    place(near.first);
  });
  text.addEventListener('click', (e) => { const i = (e.target as HTMLElement).dataset.i; if (i) place(Number(i)); });

  // ---------- Starting and stopping ----------
  const listener = new Listener(() => rec.mic?.getAudioTracks()[0], (heard) => {
    if (!running || performance.now() < heldUntil) return listener.forget();
    heardVoice = performance.now();
    pos = advance(spoken, Math.floor(pos), heard);
  }, (why) => {
    stop();
    toast(why === 'audio-capture' ? 'The microphone stopped, so the script stopped following.' : 'Chrome stopped listening. Press Start to try again, or choose Move while I speak.', 'error');
  });

  function toggle() { if (running || count) stop(); else void start(); }
  function stop() {
    run++; running = false; count = 0;
    listener.stop();
    void wake?.release(); wake = undefined;
    label();
  }
  async function start() {
    if (!spoken.length) return editScript();
    const me = ++run;
    if (Math.floor(pos) >= spoken.length) place(0);
    const m = kind();
    if (m === 'voice') {
      if (!canListen) return toast('This browser cannot recognise speech offline. Use a current Chrome, or choose Move while I speak.', 'error');
      const odd = NO_PACK.find(([r]) => (script.match(r)?.length ?? 0) > script.length / 4);
      if (odd) return toast(`Chrome cannot recognise ${odd[1]} offline, so it cannot follow your words.`, 'error', ['Move while I speak', () => { setSetting('teleMode', 'speaking'); void start(); }]);
      if (!(await pack(String(app.settings.teleLang))) || me !== run) return;
    }
    if (m !== 'steady' && !rec.mic && !(await startMic())) return;
    if (me !== run) return;
    if (m !== 'voice') for (count = num('teleCount'); count > 0; count--) { label(); await new Promise((ok) => setTimeout(ok, 1000)); if (me !== run) return; }
    running = true; last = performance.now(); heardVoice = 0;
    began = { at: last, pos };
    label();
    navigator.wakeLock?.request('screen').then((w) => { if (running) wake = w; else void w.release(); }, () => {});
    if (m === 'voice') listener.start(String(app.settings.teleLang));
  }
  const PACKS = 'voiceover-prompter-speech';
  async function pack(l: string): Promise<boolean> {
    let have: string[] = [];
    try { have = JSON.parse(localStorage.getItem(PACKS) ?? '[]'); } catch { /* ask again */ }
    const name = lang.selectedOptions[0]?.textContent ?? l;
    if (!have.includes(l) && !(await confirmBox(`Follow your voice in ${name}?`, 'Chrome recognises speech on this computer, so your voice is not sent anywhere. If Chrome does not have this language yet, it downloads its own speech pack once. You can pick another language under Options.', 'Turn on', 'primary'))) return false;
    say(`Getting Chrome ready for ${name}`);
    const ok = await installPack(l).catch(() => false);
    if (!ok) { label(); toast(`Chrome could not get its speech pack for ${name}. Check your connection and try again.`, 'error'); return false; }
    try { localStorage.setItem(PACKS, JSON.stringify([...new Set([...have, l])])); } catch { /* asks again next time */ }
    return true;
  }

  function label() {
    go.textContent = mini.textContent = count ? 'Cancel' : running ? 'Pause' : 'Start';
    go.title = `${keyLabel(String(app.settings.kPlay))} key`;
    counter.textContent = count ? String(count) : '';
    const m = kind();
    if (mode.value !== m) mode.value = m;
    if ([...lang.options].some((o) => o.value === app.settings.teleLang)) lang.value = String(app.settings.teleLang);
    lang.hidden = m !== 'voice'; micSelect.hidden = m === 'steady';
    speedBox.hidden = m === 'voice';
    speed.value = String(num('teleSpeed')); speedText.textContent = `${num('teleSpeed')} words/min`;
  }

  /** Called on every painted frame. */
  function render() {
    if (el.hidden) return;
    const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    measure();
    const m = kind(), held = dragging || now < heldUntil;
    if (running) {
      if (m === 'speaking') {
        const v = rec.level();
        // The quiet level is learnt from the room, so a fan does not count as speech.
        floor = v < floor ? v : Math.min(0.02, floor + (v - floor) * 0.05 * dt);
        if (v > Math.max(0.012, floor * 3)) heardVoice = now;
      }
      if (!held && (m === 'steady' || (m === 'speaking' && now - heardVoice < 450))) pos = Math.min(spoken.length, pos + (num('teleSpeed') / 60) * dt);
      if (m !== 'steady' && !rec.mic) stop();
      if (pos >= spoken.length) stop();
    }
    if (!held) {
      const to = goal();
      y = Math.abs(to - y) < 0.3 ? to : y + (to - y) * (1 - Math.exp(-dt / Math.max(0.02, num('teleEase') / 1000)));
      if (Math.abs(scroller.scrollTop - y) > 0.4) scroller.scrollTop = y;
    }
    const n = Math.floor(pos);
    if (n !== shown) { for (let i = Math.min(n, shown); i < Math.max(n, shown); i++) spans[i]?.classList.toggle('done', i < n); shown = n; }
    const secs = (now - began.at) / 1000, own = running && m === 'voice' && pos - began.pos > 20 && secs > 8 ? ((pos - began.pos) / secs) * 60 : num('teleSpeed');
    const rest = spoken.length ? `${clock(((spoken.length - pos) / Math.max(30, own)) * 60)} left` : '';
    if (left.textContent !== rest) left.textContent = rest;
    if (count) say('Get ready');
    else if (running) say(m === 'steady' ? 'Moving' : held ? 'Moved by you' : now - heardVoice < 1500 ? (m === 'voice' ? 'Following' : 'Moving') : 'Listening');
    else if (!/^Getting/.test(state.textContent ?? '')) say(spoken.length && pos >= spoken.length ? 'End of script' : '');
  }

  on((t) => {
    if (t === 'settings') { shape = ''; label(); }
    if (t === 'project') { pos = 0; setScript(app.script); }
  });
  void languages().then((l) => {
    lang.replaceChildren(...l.map(([value, name]) => h('option', { value }, name)));
    const want = String(app.settings.teleLang);
    if (l.length) lang.value = l.some(([v]) => v === want) ? want : l[0][0];
  });
  label();

  return {
    el, view, render, toggle, line, stop,
    get open() { return !el.hidden; },
    show() { el.hidden = false; },
    hide() { stop(); el.hidden = true; },
    floated(out: boolean) { away.hidden = !out; shape = ''; if (!out) el.querySelector('.tele-stage')!.prepend(view); },
  };
}
