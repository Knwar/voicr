import { type Caption, formatTime, parseTime, readingRate, uid } from './captions';
import { h, menuButton, toast } from './dom';
import { app, checkpoint, edit, emit, num, on, saveSoon } from './project';
import { type Hear, refill, shortTakes, takesDialog } from './takes';
import { takesFor, WHOLE } from './voice';

interface Actions extends Hear { play: (c: Caption) => void; retake: (id: string) => void; now: () => number; importCaptions: () => void; script: () => void }

export function linesPanel(act: Actions) {
  const list = h('ol', { className: 'lines' });
  const summary = h('p', { className: 'muted' });
  const shift = h('input', { type: 'text', value: '0.5', size: 5, inputMode: 'decimal', 'aria-label': 'Seconds to move captions by' });
  const move = (dir: number) => {
    const s = parseTime(shift.value);
    if (!s) return toast('Enter how many seconds to move the captions, for example 0.5.', 'error');
    edit(() => app.captions.forEach((c) => {
      const d = Math.max(dir * s, -c.start);
      c.start += d; c.end += d;
    }));
  };
  let shifting = false;
  const tools = h('div', { className: 'row tools' },
    h('span', {}, 'Move all by'), shift, 's', h('button', { onclick: () => move(-1) }, 'Earlier'), h('button', { onclick: () => move(1) }, 'Later'),
    h('span', { className: 'grow' }), h('button', { onclick: () => { shifting = false; tools.hidden = true; } }, 'Done'));
  const more = menuButton('More', () => [['Add a line here', () => addAfter(null)], ['Move all timings', () => { shifting = true; tools.hidden = false; }]], 'More for all lines');
  const top = h('div', { className: 'row' }, summary, h('span', { className: 'grow' }), more);
  const el = h('section', { className: 'panel-body', 'aria-label': 'Lines' }, top, tools, list);

  const select = (id: string) => { if (app.selected !== id) { app.selected = id; emit('selection'); } };

  function addAfter(c: Caption | null) {
    const start = c ? c.end : act.now();
    const next = app.captions.find((x) => x.start >= start - 1e-6 && x !== c);
    const end = Math.max(start + 0.5, Math.min(start + 2, next?.start ?? Infinity));
    const n = { id: uid(), start, end, text: 'New line' };
    app.selected = n.id;
    edit(() => app.captions.push(n));
    list.querySelector<HTMLTextAreaElement>(`[data-id="${n.id}"] textarea`)?.select();
  }

  function timeInput(c: Caption, k: 'start' | 'end') {
    const i = h('input', { type: 'text', className: 'time', value: formatTime(c[k]), 'aria-label': k === 'start' ? 'Start time' : 'End time' });
    i.onchange = () => {
      const v = parseTime(i.value);
      if (v === null || (k === 'start' ? v >= c.end : v <= c.start)) {
        i.value = formatTime(c[k]);
        return toast('A line has to end after it starts. Use a time such as 1:02.5.', 'error');
      }
      edit(() => { c[k] = v; });
    };
    return i;
  }

  function row(c: Caption, i: number) {
    const sel = c.id === app.selected;
    const takes = takesFor(app.takes, c);
    const used = takes.find((t) => t.id === app.choices[c.id]);
    const rate = readingRate(c);
    const text = h('textarea', { value: c.text, rows: Math.max(1, c.text.split('\n').length), dir: 'auto', 'aria-label': `Line ${i + 1} text` });
    const note = h('span', { className: 'fast' });
    const mark = () => { const r = readingRate(c); note.textContent = r > num('maxRate') ? `Too fast: ${Math.round(r)} char/s` : ''; };
    text.onfocus = () => { checkpoint(); select(c.id); };
    text.oninput = () => { c.text = text.value; mark(); emit('text'); saveSoon(); };
    mark();
    const li = h('li', { className: (sel ? 'selected ' : '') + (rate > num('maxRate') ? 'is-fast' : ''), 'data-id': c.id, onclick: () => select(c.id) },
      h('div', { className: 'row head' }, h('b', {}, String(i + 1)), timeInput(c, 'start'), h('span', { className: 'muted' }, 'to'), timeInput(c, 'end'),
        h('span', { className: 'status' + (used ? ' has' : '') }, used ? `Take ${used.n}` : takes.length ? 'No take chosen' : 'Not recorded')),
      text, note);
    if (sel) li.append(...[
      takes.length ? takesOf(c.id) : null,
      h('div', { className: 'row' },
        h('button', { className: 'rec', onclick: () => act.retake(c.id) }, takes.length ? 'Record another take' : 'Record line'),
        takes.length ? null : h('button', { onclick: () => act.play(c) }, 'Play line'), h('span', { className: 'grow' }),
        menuButton('More', () => {
          const next = app.captions[i + 1];
          return [
            ['Start at the playhead', () => { const t = act.now(); if (t < c.end) edit(() => { c.start = t; }); else toast('Move the playhead before the end of this line first.', 'error'); }],
            ['End at the playhead', () => { const t = act.now(); if (t > c.start) edit(() => { c.end = t; }); else toast('Move the playhead after the start of this line first.', 'error'); }],
            ['Split in two', () => split(c, text)],
            next && ['Join with the next line', () => edit(() => { c.text += '\n' + next.text; c.end = Math.max(c.end, next.end); app.captions = app.captions.filter((x) => x !== next); })],
            ['Add a line below', () => addAfter(c)],
            ['Delete line', () => { edit(() => { app.captions = app.captions.filter((x) => x !== c); }); toast('Line deleted. Use Undo to bring it back.'); }],
          ];
        }, `More for line ${i + 1}`)),
    ].filter((x) => x !== null));
    return li;
  }

  /** Splits at the text cursor if it is inside the line, otherwise in the middle. */
  function split(c: Caption, area: HTMLTextAreaElement) {
    const words = c.text;
    let at = area.selectionStart;
    if (at <= 0 || at >= words.length) at = words.indexOf(' ', Math.floor(words.length / 2));
    if (at <= 0) at = words.lastIndexOf(' ');
    if (at <= 0) return toast('This line is a single word, so it cannot be split.', 'error');
    const t = c.start + ((c.end - c.start) * at) / words.length;
    edit(() => {
      const n = { id: uid(), start: t, end: c.end, text: words.slice(at).trim() || '…' };
      c.text = words.slice(0, at).trim() || '…'; c.end = t;
      if (app.choices[c.id]) app.choices[n.id] = app.choices[c.id];
      app.captions.push(n);
    });
  }

  let short: { el: HTMLElement; draw: () => void } | null = null;
  let popup: { draw: () => void } | null = null;
  const takesOf = (line: string) => (short = shortTakes(line, act, () => { popup = takesDialog(line, act, () => { popup = null; }); })).el;

  function render() {
    short = null;
    const at = el.scrollTop;
    const done = app.captions.filter((c) => app.choices[c.id]).length;
    top.hidden = !app.captions.length; tools.hidden = !shifting || top.hidden;
    if (app.captions.length) {
      summary.textContent = `${done} of ${app.captions.length} lines recorded`;
      refill(list, app.captions.map(row));
    } else {
      summary.textContent = '';
      refill(list, [h('li', { className: 'none' },
        h('p', {}, 'Add captions with timings, or paste a script and time it here. You can also record without any.'),
        h('div', { className: 'row' }, h('button', { onclick: act.importCaptions }, 'Open captions'), h('button', { onclick: act.script }, 'Paste a script')),
        app.takes.some((t) => !t.lineId) ? takesOf(WHOLE) : null)]);
    }
    el.scrollTop = at;
  }
  let lastRate = app.settings.maxRate;
  on((t) => {
    if (t === 'captions' || t === 'takes') { render(); popup?.draw(); }
    else if (t === 'hearing') { short?.draw(); popup?.draw(); }
    else if (t === 'settings' && app.settings.maxRate !== lastRate) { lastRate = app.settings.maxRate; render(); }
    else if (t === 'selection') {
      const active = document.activeElement as HTMLElement | null;
      const typing = active?.tagName === 'TEXTAREA' && list.contains(active) ? active.closest('li')?.getAttribute('data-id') : null;
      const pos = typing ? (active as HTMLTextAreaElement).selectionStart : 0;
      render();
      const now = list.querySelector<HTMLElement>('.selected');
      if (typing && typing === app.selected) { const a = now?.querySelector('textarea'); a?.focus(); a?.setSelectionRange(pos, pos); }
      else now?.scrollIntoView({ block: 'nearest' });
    }
  });
  render();
  return el;
}
