// Text widths in the real font, without a browser: reads the advance widths out of the site's own Rajdhani files.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

interface Face { upm: number; capHeight: number; width: (cp: number) => number | null }

function readWoff(file: string): Face {
  const b = readFileSync(file), t: Record<string, Buffer> = {};
  for (let i = 0, n = b.readUInt16BE(12); i < n; i++) {
    const o = 44 + i * 20, at = b.readUInt32BE(o + 4), packed = b.readUInt32BE(o + 8), full = b.readUInt32BE(o + 12), raw = b.subarray(at, at + packed);
    t[b.toString('latin1', o, o + 4)] = packed < full ? inflateSync(raw) : raw;
  }
  const metrics = t.hhea!.readUInt16BE(34), hmtx = t.hmtx!, cmap = t.cmap!, glyphs = new Map<number, number>();
  for (let i = 0, n = cmap.readUInt16BE(2); i < n; i++) {
    const s = cmap.readUInt32BE(4 + i * 8 + 4);
    if (cmap.readUInt16BE(s) !== 4) continue;
    const seg = cmap.readUInt16BE(s + 6) / 2, end = s + 14, start = end + seg * 2 + 2, delta = start + seg * 2, range = delta + seg * 2;
    for (let k = 0; k < seg; k++) {
      const from = cmap.readUInt16BE(start + k * 2), to = cmap.readUInt16BE(end + k * 2), r = cmap.readUInt16BE(range + k * 2);
      for (let c = from; c <= to && c < 0xffff; c++) {
        const g = r ? cmap.readUInt16BE(range + k * 2 + r + (c - from) * 2) : c;
        if (g || !r) glyphs.set(c, (g + (r && !g ? 0 : cmap.readUInt16BE(delta + k * 2))) & 0xffff);
      }
    }
  }
  return {
    upm: t.head!.readUInt16BE(18), capHeight: t['OS/2']!.readInt16BE(88),
    width: cp => { const g = glyphs.get(cp); return g === undefined ? null : hmtx.readUInt16BE(Math.min(g, metrics - 1) * 4); },
  };
}

const faces = new Map<number, Face[]>();
export const facesOf = (weight: number): Face[] => {
  if (!faces.has(weight)) faces.set(weight, ['latin', 'latin-ext'].map(s => readWoff(join(import.meta.dirname, `../../node_modules/@fontsource/rajdhani/files/rajdhani-${s}-${weight}-normal.woff`))));
  return faces.get(weight)!;
};

/** Is every character in the font? One that isn't would be drawn in whatever the phone has. */
export const inFont = (s: string, weight: number): boolean => [...s].every(ch => facesOf(weight).some(f => f.width(ch.codePointAt(0)!) !== null));

export function measure(s: string, size: number, weight: number): number {
  let w = 0;
  for (const ch of s) {
    const f = facesOf(weight).find(x => x.width(ch.codePointAt(0)!) !== null);
    w += f ? f.width(ch.codePointAt(0)!)! / f.upm : 1; // a stranger to the font: allow a full em
  }
  return w * size;
}
