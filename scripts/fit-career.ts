// Fits what career mode does to players over the years (src/career/people.ts): npm run fit:career -- <sources-dir>
// <sources-dir> holds Cricsheet's T20 archive as `t20/`, as for data:ratings. Prints, never writes:
//
// 1. Decline: each player's T20 value (league-weighted, his main skill) one year against the next, by age. A straight
//    line that bends once, weighted by balls; errors from resampling players. DECLINE is the bend at 32. The level
//    before the bend is below 0 because a good year is what earns the next one: only the bend is ageing.
// 2. Leaving the IPL: a logistic on age and rating over players of 33 and more. Compare with retireChance.
// 3. Growth: what a year did to a young player's rating by how many T20s he played (playShare), and where real
//    uncapped newcomers of 21 or younger were at 25–28 (GAIN, room).
// 4. How far ratings swing from one auction to the next, by age and rating (FORM_PULL, SETTLE, ELSEWHERE).
//
// This looks across all years, as the rating constants do: it sets general laws, never a player's own rating.
import { join } from 'node:path';
import '../src/data/all';
import bornFile from '../data/players/born.json';
import { ageOn, auctionDay } from '../src/career/people';
import { peopleOf } from '../src/career/season';
import { availableSeasons, getSeason, getSeasonMeta, getSeasonModel } from '../src/data/load';
import { CURVE, layersOf, REPLACEMENT, SCALE, type RatingInput } from '../src/engine/rating';
import { readBorn } from './data/ages';
import { rateAt, rateRecord } from './data/rate';
import { readT20 } from './data/t20';

const dir = process.argv[2];
if (!dir) { console.error('usage: npm run fit:career -- <sources-dir>'); process.exit(1); }

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map(x => (x - m) ** 2))); };
const ratingOf = (v: number) => {
  let i = 1;
  while (i < CURVE.length - 1 && v > CURVE[i]![0]) i++;
  const [x0, y0] = CURVE[i - 1]!, [x1, y1] = CURVE[i]!;
  return y0 + ((v - x0) * (y1 - y0)) / (x1 - x0);
};
/** Solves A x = b. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length, M = A.map((r, i) => [...r, b[i]!]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i; k < n; k++) if (Math.abs(M[k]![i]!) > Math.abs(M[p]![i]!)) p = k;
    [M[i], M[p]] = [M[p]!, M[i]!];
    for (let k = 0; k < n; k++) if (k !== i) { const f = M[k]![i]! / M[i]![i]!; M[k] = M[k]!.map((v, j) => v - f * M[i]![j]!); }
  }
  return M.map((r, i) => r[n]! / r[i]!);
}
/** Weighted least squares. */
const fit = (X: number[][], y: number[], w: number[]): number[] => {
  const k = X[0]!.length, ks = [...Array(k).keys()];
  return solve(ks.map(i => ks.map(j => X.reduce((a, x, r) => a + w[r]! * x[i]! * x[j]!, 0))), ks.map(i => X.reduce((a, x, r) => a + w[r]! * x[i]! * y[r]!, 0)));
};
let state = 1;
const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };

// ---------- one row per player and year of T20s ----------
interface Row { id: string; year: number; age: number; n: number; ipl: number; bat: number; bowl: number; lb: number; lw: number; side: 'bat' | 'bowl'; before: number | null; after: number; balls: number }
const t20 = readT20(join(dir, 't20')), rows: Row[] = [];
const line = (r: object) => layersOf({ bat: 0, bowl: 0, m: 0, ...r } as RatingInput)!;
for (const [id, dob] of readBorn(true)) {
  const list = t20.people.get(id);
  if (!list) continue;
  for (let year = 2008; year <= 2025; year++) {
    const from = `${year}-12-01`, to = `${year + 1}-12-01`;
    if (!list.some(l => l.date >= from && l.date < to)) continue;
    const o = rateRecord(t20, id, to, { from })!, was = rateAt(t20, id, from, {}), now = line(rateAt(t20, id, to, {})!);
    rows.push({
      id, year, age: (Date.parse(to) - Date.parse(dob)) / 864e5 / 365.25, n: o.n, ipl: o.ipl, lb: o.lb, lw: o.lw, side: now.side as Row['side'],
      bat: (o.vb + REPLACEMENT.bat * o.bpm) / SCALE.bat, bowl: (o.vw + REPLACEMENT.bowl * o.wpm) / SCALE.bowl,
      before: was ? line(was).value : null, after: now.value, balls: now.balls,
    });
  }
}
const at = new Map(rows.map(r => [`${r.id}:${r.year}`, r]));

// ---------- 1. decline ----------
interface Pair { id: string; age: number; d: number; w: number }
const pairs: Pair[] = [];
for (const r of rows) {
  const q = at.get(`${r.id}:${r.year + 1}`);
  if (!q) continue;
  const s = q.side, a = s === 'bat' ? r.lb : r.lw, b = s === 'bat' ? q.lb : q.lw;
  if (a >= 40 && b >= 40 && r.age >= 24) pairs.push({ id: r.id, age: r.age, d: q[s] - r[s], w: (a * b) / (a + b) });
}
const byPlayer = new Map<string, Pair[]>();
for (const p of pairs) byPlayer.set(p.id, [...(byPlayer.get(p.id) ?? []), p]);
const ids = [...byPlayer.keys()].sort();
const bends = (xs: Pair[], ...from: number[]) => fit(xs.map(p => [1, ...from.map(a => Math.max(0, p.age - a))]), xs.map(p => p.d), xs.map(p => p.w));
const withError = (...from: number[]) => {
  const c = bends(pairs, ...from), draws = Array.from({ length: 200 }, () => bends(ids.flatMap(() => byPlayer.get(ids[Math.floor(random() * ids.length)]!)!), ...from));
  return c.map((v, i) => `${v.toFixed(4)} ± ${sd(draws.map(d => d[i]!)).toFixed(4)}`);
};
console.log(`1. Decline: ${pairs.length} pairs of years, ${ids.length} players of 24 and more\n   change in value a year = level + more × (age − from)`);
for (const from of [30, 31, 32, 33, 34]) { const [level, more] = withError(from); console.log(`   from ${from}: level ${level}, more ${more}`); }
const [, more32, more35] = withError(32, 35);
console.log(`   a second bend at 35: ${more32} from 32 and ${more35} on top from 35`);

// ---------- 2. leaving the IPL ----------
const lastIpl = new Map<string, number>();
for (const r of rows) if (r.ipl) lastIpl.set(r.id, Math.max(lastIpl.get(r.id) ?? 0, r.year));
const old = rows.filter(r => r.year <= 2023 && r.age >= 33 && r.balls > 200 && r.ipl);
const X = old.map(r => [1, r.age - 36, (ratingOf(r.after) - 72) / 10]), left = old.map(r => Number(lastIpl.get(r.id) === r.year));
const chance = (b: number[], x: number[]) => 1 / (1 + Math.exp(-x.reduce((a, v, i) => a + v * b[i]!, 0)));
let b = [0, 0, 0];
for (let k = 0; k < 25; k++) {
  const p = X.map(x => chance(b, x)), step = fit(X, left.map((y, i) => (y - p[i]!) / (p[i]! * (1 - p[i]!))), p.map(q => q * (1 - q)));
  b = b.map((v, i) => v + step[i]!);
}
console.log(`\n2. Left the IPL after a season at 33 or more: ${old.length} seasons, log odds ${b.map(v => v.toFixed(3)).join(', ')} (36 and 72; a year; 10 points)`);
for (const age of [34, 36, 38, 40, 42]) console.log(`   ${age}: ${[62, 72, 80, 88].map(q => `rated ${q} ${(100 * chance(b, [1, age - 36, (q - 72) / 10])).toFixed(0)}%`).join(', ')}`);

// ---------- 3. growth ----------
console.log('\n3. Points gained in a year, rated under 74 before it, by T20s played');
for (const [lo, hi] of [[17, 21], [21, 24], [24, 27]] as const) {
  console.log(`   ${lo}–${hi - 1}: ${([[1, 5], [5, 10], [10, 16], [16, 99]] as const).map(([a, z]) => {
    const xs = rows.filter(r => r.before !== null && r.age >= lo && r.age < hi && ratingOf(r.before) < 74 && r.n >= a && r.n < z).map(r => ratingOf(r.after) - ratingOf(r.before!));
    return `${a}${z === 99 ? '+' : `–${z - 1}`} ${mean(xs).toFixed(1)} (${xs.length})`;
  }).join(', ')}`);
}
const born = (bornFile as unknown as { players: Record<string, { born: string }> }).players;
const paths = new Map<string, { entry: number; status: string; first: number; at: Map<number, number> }>();
for (const y of availableSeasons.filter(s => s < 3000).sort((a, z) => a - z)) for (const p of peopleOf({ data: getSeason(y), model: getSeasonModel(y), meta: getSeasonMeta(y) }).values()) {
  if (!born[p.id]) continue;
  const age = ageOn({ born: born[p.id]!.born }, auctionDay(y));
  if (!paths.has(p.id)) paths.set(p.id, { entry: y, status: p.status, first: age, at: new Map() });
  paths.get(p.id)!.at.set(age, p.rating);
}
const prime = (p: { at: Map<number, number> }) => [25, 26, 27, 28].flatMap(a => p.at.get(a) ?? []);
const kids = [...paths.values()].filter(p => p.status === 'uncapped' && p.first <= 21 && p.entry <= 2022), best = kids.map(p => Math.max(0, ...prime(p)));
console.log(`   ${kids.length} uncapped newcomers of 21 or younger, 2008–2022, rated ${mean(kids.map(p => p.at.get(p.first)!)).toFixed(0)} on average. Best at 25–28: ${[65, 75, 80, 85, 90].map(q => `${q}+ ${((100 * best.filter(v => v >= q).length) / best.length).toFixed(1)}%`).join(', ')}; gone by then ${((100 * best.filter(v => !v).length) / best.length).toFixed(0)}%`);
console.log(`   from 18–23 to the average at 25–28: ${([[45, 60], [60, 68], [68, 76], [76, 99]] as const).map(([lo, hi]) => {
  const xs = [...paths.values()].flatMap(p => { const v = prime(p); return v.length ? [...p.at].filter(([a, r]) => a >= 18 && a <= 23 && r >= lo && r < hi).map(([, r]) => mean(v) - r) : []; });
  return `rated ${lo}–${hi - 1} ${mean(xs).toFixed(1)} (${xs.length})`;
}).join(', ')}`);

// ---------- 4. swings ----------
console.log('\n4. Change in rating from one auction to the next: mean, spread (players)');
for (const [name, lo, hi] of [['18–23', 18, 24], ['24–31', 24, 32], ['32–34', 32, 35], ['35+', 35, 60]] as const) {
  console.log(`   ${name}: ${([[0, 72], [72, 80], [80, 86], [86, 100]] as const).map(([a, z]) => {
    const xs = [...paths.values()].flatMap(p => [...p.at].filter(([g, r]) => g >= lo && g < hi && r >= a && r < z && p.at.has(g + 1)).map(([g, r]) => p.at.get(g + 1)! - r));
    return `${a ? `${a}${z === 100 ? '+' : `–${z - 1}`}` : 'under 72'} ${mean(xs).toFixed(1)}, ${sd(xs).toFixed(1)} (${xs.length})`;
  }).join('; ')}`);
}
