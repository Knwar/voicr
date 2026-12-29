export type Depth = '16' | '24' | '32f';

/** Turns float audio into WAV sample data. */
export function encodePcm(chs: Float32Array[], depth: Depth): ArrayBuffer {
  const n = chs[0].length, c = chs.length, size = depth === '16' ? 2 : depth === '24' ? 3 : 4;
  const b = new ArrayBuffer(n * c * size);
  const v = new DataView(b);
  let o = 0;
  for (let i = 0; i < n; i++) for (const ch of chs) {
    const x = ch[i];
    if (depth === '32f') v.setFloat32(o, x, true);
    else if (depth === '24') {
      const s = Math.max(-8388608, Math.min(8388607, Math.round(x * 8388608)));
      v.setUint16(o, s & 0xffff, true); v.setInt8(o + 2, s >> 16);
    } else {
      let s = x * 32768;
      // A trace of noise hides rounding distortion. Values that already fit 16 bits pass through exactly.
      if (!Number.isInteger(s)) s += Math.random() - Math.random();
      v.setInt16(o, Math.max(-32768, Math.min(32767, Math.round(s))), true);
    }
    o += size;
  }
  return b;
}

function wavHeader(frames: number, rate: number, channels: number, depth: Depth): ArrayBuffer {
  const float = depth === '32f', size = depth === '16' ? 2 : depth === '24' ? 3 : 4;
  const head = float ? 58 : 44, bytes = frames * channels * size;
  const b = new ArrayBuffer(head);
  const v = new DataView(b);
  const s = (o: number, x: string) => [...x].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); v.setUint32(4, head - 8 + bytes + (bytes & 1), true); s(8, 'WAVEfmt ');
  v.setUint32(16, float ? 18 : 16, true); v.setUint16(20, float ? 3 : 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * channels * size, true);
  v.setUint16(32, channels * size, true); v.setUint16(34, size * 8, true);
  if (float) { s(38, 'fact'); v.setUint32(42, 4, true); v.setUint32(46, frames, true); }
  s(head - 8, 'data'); v.setUint32(head - 4, bytes, true);
  return b;
}

export const wavBlob = (parts: ArrayBuffer[], frames: number, rate: number, channels: number, depth: Depth) => {
  const bytes = parts.reduce((n, p) => n + p.byteLength, 0);
  return new Blob([wavHeader(frames, rate, channels, depth), ...parts, ...(bytes & 1 ? [new Uint8Array(1)] : [])], { type: 'audio/wav' });
};

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc32 = (d: Uint8Array) => { let c = ~0; for (const x of d) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };

/** A plain ZIP without compression, which would barely shrink audio anyway. */
export async function zip(files: { name: string; data: Blob }[]): Promise<Blob> {
  const body: BlobPart[] = [], index: BlobPart[] = [];
  let at = 0, indexSize = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = new TextEncoder().encode(f.name);
    const crc = crc32(new Uint8Array(await f.data.arrayBuffer()));
    const common = (v: DataView, o: number) => {
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint16(o + 6, time, true); v.setUint16(o + 8, date, true);
      v.setUint32(o + 10, crc, true); v.setUint32(o + 14, f.data.size, true); v.setUint32(o + 18, f.data.size, true); v.setUint16(o + 22, name.length, true);
    };
    const local = new DataView(new ArrayBuffer(30)); local.setUint32(0, 0x04034b50, true); common(local, 4);
    const central = new DataView(new ArrayBuffer(46)); central.setUint32(0, 0x02014b50, true); central.setUint16(4, 20, true); common(central, 6); central.setUint32(42, at, true);
    body.push(local.buffer, name, f.data); index.push(central.buffer, name);
    at += 30 + name.length + f.data.size; indexSize += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, indexSize, true); end.setUint32(16, at, true);
  return new Blob([...body, ...index, end.buffer], { type: 'application/zip' });
}

/** A readable file name that keeps any script but drops characters file systems reject. */
export const safeName = (s: string) => s.normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-$/, '') || 'line';
