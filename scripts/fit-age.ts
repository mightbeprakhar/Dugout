// How players' next seasons compare with their records as they get older: npx tsx scripts/fit-age.ts <sources-dir>
//
// For everyone in the T20 archive with a date of birth (data/players/born.json) and every 1 December from 2010 to
// 2024: the rating model's layers on that date (engine/rating.ts, the season curve's TRUST), and what he did in the
// 12 months after. Prints, by age: what the record alone predicted and what came, then the baseline that makes
// the forecast come true on average for older players, against the same sum for the younger ones (rating.ts OLD).
// No player is treated by name, and what it prints are constants for everyone.
//
// Matches are counted as ratings count them; each player-season weighs by the balls it holds next year, up to 300.
// Players who stop playing leave no next season, so the drop measured here is that of the ones still picked.

import { join } from 'node:path';
import { BASELINE, layersOf, longValueOf, OLD, REPLACEMENT, SCALE } from '../src/engine/rating';
import { readBorn } from './data/ages';
import { rateAt, rateRecord } from './data/rate';
import { readT20 } from './data/t20';

const SRC = process.argv[2];
if (!SRC) throw new Error('usage: npx tsx scripts/fit-age.ts <sources-dir>');
const dob = readBorn(true);

const t20 = readT20(join(SRC, 't20'));
interface Row { id: string; age: number; g: number; w: number; next: number; long: number; recent: number; c: number; k: number; eff: number }
const rows: Row[] = [];
for (let y = 2010; y <= 2024; y++) {
  const date = `${y}-12-01`, end = `${y + 1}-12-01`;
  for (const [id, b] of dob) {
    const list = t20.people.get(id);
    if (!list?.some(l => l.date < date) || !list.some(l => l.date >= date && l.date < end)) continue;
    const r = rateAt(t20, id, date, {}), o = rateRecord(t20, id, end, { from: date });
    if (!r || !o || r.g > 2) continue;
    const line = { bat: 0, bowl: 0, m: 0, ...r }, x = layersOf(line), bat = x.side === 'bat', L = longValueOf(line);
    // next season on the same side, second skill as the model counts it: left out, it moves both sides alike
    const next = bat ? (o.vb + REPLACEMENT.bat * o.bpm) / SCALE.bat : (o.vw + REPLACEMENT.bowl * o.wpm) / SCALE.bowl;
    const long = bat ? L.bat : L.bowl;
    const recent = bat ? (r.vb + REPLACEMENT.bat * r.bpm) / SCALE.bat : (r.vw + REPLACEMENT.bowl * r.wpm) / SCALE.bowl;
    rows.push({ id, age: (Date.parse(date) - Date.parse(b)) / 864e5 / 365.25, g: r.g, w: Math.min(300, bat ? o.eb : o.ew), next, long, recent, c: x.wr * recent + (1 - x.wr) * x.wl * long, k: (1 - x.wr) * (1 - x.wl), eff: x.balls });
  }
}
const mean = (rs: Row[], f: (r: Row) => number) => rs.reduce((s, r) => s + r.w * f(r), 0) / rs.reduce((s, r) => s + r.w, 0);
/** The baseline that fits: least squares of next = c + k × B. */
const fitB = (rs: Row[]) => rs.reduce((s, r) => s + r.w * r.k * (r.next - r.c), 0) / rs.reduce((s, r) => s + r.w * r.k * r.k, 0);
const model = (r: Row) => r.c + r.k * BASELINE[r.g]!;
/** Standard error of a mean residual, by player. */
const se = (rs: Row[], f: (r: Row) => number) => {
  const m = mean(rs, f), W = rs.reduce((s, r) => s + r.w, 0), by = new Map<string, number>();
  for (const r of rs) by.set(r.id, (by.get(r.id) ?? 0) + r.w * (f(r) - m));
  return Math.sqrt([...by.values()].reduce((s, x) => s + x * x, 0)) / W;
};
console.log(`${rows.length} player-seasons, ${new Set(rows.map(r => r.id)).size} players`);
console.log('age      n  players  longer  recent  model   next   next − model (s.e.)');
for (const [a, b] of [[0, 21], [21, 24], [24, 27], [27, 30], [30, 32], [32, 34], [34, 36], [36, 38], [38, 40], [40, 60], [36, 60]] as const) {
  const rs = rows.filter(r => r.age >= a && r.age < b), d = (r: Row) => r.next - model(r);
  if (rs.length) console.log(`${`${a}–${b === 60 ? '' : b}`.padEnd(6)} ${String(rs.length).padStart(4)} ${String(new Set(rs.map(r => r.id)).size).padStart(7)}  ${[mean(rs, r => r.long), mean(rs, r => r.recent), mean(rs, model), mean(rs, r => r.next)].map(x => x.toFixed(2).padStart(6)).join(' ')}   ${mean(rs, d).toFixed(3).padStart(6)} (${se(rs, d).toFixed(3)})`);
}
/** By how much the last layer is too high for these players, all standings together. */
const shift = (rs: Row[]) => rs.reduce((s, r) => s + r.w * r.k * (r.next - model(r)), 0) / rs.reduce((s, r) => s + r.w * r.k * r.k, 0);
for (const from of [34, 35, 36, 37, 38]) {
  const old = rows.filter(r => r.age >= from), young = rows.filter(r => r.age < from);
  console.log(`${from}+: baseline that fits, by standing: ${[0, 1, 2].map(g => { const o = old.filter(r => r.g === g), y = young.filter(r => r.g === g); return `${BASELINE[g]} → ${fitB(o).toFixed(2)} (younger: ${fitB(y).toFixed(2)}; n ${o.length})`; }).join('   ')}   drop against the younger: ${(shift(young) - shift(old)).toFixed(3)}`);
}
// the younger ones' own shift is regression to the mean that CURVE already takes out; only the difference is age
console.log(`rating.ts OLD: ${OLD.age}+ drop ${OLD.drop}`);
