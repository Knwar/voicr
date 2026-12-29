const HALF = 32;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const cache = new Map<string, Resampler>();

/**
 * Reads audio recorded at one rate on the frame grid of another. Equal rates return the samples untouched.
 * Otherwise a windowed-sinc filter is used, which keeps the top of the voice that straight-line blending dulls.
 */
export class Resampler {
  private den: number;
  private step: number;
  private table: Float32Array | null = null;
  readonly reach: number;
  static get(src: number, dst: number) {
    const k = src + '>' + dst;
    let r = cache.get(k);
    if (!r) cache.set(k, (r = new Resampler(src, dst)));
    return r;
  }
  private constructor(src: number, dst: number) {
    const g = gcd(Math.round(src), Math.round(dst));
    this.step = Math.round(src) / g; this.den = Math.round(dst) / g;
    this.reach = this.den === 1 && this.step === 1 ? 0 : HALF;
    if (!this.reach) return;
    // When going down in rate, everything above the new limit has to be removed or it folds back as noise.
    const cut = Math.min(1, dst / src) * 0.96;
    this.table = new Float32Array(this.den * HALF * 2);
    for (let p = 0; p < this.den; p++) {
      let sum = 0;
      for (let j = 0; j < HALF * 2; j++) {
        const x = j - HALF + 1 - p / this.den;
        const w = x / HALF;
        const win = Math.abs(w) >= 1 ? 0 : 0.35875 + 0.48829 * Math.cos(Math.PI * w) + 0.14128 * Math.cos(2 * Math.PI * w) + 0.01168 * Math.cos(3 * Math.PI * w);
        const v = (x === 0 ? cut : Math.sin(Math.PI * x * cut) / (Math.PI * x)) * win;
        this.table[p * HALF * 2 + j] = v; sum += v;
      }
      for (let j = 0; j < HALF * 2; j++) this.table[p * HALF * 2 + j] /= sum;
    }
  }
  /** Value at output frame n. `base` is the source frame number of data[0]. */
  at(data: Float32Array | Int16Array, base: number, n: number): number {
    if (!this.table) return data[n - base] ?? 0;
    const num = n * this.step;
    const k = Math.floor(num / this.den);
    const row = (num - k * this.den) * HALF * 2;
    const first = k - base - HALF + 1;
    let v = 0;
    for (let j = Math.max(0, -first), end = Math.min(HALF * 2, data.length - first); j < end; j++) v += data[first + j] * this.table[row + j];
    return v;
  }
}
