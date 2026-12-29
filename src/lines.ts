import { type Caption, formatTime, parseTime, readingRate, uid } from './captions';
import { confirmBox, h, toast } from './dom';
import { app, checkpoint, edit, emit, num, on, removeTake, saveSoon } from './project';
import { type Take, takesFor, WHOLE } from './voice';

interface Actions { play: (c: Caption) => void; retake: (id: string) => void; now: () => number; importCaptions: () => void; script: () => void; replay: () => void }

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
  const tools = h('div', { className: 'row tools' },
    h('span', {}, 'Move all by'), shift, 's', h('button', { onclick: () => move(-1) }, 'Earlier'), h('button', { onclick: () => move(1) }, 'Later'),
    h('button', { onclick: () => addAfter(null) }, 'Add line'));
  const el = h('section', { className: 'panel-body', 'aria-label': 'Lines' }, summary, tools, list);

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

  function takeRow(t: Take, chosen: boolean, pick: (id: string | null) => void) {
    return h('span', { className: 'take' + (chosen ? ' chosen' : '') },
      h('button', { 'aria-pressed': String(chosen), title: t.warning ?? (chosen ? 'In use. Click to leave this line silent' : 'Use this take'), onclick: () => pick(chosen ? null : t.id) }, `Take ${t.n}${t.cam ? ' + cam' : ''}${t.warning ? ' (check)' : ''}`),
      h('button', { className: 'plain', 'aria-label': `Delete take ${t.n}`, onclick: async () => {
        const wide = t.lineId ? '' : ' It may also cover other lines.';
        if (await confirmBox(`Delete take ${t.n}?`, `The recording is removed for good.${wide}`, 'Delete take')) await removeTake(t.id);
      } }, 'Delete'));
  }
  const choose = (line: string, id: string | null) => { edit(() => { if (id) app.choices[line] = id; else delete app.choices[line]; }); if (id) act.replay(); };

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
      h('div', { className: 'row' },
        h('button', { className: 'rec', onclick: () => act.retake(c.id) }, used ? 'Retake line' : 'Record line'),
        h('button', { onclick: () => act.play(c) }, 'Play line')),
      takes.length ? h('div', { className: 'row takes' }, ...takes.map((t) => takeRow(t, t === used, (id) => choose(c.id, id)))) : null,
      h('div', { className: 'row small' },
        h('button', { onclick: () => { const t = act.now(); if (t < c.end) edit(() => { c.start = t; }); else toast('Move the playhead before the end of this line first.', 'error'); } }, 'Start here'),
        h('button', { onclick: () => { const t = act.now(); if (t > c.start) edit(() => { c.end = t; }); else toast('Move the playhead after the start of this line first.', 'error'); } }, 'End here'),
        h('button', { onclick: () => split(c, text) }, 'Split'),
        app.captions[i + 1] ? h('button', { onclick: () => { const n = app.captions[i + 1]; edit(() => { c.text += '\n' + n.text; c.end = Math.max(c.end, n.end); app.captions = app.captions.filter((x) => x !== n); }); } }, 'Join next') : null,
        h('button', { onclick: () => addAfter(c) }, 'Add below'),
        h('button', { onclick: () => { edit(() => { app.captions = app.captions.filter((x) => x !== c); }); toast('Line deleted. Use Undo to bring it back.'); } }, 'Delete line')),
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

  function render() {
    const top = el.scrollTop;
    const done = app.captions.filter((c) => app.choices[c.id]).length;
    tools.hidden = !app.captions.length;
    if (app.captions.length) {
      summary.textContent = `${done} of ${app.captions.length} lines recorded`;
      list.replaceChildren(...app.captions.map(row));
    } else {
      summary.textContent = '';
      const whole = app.takes.filter((t) => !t.lineId);
      list.replaceChildren(h('li', { className: 'none' },
        h('p', {}, 'Add captions with timings, or paste a script and time it here. You can also record without any.'),
        h('div', { className: 'row' }, h('button', { onclick: act.importCaptions }, 'Open captions'), h('button', { onclick: act.script }, 'Paste a script')),
        whole.length ? h('div', { className: 'row takes' }, ...whole.map((t) => takeRow(t, app.choices[WHOLE] === t.id, (id) => choose(WHOLE, id)))) : null));
    }
    el.scrollTop = top;
  }
  let lastRate = app.settings.maxRate;
  on((t) => {
    if (t === 'captions' || t === 'takes') render();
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
