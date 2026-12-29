import { captionAt, charCount, nextIndex } from './captions';
import { h } from './dom';
import { app, num } from './project';

export interface View {
  key: string;
  main: string;
  /** 'now' is being read; 'wait' is the line coming up. */
  state: 'now' | 'wait' | 'idle';
  progress: number;
  next: string[];
  count: string;
}
export interface Timing { lines: string[]; index: number; open: boolean }

export function viewAt(t: number, timing: Timing | null, count: number): View {
  const n = num('nextCount');
  const label = count ? String(count) : '';
  if (timing) {
    const i = timing.open ? timing.index : timing.index + 1;
    return { key: `t${i}${timing.open}`, main: timing.lines[i] ?? '', state: timing.open ? 'now' : 'wait', progress: 0, next: timing.lines.slice(i + 1, i + 1 + n), count: label };
  }
  const caps = app.captions;
  const i = captionAt(caps, t);
  if (i >= 0) {
    const c = caps[i];
    return { key: 'n' + c.id + c.text, main: c.text, state: 'now', progress: (t - c.start) / (c.end - c.start), next: caps.slice(i + 1, i + 1 + n).map((x) => x.text), count: label };
  }
  const k = nextIndex(caps, t);
  if (k < 0) return { key: 'idle', main: '', state: 'idle', progress: 0, next: [], count: label };
  const from = k ? Math.min(caps[k - 1].end, caps[k].start) : 0;
  return { key: 'w' + caps[k].id + caps[k].text, main: caps[k].text, state: 'wait', progress: 1 - (t - from) / Math.max(0.01, caps[k].start - from), next: caps.slice(k + 1, k + 1 + n).map((x) => x.text), count: label };
}

/** One on-screen copy of the captions. The stage has one and the floating window has another. */
export class CaptionBox {
  readonly el: HTMLElement;
  private main: HTMLElement;
  private bar: HTMLElement;
  private next: HTMLElement;
  private count: HTMLElement;
  private words: [HTMLElement, number][] = [];
  private key = '';
  constructor() {
    this.count = h('div', { className: 'cap-count' });
    this.main = h('div', { className: 'cap-main', dir: 'auto' });
    this.bar = h('div', { className: 'cap-bar' }, h('i'));
    this.next = h('div', { className: 'cap-nexts' });
    this.el = h('div', { className: 'cap' }, h('div', { className: 'cap-in' }, this.count, this.main, this.bar, this.next));
  }
  render(v: View) {
    const style = String(app.settings.progress);
    const key = [v.key, v.next.join('|'), style].join('~');
    if (key !== this.key) {
      this.key = key;
      this.words = [];
      this.main.replaceChildren();
      const total = charCount(v.main) || 1;
      let seen = 0;
      for (const part of v.main.split(/(\s+)/)) {
        if (!part.trim()) { this.main.append(part); seen += part ? 1 : 0; continue; }
        const s = h('span', {}, part);
        this.main.append(s);
        this.words.push([s, seen / total]);
        seen += charCount(part);
      }
      this.next.replaceChildren(...v.next.map((x) => h('div', { dir: 'auto' }, x)));
      this.el.dataset.state = v.state;
      this.bar.hidden = !(style === 'both' || style === 'bar');
    }
    if (this.count.textContent !== v.count) this.count.textContent = v.count;
    this.el.hidden = !v.main && !v.count;
    const p = Math.max(0, Math.min(1, v.progress));
    (this.bar.firstChild as HTMLElement).style.transform = `scaleX(${p})`;
    const words = v.state === 'now' && (style === 'both' || style === 'words');
    for (const [s, at] of this.words) s.classList.toggle('done', words && p > at);
  }
}
