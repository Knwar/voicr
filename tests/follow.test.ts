import { describe, expect, it } from 'vitest';
import { advance, alike, words } from '../src/follow';

const TEXT = `Welcome back to the channel. Today we are making a tiny desk lamp with twenty five parts.
Start with the base, and keep the cable clear of the screws. [show the base]
Next, take the arm and slide it into the base until it clicks. Do not force it.
Now fit the bulb, and keep your fingers off the glass. The bulb should turn without any force.
That is the whole build. If it helped, tell me what you want to see next week.`;
const script = words(TEXT).filter((w) => !w.cue).map((w) => w.text);
const say = (s: string) => words(s).map((w) => w.text);
/** Feeds speech in one word at a time, as interim results do, and returns every place visited. */
const read = (heard: string[], pos = 0) => heard.map((_, i) => (pos = advance(script, pos, heard.slice(0, i + 1))));
const at = (phrase: string) => { const p = say(phrase); return script.findIndex((_, i) => p.every((w, k) => script[i + k] === w)) + p.length; };

describe('following a reader', () => {
  it('tracks a clean read word by word', () => expect(read(script)).toEqual(script.map((_, i) => i + 1)));
  it('is not confused by lines that look alike', () => {
    const lines = words(Array.from({ length: 12 }, (_, i) => `Then click the ${['red', 'blue', 'green'][i % 3]} button and wait for step ${i} to finish.`).join(' ')).map((w) => w.text);
    let p = 0;
    expect(lines.map((_, i) => (p = advance(lines, p, lines.slice(0, i + 1))))).toEqual(lines.map((_, i) => i + 1));
  });
  it('skips notes in brackets', () => { expect(words(TEXT).filter((w) => w.cue).map((w) => w.text)).toEqual(['show', 'the', 'base']); });
  it('copes with misheard, missing and added words', () => {
    const p = read(say('welcome back to the chanel today um we are making tiny desk lamb with 25 parts start with the bass and keep the cable clear of the screws'));
    expect(p.at(-1)).toBe(at('clear of the screws'));
    expect(p.every((x, i) => !i || x >= p[i - 1])).toBe(true);
  });
  it('waits while the reader says something else', () => {
    const pos = at('desk lamp with twenty five parts');
    expect(Math.max(...read(say('so by the way I filmed this one yesterday evening and the weather was really awful here'), pos))).toBeLessThanOrEqual(pos + 3);
  });
  it('goes back when a line is read again', () => {
    const pos = at('until it clicks');
    const heard = [...script.slice(pos - 8, pos), ...say('start with the base and keep the cable')];
    expect(advance(script, pos, heard)).toBe(at('start with the base and keep the cable'));
  });
  it('jumps ahead when lines are skipped', () => expect(read(say('now fit the bulb and keep your fingers off'), at('desk lamp')).at(-1)).toBe(at('keep your fingers off')));
  it('does not leap for one common word', () => { const pos = at('welcome back'); expect(advance(script, pos, say('the the it'))).toBeLessThanOrEqual(pos + 3); });
  it('holds still when the same result arrives again', () => { const h = script.slice(0, 20); expect(advance(script, 20, h)).toBe(20); });
  it('stays put when the recogniser takes back a word', () => expect(advance(script, 20, script.slice(0, 18))).toBe(20));
  it('works in Hindi, Punjabi, Japanese and accented text', () => {
    for (const t of ['सबसे पहले आधार से शुरू करते हैं और फिर बल्ब लगाते हैं', 'ਅਗਲੀ ਵੀਡੀਓ ਵਿੱਚ ਮਿਲਾਂਗੇ ਧੰਨਵਾਦ', '今日は小さな机のランプを作ります', 'Où est le café préféré de Zoë']) {
      const s = words(t).map((w) => w.text); let p = 0;
      for (let i = 1; i <= s.length; i++) p = advance(s, p, s.slice(0, i));
      expect(p).toBe(s.length);
    }
    expect(alike(say('café')[0], say('cafe')[0])).toBe(1);
  });
  it('is quick on a long script', () => {
    const long = Array.from({ length: 80 }, () => script).flat(); const t = performance.now();
    for (let i = 0; i < 200; i++) advance(long, 3000, script.slice(0, 8));
    expect((performance.now() - t) / 200).toBeLessThan(15);
  });
});
