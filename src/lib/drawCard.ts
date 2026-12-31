// The shared squad card as a picture. layoutCard() works out where everything goes, given a way to measure text, and
// returns a list of things to paint: pure, so tests check every squad with the real font's widths and no browser.
// renderCard() loads the fonts, paints that list on a canvas in the player's own browser and returns a PNG.
//
// No player photos (their licences ask for a credit there's no room for) and no logos: colours and short names only.

import type { Role } from '../engine/types';
import { money } from './format';
import { shortName, SITE, type CardPlayer, type SquadCardModel } from './squadCard';
import { teamFill } from './teamInk';

export type CardShape = 'post' | 'wide';
/** A post for WhatsApp and Instagram, and the shape link previews use. */
export const CARD_SIZE: Record<CardShape, { w: number; h: number }> = { post: { w: 1080, h: 1350 }, wide: { w: 1200, h: 630 } };

export type Measure = (text: string, size: number, weight: number) => number;
type Paint = string | { from: string; to: string; across?: boolean };
export type Op =
  | { k: 'rect'; x: number; y: number; w: number; h: number; fill: Paint }
  | { k: 'poly'; pts: [number, number][]; fill?: Paint; line?: string; lw?: number }
  | { k: 'icon'; icon: keyof typeof ICONS; x: number; y: number; size: number; color: string }
  /** `x` is the left edge whatever the alignment was; `y` the baseline. */
  | { k: 'text'; text: string; x: number; y: number; w: number; size: number; weight: number; color: string; /** The space it was given. */ box: [number, number] };

const C = { night: '#070b26', deep: '#020309', white: '#ffffff', fg2: '#c4d6ff', muted: '#8fb0e8', cyan: '#29b6ff', amber: '#e8b53a', blueHi: '#2a6fe0', blueLo: '#1a4fb8', row: '#121c4c', row2: '#0e1640', rule: '#2a3a78' };

/** Drawn in a 24-unit box: `f` is filled, `s` stroked. The plane marks overseas players, as ✈ does on screen (not in the font). */
export const ICONS = {
  BAT: { f: 'M2.6 18.4 12.6 7.6 16.6 11.6 5.8 21.6Z', s: 'M14.8 9.4 20.8 3.2' },
  WK: { f: '', s: 'M6 8V22M12 8V22M18 8V22M5 4.6H11.2M12.8 4.6H19' },
  AR: { f: 'M1.6 15.4 9.6 6.6 13 10 4.2 18ZM17.5 12.8A4.6 4.6 0 1 1 17.49 12.8Z', s: 'M11.6 8 16.6 2.8' },
  PACE: { f: 'M15.5 5A7 7 0 1 1 15.49 5Z', s: 'M1 7.5H7M0.8 12H5.5M1 16.5H7' },
  SPIN: { f: 'M12 7.4A4.6 4.6 0 1 1 11.99 7.4Z', s: 'M3 14.5A9.3 9.3 0 0 1 19 6M19.6 1.6V6.6H14.4M21 9.8A9.3 9.3 0 0 1 5.4 18.6' },
  plane: { f: 'M12 1.5 13.6 4V9L22 14V16.4L13.6 13.8V18.6L16 20.6V22.4L12 21.2 8 22.4V20.6L10.4 18.6V13.8L2 16.4V14L10.4 9V4Z', s: '' },
} satisfies Record<Role | 'plane', { f: string; s: string }>;

/** Rajdhani's capitals are this tall for a size of 1: text is centred on them. */
const CAP = 0.643;

/** Makes a line fit: a little smaller, then the scorecard form of a name, then smaller still, then cut. */
export function fitText(measure: Measure, text: string, size: number, weight: number, max: number, short?: string): { text: string; size: number; w: number } {
  const at = (t: string, s: number) => ({ text: t, size: s, w: measure(t, s, weight) });
  const shrink = (t: string, floor: number) => {
    const full = at(t, size);
    if (full.w <= max) return full;
    const s = Math.floor(size * (max / full.w) * 10) / 10;
    return s >= size * floor ? at(t, s) : null;
  };
  const fits = shrink(text, short && short !== text ? 0.84 : 0.7) ?? (short ? shrink(short, 0.7) : null);
  if (fits) return fits;
  let cut = short ?? text;
  const s = size * 0.7;
  while (cut.length > 1 && measure(`${cut}…`, s, weight) > max) cut = cut.slice(0, -1).trimEnd();
  return at(`${cut}…`, s);
}

export function layoutCard(m: SquadCardModel, shape: CardShape, measure: Measure): Op[] {
  const { w: W, h: H } = CARD_SIZE[shape], post = shape === 'post', ops: Op[] = [];
  const rect = (x: number, y: number, w: number, h: number, fill: Paint) => ops.push({ k: 'rect', x, y, w, h, fill });
  /** Text in the space from x0 to x1, centred on cy by its capitals. Returns where it ends. */
  const text = (s: string, x0: number, x1: number, cy: number, size: number, o: { weight?: number; color?: string; right?: boolean; short?: string; keepCase?: boolean } = {}): number => {
    const up = (t: string) => (o.keepCase ? t : t.toUpperCase()), weight = o.weight ?? 700;
    const f = fitText(measure, up(s), size, weight, x1 - x0, o.short === undefined ? undefined : up(o.short));
    const x = o.right ? x1 - f.w : x0;
    ops.push({ k: 'text', text: f.text, x, y: cy + (f.size * CAP) / 2, w: f.w, size: f.size, weight, color: o.color ?? C.white, box: [x0, x1] });
    return x + f.w;
  };
  /** The game's panel: two corners cut, with a cyan frame. */
  const panel = (x: number, y: number, w: number, h: number, cut: number, fill: string, line?: string) => ops.push({ k: 'poly', pts: [[x, y], [x + w - cut, y], [x + w, y + cut], [x + w, y + h], [x + cut, y + h], [x, y + h - cut]], fill, ...(line ? { line, lw: 2 } : {}) });
  const fade = (x: number, y: number, w: number) => { rect(x, y, w / 2, 3, { from: C.cyan, to: '#0b2b5a', across: true }); rect(x + w / 2, y, w / 2, 3, { from: '#0b2b5a', to: C.cyan, across: true }); };

  // the night, with the franchise's colour along the top
  rect(0, 0, W, H, { from: C.night, to: C.deep });
  rect(0, 0, W, post ? 12 : 8, m.team.colors.primary);
  const L = post ? 48 : 36, R = W - L;
  const headY = post ? 58 : 39, headSize = post ? 40 : 28;
  const wordEnd = text('Dugout', L, L + 260, headY, headSize);
  text(m.title, wordEnd + 40, R, headY, post ? 34 : 24, { right: true, color: C.cyan });
  fade(L, post ? 88 : 62, W - 2 * L);

  /** Short name and colours, with whose squad it is. */
  const fill = teamFill(m.team.colors);
  const header = (x: number, y: number, w: number, h: number) => {
    const wide = w > 600, pad = wide ? 32 : 22;
    panel(x, y, w, h, wide ? 24 : 18, fill.bg);
    if (wide) {
      const end = text(m.team.id, x + pad, x + pad + 400, y + h / 2, 136, { color: fill.fg });
      if (m.owner) text(m.owner, end + 40, x + w - pad, y + h * 0.38, 54, { color: fill.fg, right: true });
      text(m.team.name, end + 40, x + w - pad, m.owner ? y + h * 0.74 : y + h / 2, m.owner ? 30 : 44, { color: fill.fg, right: true, weight: 600 });
    } else {
      text(m.team.id, x + pad, x + w - pad, y + h * 0.33, 84, { color: fill.fg });
      if (m.owner) text(m.owner, x + pad, x + w - pad, y + h * 0.66, 30, { color: fill.fg });
      text(m.team.name, x + pad, x + w - pad, y + h * (m.owner ? 0.86 : 0.76), 20, { color: fill.fg, weight: 600 });
    }
  };
  const stats = (x: number, y: number, w: number, perRow: number, rowH: number, label: number, value: number) => m.stats.forEach((s, i) => {
    const cw = w / perRow, cx = x + (i % perRow) * cw, cy = y + Math.floor(i / perRow) * rowH, h = rowH - (perRow < m.stats.length ? 14 : 0);
    rect(cx, cy, 4, h, C.cyan);
    text(s.label, cx + 16, cx + cw - 10, cy + h * 0.2, label, { weight: 600, color: C.fg2 });
    text(s.value, cx + 16, cx + cw - 10, cy + h * 0.68, value);
  });

  const price = (p: CardPlayer) => (p.priceLakh === null ? m.keptWord : money(p.priceLakh));
  /** The broadcast table: blue header, rows between amber brackets. */
  const table = (x: number, y: number, w: number, k: number, headH: number, rowH: number) => {
    const r = x + w, h = headH + (m.xi.length ? rowH * m.xi.length : 88 * k), size = Math.min(36 * k, rowH * 0.68), small = 20 * k;
    rect(x, y, w, headH, { from: C.blueHi, to: C.blueLo });
    text('Likely XI', x + 20 * k, x + w / 2, y + headH / 2, 26 * k);
    text('Price', x + w / 2, r - 20 * k, y + headH / 2, 26 * k, { right: true });
    m.xi.forEach((p, i) => {
      const top = y + headH + i * rowH, cy = top + rowH / 2;
      rect(x, top, w, rowH, i % 2 ? C.row2 : C.row);
      if (i) rect(x, top, w, 1, C.rule);
      text(String(i + 1), x + 18 * k, x + 54 * k, cy, size * 0.8, { color: C.muted, weight: 600 });
      ops.push({ k: 'icon', icon: p.role, x: x + 62 * k, y: cy - 16 * k, size: 32 * k, color: C.cyan });
      const end = text(p.name, x + 112 * k, r - (p.overseas ? 372 : 336) * k, cy, size, { short: shortName(p.name) });
      if (p.overseas) ops.push({ k: 'icon', icon: 'plane', x: end + 10 * k, y: cy - 12 * k, size: 24 * k, color: C.cyan });
      text(p.role, r - 322 * k, r - 252 * k, cy, small, { color: C.muted, weight: 600 });
      if (p.kept && p.priceLakh !== null) text(m.keptWord, r - 244 * k, r - 184 * k, cy, small, { color: C.amber, weight: 600 });
      text(price(p), r - 176 * k, r - 20 * k, cy, size, { right: true, ...(p.priceLakh === null ? { color: C.amber } : {}) });
    });
    if (!m.xi.length) text('Nobody signed', x + 20 * k, r - 20 * k, y + headH + 44 * k, 30 * k, { color: C.muted, weight: 600 });
    rect(x, y, 5 * k, h, C.amber); // the brackets
    rect(r - 5 * k, y, 5 * k, h, C.amber);
    for (const yy of [y, y + h - 5 * k]) { rect(x, yy, 26 * k, 5 * k, C.amber); rect(r - 26 * k, yy, 26 * k, 5 * k, C.amber); }
    return y + h;
  };
  const bench = (x: number, y: number, w: number, rowH: number, size: number, most: number) => {
    const all = m.bench.length > most ? m.bench.slice(0, most - 1) : m.bench, gap = post ? 30 : 22, cw = (w - 2 * gap) / 3;
    const cell = (i: number) => ({ cx: x + (i % 3) * (cw + gap), cy: y + Math.floor(i / 3) * rowH + rowH / 2 });
    all.forEach((p, i) => {
      const { cx, cy } = cell(i), cost = fitText(measure, price(p).toUpperCase(), size, 600, cw * 0.4);
      text(p.name, cx, cx + cw - cost.w - 8, cy, size, { weight: 600, color: C.fg2, short: shortName(p.name) });
      text(price(p), cx + cw - cost.w, cx + cw, cy, size, { weight: 600, color: C.muted, right: true });
    });
    if (all.length < m.bench.length) { const { cx, cy } = cell(all.length); text(`and ${m.bench.length - all.length} more`, cx, cx + cw, cy, size, { weight: 600, color: C.muted }); }
  };
  const made = `Made with Dugout · ${SITE}`;

  if (post) {
    header(L, 112, R - L, 150);
    stats(L, 286, R - L, m.stats.length, 86, 24, 46);
    if (m.result) text(m.result, L, R, 408, 30, { color: C.amber });
    const top = m.result ? 440 : 396, foot = 1282, head = 42, rows = Math.min(9, Math.ceil(m.bench.length / 3)), benchH = rows ? 50 + rows * 26 : 0;
    const end = table(L, top, R - L, 1, head, Math.min(56, (foot - 14 - top - head - benchH) / 11));
    if (rows) {
      text('Bench', L, L + 200, end + 30, 24, { color: C.cyan });
      bench(L, end + 48, R - L, 26, 21, 27);
    }
    fade(L, foot, R - L);
    text(made, L, R, foot + 34, 24, { weight: 600, color: C.muted, keepCase: true });
  } else {
    const side = 352, x = L + side + 28, foot = 588;
    header(L, 84, side, 188);
    stats(L, 296, side, 2, 92, 18, 32);
    if (m.result) {
      const [what, ...how] = m.result.split(/: | · /); // two short lines rather than one tiny one
      text(what!, L, L + side, 498, how.length ? 20 : 24, { color: how.length && m.result.includes(': ') ? C.fg2 : C.amber });
      if (how.length) text(how.join(' · '), L, L + side, 530, 24, { color: C.amber });
    }
    const end = table(x, 84, R - x, 0.68, 30, 32);
    if (m.bench.length) {
      text('Bench', x, x + 100, end + 16, 16, { color: C.cyan });
      bench(x, end + 27, R - x, 18.5, 15, 15);
    }
    fade(L, foot, R - L);
    text(made, L, R, foot + 22, 18, { weight: 600, color: C.muted, keepCase: true });
  }
  return ops;
}

const WEIGHTS = [600, 700];
const font = (size: number, weight: number) => `${weight} ${size}px Rajdhani, sans-serif`;

/** Every weight, and every file of it these words need: the rupee sign comes in one of its own. Throws rather than let a card be drawn in another font. */
async function loadFonts(words: string): Promise<void> {
  const got = await Promise.all(WEIGHTS.map(w => document.fonts.load(font(40, w), words)));
  if (got.some(faces => !faces.length) || !WEIGHTS.every(w => document.fonts.check(font(40, w), 'Dugout ₹'))) throw new Error('The card’s font didn’t load');
}

const wordsOf = (m: SquadCardModel) => JSON.stringify(m) + JSON.stringify(m).toUpperCase() + `0123456789₹…${SITE}`;

export async function renderCard(m: SquadCardModel, shape: CardShape): Promise<Blob> {
  await loadFonts(wordsOf(m));
  const { w, h } = CARD_SIZE[shape], canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  if (!g) throw new Error('This browser can’t draw the card');
  const measure: Measure = (t, size, weight) => { g.font = font(size, weight); return g.measureText(t).width; };
  for (const op of layoutCard(m, shape, measure)) {
    if (op.k === 'text') {
      g.font = font(op.size, op.weight);
      g.fillStyle = op.color;
      g.fillText(op.text, op.x, op.y);
    } else if (op.k === 'icon') {
      const { f, s } = ICONS[op.icon];
      g.save();
      g.translate(op.x, op.y);
      g.scale(op.size / 24, op.size / 24);
      g.fillStyle = g.strokeStyle = op.color;
      g.lineWidth = 2.4;
      g.lineCap = 'round';
      if (f) g.fill(new Path2D(f));
      if (s) g.stroke(new Path2D(s));
      g.restore();
    } else {
      const pts: [number, number][] = op.k === 'poly' ? op.pts : [[op.x, op.y], [op.x + op.w, op.y], [op.x + op.w, op.y + op.h], [op.x, op.y + op.h]];
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      if (typeof op.fill === 'string') g.fillStyle = op.fill;
      else if (op.fill && op.k === 'rect') {
        const grad = g.createLinearGradient(op.x, op.y, op.fill.across ? op.x + op.w : op.x, op.fill.across ? op.y : op.y + op.h);
        grad.addColorStop(0, op.fill.from);
        grad.addColorStop(1, op.fill.to);
        g.fillStyle = grad;
      }
      if (op.fill) g.fill();
      if (op.k === 'poly' && op.line) { g.strokeStyle = op.line; g.lineWidth = op.lw ?? 2; g.stroke(); }
    }
  }
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not draw the card'))), 'image/png'));
}
