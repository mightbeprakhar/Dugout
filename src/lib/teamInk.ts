// Team colours on the dark broadcast rows. A team code or name drawn on a body row must reach 4.5:1,
// so dark franchise colours get a lighter shade of the same hue; a highlighted row (team colour
// behind) uses the team's onPrimary, or black or white when that pair falls short.

export const ROW_BG = '#18245f'; // the body row at full opacity: the lightest a row can look
const FIXED: Record<string, string> = { '#2f5be8': '#7d9dff', '#8150cc': '#b48cff' }; // DC, KKR: as in the design

function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const f = h.length === 3 ? h.split('').map(c => c + c).join('') : h.slice(0, 6);
  const n = parseInt(f, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (c: number[]) => '#' + c.map(x => Math.round(x).toString(16).padStart(2, '0')).join('');

export function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

const cache = new Map<string, string>();

/** The team colour, lightened just enough to read on a dark row. */
export function teamInk(primary: string): string {
  const key = primary.toLowerCase();
  const fixed = FIXED[key];
  if (fixed) return fixed;
  const hit = cache.get(key);
  if (hit) return hit;
  const base = rgb(key);
  let out = key;
  for (let t = 0; t <= 1.0001 && contrast(out, ROW_BG) < 4.5; t += 0.04) {
    out = toHex(base.map(v => v + (255 - v) * t));
  }
  cache.set(key, out);
  return out;
}

type Colors = { primary: string; onPrimary: string };

/** A block filled with the team colour (the highlighted row, the leader block, the SOLD stamp) and
 *  the text on it. The team's own onPrimary when it reads at 4.5:1; else black or white, and if
 *  neither does, the fill is darkened a touch until white text reads. */
export function teamFill(colors: Colors): { bg: string; fg: string } {
  const { primary, onPrimary } = colors;
  if (contrast(onPrimary, primary) >= 4.5) return { bg: primary, fg: onPrimary };
  if (contrast('#ffffff', primary) >= 4.5) return { bg: primary, fg: '#ffffff' };
  if (contrast('#050819', primary) >= 4.5) return { bg: primary, fg: '#050819' };
  const base = rgb(primary);
  let bg = primary;
  for (let t = 0.04; t <= 1 && contrast('#ffffff', bg) < 4.5; t += 0.04) bg = toHex(base.map(v => v * (1 - t)));
  return { bg, fg: '#ffffff' };
}
