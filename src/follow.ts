/** Finds the reader's place in a script from recognised speech. No browser APIs, so it can be tested on its own. */
export interface Word { text: string; from: number; to: number; /** A note in [brackets], shown but never spoken. */ cue: boolean }

const SPLIT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;
const TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]|\p{Script=Thai}\p{M}*|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}])[\p{L}\p{M}\p{N}'’\u200c\u200d])+/gu;

const plain = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f'’\u200c\u200d]/g, '').toLowerCase();

/** Splits text into words. Languages written without spaces go character by character. */
export function words(text: string): Word[] {
  const cues = [...text.matchAll(/\[[^\]\n]*\]/g)].map((m) => [m.index, m.index + m[0].length]);
  return [...text.matchAll(TOKEN)].filter((m) => plain(m[0])).map((m) => ({
    text: plain(m[0]), from: m.index, to: m.index + m[0].length, cue: cues.some(([a, b]) => m.index >= a && m.index < b),
  }));
}

/** 1 for the same word, 0.7 for a near miss such as "colour" and "color", 0 otherwise. */
export function alike(a: string, b: string): number {
  if (a === b) return 1;
  const n = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > n * 0.34) return 0;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] <= n * 0.34 ? 0.7 : 0;
}

const TAIL = 8, BACK = 80, AHEAD = 150;
const weight = (w: string) => (w.length <= 3 || SPLIT.test(w) ? 0.6 : 1);
const gap = (n: number) => Math.min(3, 0.35 * n);

/**
 * Lines the last few words heard up with the script around `pos` (the number of words already read)
 * and returns the new place. Moving on by a word or two needs little evidence. Jumping back to
 * repeat a line, or skipping ahead, needs several matching words, so a stray word cannot throw it.
 */
export function advance(script: string[], pos: number, heard: string[]): number {
  const tail = heard.slice(-TAIL), lo = Math.max(0, pos - BACK), hi = Math.min(script.length, pos + AHEAD);
  const cells: { i: number; j: number; score: number; hits: number }[] = [];
  let best = { score: 0, j: pos - 1 };
  for (let i = 0; i < tail.length; i++) {
    const before = cells.length;
    for (let j = lo; j < hi; j++) {
      const like = alike(tail[i], script[j]);
      if (!like) continue;
      const w = like * weight(script[j]);
      let from = -(j > pos + 1 ? gap(j - pos) : j < pos - TAIL ? 1 : 0), hits = 0;
      for (let k = 0; k < before; k++) {
        const c = cells[k];
        if (c.j >= j) continue;
        const s = c.score - 0.3 * (i - c.i - 1) - gap(j - c.j - 1);
        if (s > from) { from = s; hits = c.hits; }
      }
      const cell = { i, j, score: from + w, hits: hits + 1 };
      cells.push(cell);
      const d = j + 1 - pos;
      const total = cell.score - 0.3 * (tail.length - 1 - i);
      const enough = d >= 0 && d <= 3 ? total >= 0.3 : d > 0 && d <= 10 ? cell.hits >= 2 && total >= 0.9 : cell.hits >= 4 && total >= 1.8;
      // Between equally good places, the nearest wins.
      if (enough && (total > best.score + 1e-9 || (Math.abs(total - best.score) < 1e-9 && Math.abs(d) < Math.abs(best.j + 1 - pos)))) best = { score: total, j };
    }
  }
  const to = best.j + 1;
  // Recognisers rewrite their last few words as they go. That is not the reader going back.
  return to < pos && pos - to < 4 ? pos : to;
}
