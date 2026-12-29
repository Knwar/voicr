import { formatTime, readingRate } from './captions';
import { h } from './dom';
import { app, currentSegments, num, on, syncSeconds, takeMap } from './project';
import { peaks, type Segment, type Take } from './voice';

export function timeline(video: HTMLVideoElement) {
  const canvas = h('canvas');
  const spacer = h('div', { className: 'tl-space' });
  const el = h('div', { className: 'timeline', role: 'slider', tabIndex: 0, 'aria-label': 'Video position', 'aria-valuemin': 0 }, canvas, spacer);
  const cache = new WeakMap<Take, Float32Array>();
  let segs: Segment[] = [];
  let takes = new Map<string, Take>();
  let css: Record<string, string> = {};
  let dirty = true;
  let lastT = -1;

  const refresh = () => {
    segs = currentSegments(); takes = takeMap();
    const s = getComputedStyle(document.documentElement);
    css = Object.fromEntries(['surface', 'text', 'muted', 'line', 'accent', 'record', 'warn', 'ui-font', 'ui-size'].map((k) => [k, s.getPropertyValue('--' + k).trim()]));
    spacer.style.width = app.duration * num('zoom') + 'px';
    el.setAttribute('aria-valuemax', String(Math.round(app.duration)));
    dirty = true;
  };
  on((t) => { if (t !== 'mode') refresh(); });
  new ResizeObserver(() => { dirty = true; }).observe(el);
  el.addEventListener('scroll', () => { dirty = true; });

  const seek = (e: PointerEvent) => {
    if (app.mode !== 'edit' || !app.duration) return;
    video.currentTime = Math.max(0, Math.min(app.duration, (e.clientX - el.getBoundingClientRect().left + el.scrollLeft) / num('zoom')));
  };
  el.addEventListener('pointerdown', (e) => {
    if (e.clientY > el.getBoundingClientRect().top + el.clientHeight) return; // the scrollbar
    el.setPointerCapture(e.pointerId); seek(e);
    const t = (e.clientX - el.getBoundingClientRect().left + el.scrollLeft) / num('zoom');
    const hit = app.captions.find((c) => c.start <= t && t < c.end);
    if (hit) el.dispatchEvent(new CustomEvent('pick', { detail: hit.id }));
  });
  el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) seek(e); });
  el.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d || app.mode !== 'edit') return;
    e.preventDefault();
    video.currentTime = Math.max(0, Math.min(app.duration, video.currentTime + d * (e.shiftKey ? 5 : 0.5)));
  });

  const draw = () => {
    const t = video.currentTime;
    const zoom = num('zoom');
    if (!video.paused) {
      const x = t * zoom - el.scrollLeft;
      if (x < 0 || x > el.clientWidth * 0.8) el.scrollLeft = t * zoom - el.clientWidth * 0.2;
    }
    if (!dirty && t === lastT) return;
    if (Math.floor(t) !== Math.floor(lastT)) { el.setAttribute('aria-valuenow', String(Math.round(t))); el.setAttribute('aria-valuetext', formatTime(t)); }
    dirty = false; lastT = t;
    const W = el.clientWidth, H = el.clientHeight, dpr = devicePixelRatio;
    if (!W || !H) return;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    }
    const g = canvas.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = css.surface; g.fillRect(0, 0, W, H);
    const off = el.scrollLeft, a = off / zoom, b = (off + W) / zoom;
    const size = Math.max(10, parseFloat(css['ui-size']) * 0.82);
    g.font = `${size}px ${css['ui-font']}`; g.textBaseline = 'middle';

    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * zoom > 70) ?? 600;
    const ruler = size + 6;
    for (let s = Math.floor(a / step) * step; s < b; s += step) {
      const x = Math.round(s * zoom - off) + 0.5;
      g.strokeStyle = css.line; g.lineWidth = 1; g.beginPath(); g.moveTo(x, ruler - 5); g.lineTo(x, ruler); g.stroke();
      g.fillStyle = css.muted; g.fillText(step < 1 ? formatTime(s).slice(0, -2) : formatTime(s).slice(0, -4), x + 4, ruler / 2);
    }
    const capH = size + 12, top = ruler + 2, waveTop = top + capH + 3, mid = (waveTop + H) / 2, amp = Math.max(4, (H - waveTop) / 2 - 2);
    for (const c of app.captions) {
      if (c.end < a || c.start > b) continue;
      const x = c.start * zoom - off, w = Math.max(2, (c.end - c.start) * zoom - 1);
      const sel = c.id === app.selected, fast = readingRate(c) > num('maxRate');
      g.fillStyle = sel ? css.accent : css.line; g.globalAlpha = sel ? 0.28 : 0.5; g.fillRect(x, top, w, capH); g.globalAlpha = 1;
      g.fillStyle = fast ? css.warn : sel ? css.accent : css.muted; g.fillRect(x, top, Math.min(3, w), capH);
      if (w > 24) { g.save(); g.beginPath(); g.rect(x, top, w - 4, capH); g.clip(); g.fillStyle = css.text; g.fillText(c.text.replace(/\s+/g, ' '), x + 8, top + capH / 2 + 1); g.restore(); }
    }
    g.fillStyle = css.accent;
    for (const s of segs) {
      const take = takes.get(s.takeId);
      if (!take || s.to < a || s.from > b) continue;
      let p = cache.get(take);
      if (!p) cache.set(take, (p = peaks(take)));
      const start = take.start + syncSeconds();
      const x0 = Math.max(0, Math.floor(Math.max(s.from, start) * zoom - off)), x1 = Math.min(W, Math.min(s.to, start + p.length / 100) * zoom - off);
      for (let x = x0; x < x1; x++) {
        let v = 0;
        const k0 = Math.floor(((x + off) / zoom - start) * 100), k1 = Math.max(k0 + 1, Math.floor(((x + 1 + off) / zoom - start) * 100));
        for (let k = Math.max(0, k0); k < k1 && k < p.length; k++) v = Math.max(v, p[k]);
        const y = Math.max(0.5, Math.sqrt(v) * amp);
        g.fillRect(x, mid - y, 1, y * 2);
      }
    }
    g.fillStyle = app.mode === 'recording' ? css.record : css.text;
    g.fillRect(Math.round(t * zoom - off) - 1, 0, 2, H);
  };
  return { el, draw, refresh };
}
