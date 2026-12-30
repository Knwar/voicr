import { describe, expect, it } from 'vitest';
import { captionAt, formatTime, parseCaptions, parseTime, splitScript, spreadLines, toSrt, toVtt } from '../src/captions';
import { assignTake, camTime, hearRange, lineRange, mixVoice, segments, shortList, slots, theRest, WHOLE, type Take } from '../src/voice';
import { standardRate } from '../src/export';
import { encodePcm, safeName, wavBlob, zip, type Depth } from '../src/files';
import { contrast, DEFAULTS, resolve, sanitize, THEMES, withValue } from '../src/settings';

const cap = (id: string, start: number, end: number) => ({ id, start, end, text: id });
const take = (id: string, start: number, secs: number, value = 16384, lineId?: string): Take =>
  ({ id, n: 1, start, rate: 48000, pcm: new Int16Array(secs * 48000).fill(value), lineId });

describe('camera', () => {
  it('finds the standard frame rate behind an uneven one', () => {
    expect([59.9, 50.2, 29.97, 30.4, 25.1, 23.98, 14.6].map(standardRate)).toEqual([60, 50, 30, 30, 25, 24, 30]);
  });
  it('has a picture only while its take runs, and moves with the voice sync', () => {
    const t = { ...take('a', 10, 5), cam: new Blob(), camStart: 10.2 };
    expect(camTime(t, 12)).toBeCloseTo(1.8); expect(camTime(t, 12, 0.3)).toBeCloseTo(1.5);
    expect(camTime(t, 10)).toBe(0); expect(camTime(t, 8)).toBeNull(); expect(camTime(t, 15.1)).toBeNull();
    expect(camTime(take('b', 10, 5), 12)).toBeNull(); expect(camTime(undefined, 12)).toBeNull();
  });
});

describe('captions', () => {
  it('reads SRT with CRLF, BOM, tags and multi-line text', () => {
    const c = parseCaptions('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hello</i>\r\nthere\r\n\r\n2\r\n01:00:04,000 --> 01:00:05,000\r\nਸਤ ਸ੍ਰੀ ਅਕਾਲ\r\n');
    expect(c.map((x) => [x.start, x.end, x.text])).toEqual([[1.5, 3, 'Hello\nthere'], [3604, 3605, 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ']]);
  });
  it('reads VTT with settings, notes and short times', () => {
    const c = parseCaptions('WEBVTT\n\nNOTE hi\nthere\n\nid\n00:01.000 --> 00:02.000 align:start\nA &amp; B\n');
    expect(c).toHaveLength(1);
    expect(c[0].text).toBe('A & B');
  });
  it('copes with missing blank lines and drops empty cues', () => {
    expect(parseCaptions('1\n00:00:01,000 --> 00:00:02,000\nA\n2\n00:00:02,000 --> 00:00:03,000\nB').map((x) => x.text)).toEqual(['A', 'B']);
    expect(parseCaptions('not captions')).toEqual([]);
  });
  it('round-trips', () => {
    const a = parseCaptions('1\n00:00:01,234 --> 00:00:02,345\nA < B & C\n');
    for (const f of [toSrt, toVtt]) expect(parseCaptions(f(a)).map(({ start, end, text }) => ({ start, end, text }))).toEqual([{ start: 1.234, end: 2.345, text: 'A < B & C' }]);
  });
  it('handles times', () => {
    expect(formatTime(59.9996)).toBe('01:00.000');
    expect(parseTime('1:02.5')).toBe(62.5);
    expect(parseTime('x')).toBeNull();
  });
  it('splits scripts and spreads them', () => {
    expect(splitScript('One. Two!\nThree', 'sentence')).toEqual(['One.', 'Two!', 'Three']);
    expect(splitScript('ਇੱਕ। ਦੋ।', 'sentence')).toEqual(['ਇੱਕ।', 'ਦੋ।']);
    const s = spreadLines(['a', 'bbbb'], 10);
    expect(s[1].end).toBeLessThanOrEqual(10);
    expect(captionAt(s, 0)).toBe(0);
  });
});

describe('takes', () => {
  const caps = [cap('a', 1, 2), cap('b', 3, 4), cap('c', 4, 5)];
  it('gives each line its time without gaps', () => {
    expect(slots(caps, 6)).toEqual([{ id: 'a', from: 0, to: 2.5 }, { id: 'b', from: 2.5, to: 4 }, { id: 'c', from: 4, to: 6 }]);
    expect(slots([], 6)[0].id).toBe(WHOLE);
  });
  it('does not replace a good take with a line cut short', () => {
    const c = assignTake(take('new', 0, 3.5), caps, { b: 'old' });
    expect(c).toEqual({ a: 'new', b: 'old' });
  });
  it('drops a retake into a full pass and leaves neighbours alone', () => {
    const takes = [take('p', 0, 6, 8192), take('r', 1, 4, 16384, 'b')];
    const segs = segments(caps, { a: 'p', b: 'r', c: 'p' }, takes, 6);
    expect(segs.map((s) => s.takeId)).toEqual(['p', 'r', 'p']);
    const out = new Float32Array(6 * 48000);
    mixVoice([out], 0, 48000, segs, new Map(takes.map((t) => [t.id, t])));
    const at = (t: number) => out[Math.round(t * 48000)];
    expect(at(1.5)).toBeCloseTo(0.25); expect(at(3)).toBeCloseTo(0.5); expect(at(4.5)).toBeCloseTo(0.25);
  });
  it('plays a take for its own line only', () => {
    expect(lineRange(caps, 'a', 6)).toEqual({ from: 0.5, to: 2.5 });
    expect(hearRange(caps, 'a', 6, take('p', 1, 5))).toEqual({ from: 1, to: 2.5 });
    expect(hearRange(caps, 'a', 6, take('p', 4, 1))).toBeNull();
    expect(lineRange([], WHOLE, 6)).toEqual({ from: 0, to: 6 });
    expect(lineRange([cap('late', 8, 9)], 'late', 6)).toBeNull();
  });
  it('keeps the list short and cleans up safely', () => {
    const t = ['1', '2', '3', '4', '5'].map((id) => take(id, 0, 1));
    const ids = (x: Take[]) => x.map((y) => y.id).join('');
    expect(ids(shortList(t.slice(0, 3), '1'))).toBe('123');
    expect([ids(shortList(t, '2')), ids(shortList(t, '5')), ids(shortList(t))]).toEqual(['25', '54', '54']);
    const r = theRest(t, 'a', { a: '2', b: '3' }, ['4']);
    expect([ids(r.gone), r.kept, r.elsewhere]).toEqual(['15', 2, 1]);
  });
  it('is identical whether mixed whole or in pieces', () => {
    const t = take('p', 0.3, 2); t.pcm.forEach((_, i) => (t.pcm[i] = Math.sin(i / 20) * 20000));
    const m = new Map([['p', t]]); const segs = [{ takeId: 'p', from: 0, to: 3 }];
    const whole = new Float32Array(44100); mixVoice([whole], 0.5, 44100, segs, m);
    const second = new Float32Array(22050); mixVoice([second], 1, 44100, segs, m);
    for (let i = 0; i < 22050; i += 501) expect(second[i]).toBeCloseTo(whole[i + 22050], 5);
  });
});

describe('settings', () => {
  it('rejects bad values', () => {
    const s = sanitize({ capSize: 9999, bg: 'url(x)', capFont: 'x;}', mirrorX: 'yes', theme: '__proto__', extra: 1 });
    expect(s).toEqual({ ...DEFAULTS, capSize: 140 });
  });
  it('turns a theme into a custom one when a colour changes', () => {
    const s = withValue({ ...DEFAULTS, theme: 'amber' }, 'accent', '#123456');
    expect(s.theme).toBe('custom');
    expect(resolve(s).bg).toBe(THEMES.amber.colors.bg);
    expect(resolve(s).accent).toBe('#123456');
  });
  it('ships readable themes', () => {
    for (const { colors: c } of Object.values(THEMES)) for (const [a, b] of [['text', 'bg'], ['text', 'surface'], ['muted', 'bg'], ['muted', 'surface'], ['onAccent', 'accent'], ['capColor', 'capBg'], ['capDone', 'capBg'], ['record', 'surface'], ['warn', 'surface'], ['accent', 'surface']])
      expect(contrast(String(c[a]), String(c[b])), `${a} on ${b}`).toBeGreaterThan(4.5);
  });
});

describe('sound quality', () => {
  const sine = (hz: number, rate: number, secs = 1, amp = 0.5) => Float32Array.from({ length: rate * secs }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate));
  const mix = (pcm: Take['pcm'], rate: number, out: number, start: number) => {
    const o = new Float32Array(out);
    mixVoice([o], 0, out, [{ takeId: 'x', from: 0, to: 9 }], new Map([['x', { id: 'x', n: 1, start, rate, pcm } as Take]]));
    return o;
  };
  /** Level of one tone, and everything that is not that tone, in dB against a 0.5 sine. */
  const measure = (o: Float32Array, hz: number, rate: number) => {
    const a = Math.round(rate * 0.2), n = Math.round(rate * 0.5);
    let s = 0, c = 0;
    for (let i = 0; i < n; i++) { const w = (2 * Math.PI * hz * (a + i)) / rate; s += o[a + i] * Math.sin(w); c += o[a + i] * Math.cos(w); }
    s *= 2 / n; c *= 2 / n;
    let e = 0;
    for (let i = 0; i < n; i++) { const w = (2 * Math.PI * hz * (a + i)) / rate; e += (o[a + i] - s * Math.sin(w) - c * Math.cos(w)) ** 2; }
    return { level: 20 * Math.log10(Math.hypot(s, c) / 0.5), rest: 10 * Math.log10(e / n / 0.125) };
  };
  it('copies samples exactly when rates match, wherever the take starts', () => {
    const pcm = sine(15000, 48000);
    const o = mix(pcm, 48000, 48000, 0.0123456);
    const at = Math.round(0.0123456 * 48000);
    for (let i = 2000; i < 40000; i += 77) expect(o[i + at]).toBe(pcm[i]);
  });
  it.each([[44100, 48000], [48000, 44100], [16000, 48000]])('converts %i to %i Hz without dulling or added noise', (from, to) => {
    for (const hz of [100, 1000, 5000, 10000, 15000, 18000].filter((x) => x < from * 0.42)) {
      const m = measure(mix(sine(hz, from), from, to, 0.01), hz, to);
      expect(Math.abs(m.level), `${hz} Hz level`).toBeLessThan(0.1);
      expect(m.rest, `${hz} Hz noise`).toBeLessThan(-90);
    }
  });
  it('keeps old 16-bit takes bit for bit', () => {
    const pcm = Int16Array.from({ length: 48000 }, (_, i) => Math.round(9000 * Math.sin(i / 9)));
    const out = new Int16Array(encodePcm([mix(pcm, 48000, 48000, 0)], '16'));
    expect([...out.slice(1000, 40000)]).toEqual([...pcm.slice(1000, 40000)]);
  });
  const decode = (b: ArrayBuffer, d: Depth) => { const v = new DataView(b), z = d === '16' ? 2 : d === '24' ? 3 : 4; return Float32Array.from({ length: b.byteLength / z }, (_, i) => d === '32f' ? v.getFloat32(i * 4, true) : d === '16' ? v.getInt16(i * 2, true) / 32768 : ((v.getInt8(i * 3 + 2) << 16) | v.getUint16(i * 3, true)) / 8388608); };
  it('has the noise floor each bit depth promises', () => {
    const x = sine(997, 48000);
    const floor = (d: Depth) => measure(decode(encodePcm([x], d), d), 997, 48000).rest;
    expect(floor('16')).toBeLessThan(-84); expect(floor('16')).toBeGreaterThan(-100);
    expect(floor('24')).toBeLessThan(-130); expect(floor('32f')).toBeLessThan(-130);
  });
  it('limits loud peaks except in 32-bit float', () => {
    const loud = [Float32Array.of(1.5, -1.5)];
    expect(decode(encodePcm(loud, '24'), '24')[1]).toBe(-1);
    expect(decode(encodePcm(loud, '32f'), '32f')[0]).toBe(1.5);
  });
  it('writes valid sizes and safe names', async () => {
    const b = await wavBlob([encodePcm([new Float32Array(3)], '24')], 3, 48000, 1, '24').arrayBuffer();
    expect(b.byteLength).toBe(54); expect(new DataView(b).getUint32(4, true)).toBe(46); expect(new DataView(b).getUint32(40, true)).toBe(9);
    expect(safeName('../a: b?')).toBe('a-b'); expect(safeName('ਧੰਨਵਾਦ, ਜੀ')).toBe('ਧੰਨਵਾਦ-ਜੀ');
    expect((await zip([{ name: 'a', data: new Blob(['hi']) }])).size).toBe(30 + 1 + 2 + 46 + 1 + 22);
  });
});
