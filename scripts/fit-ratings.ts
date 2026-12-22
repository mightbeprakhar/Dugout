// Fits and checks the rating model (src/engine/rating.ts): npm run fit:ratings
//
// 1. SCALE: batting and bowling value per match are both in "average balls", but the best batters add more
//    per match than the best bowlers can in four overs. SCALE divides each by the mean of its top 30 in the
//    all-time peak pool, so elite batting and elite bowling count the same. Only their ratio matters.
// 2. CURVE: straight lines from value to rating, through these points: the median uncapped player with little
//    record at 53, the bottom 2% of capped players at 60, established internationals' median at 72 and
//    their 90th percentile at 82 (all over every season's pool), and the peak pool's top 1% spread over 88–99.
//    The base price feeds the last layer through the curve, so the fit repeats until it settles.
// 3. Checks: how each season's pool and the peak pool are spread, every capped player under 60 with the reason,
//    the top 30 of the peak pool, where each player on data/rating-checklist.json lands, and the spread by role.
//
// Prints the constants; paste them into rating.ts, rebuild (ARCHITECTURE.md, "Ratings") and run again.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import '../src/data/all';
import { availableSeasons, getSeason, getSeasonModel } from '../src/data/load';
import { DRAFT_PEAK } from '../src/data/draft';
import { recordRating as estimateRating } from '../src/engine/auction';
import { BASELINE, CURVE, layersOf, priorRating, ratingFromValue, SCALE, valueFromRating, valueOf, type Layers } from '../src/engine/rating';
import type { PlayerStats } from '../src/sim/model';
import type { PoolPlayer, Role } from '../src/engine/types';

/** The peak pool's top 1%, spread over 88–99 (at 755 players: about the 8th, 4th, 2nd best and the best). */
const TOP: [number, number][] = [[0.99, 88], [0.995, 92], [0.9975, 95], [1, 98.6]];

/** This share of capped players is under 60. */
const CAPPED_FLOOR = 0.02;

const quantile = (xs: number[], q: number) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]!; };
const peak = getSeason(DRAFT_PEAK);
const peakStats = getSeasonModel(DRAFT_PEAK).stats;
const peakLines = peak.pool.map(p => peakStats[p.id]).filter(l => l !== undefined);

// SCALE: the top 30 of each side's trusted value (in the units before SCALE)
const top30 = (xs: number[]) => { const s = xs.slice().sort((a, b) => b - a).slice(0, 30); return s.reduce((a, b) => a + b, 0) / s.length; };
const scale = {
  bat: round(top30(peakLines.map(l => { const v = valueOf(l); return v.bat * SCALE.bat * v.sb; }))),
  bowl: round(top30(peakLines.map(l => { const v = valueOf(l); return v.bowl * SCALE.bowl * v.sw; }))),
};

// everyone rated from a record, in every season's pool and the peak pool
interface Row { y: number; p: PoolPlayer; l: PlayerStats; prior?: number; x: Layers }
const pool: Row[] = availableSeasons.slice().sort((a, b) => a - b).flatMap(y => {
  const d = getSeason(y), st = getSeasonModel(y).stats;
  return d.pool.filter(p => st[p.id]).map(p => { const prior = priorRating(p, d.rules.minPlayerPriceLakh), l = st[p.id]!; return { y, p, l, prior, x: layersOf(l, prior) }; });
});
const peakRows: Row[] = peak.pool.filter(p => peakStats[p.id]).map(p => { const l = peakStats[p.id]!; return { y: 0, p, l, x: layersOf(l) }; });
const established = (r: Row) => r.l.g === 0, capped = (r: Row) => r.p.status === 'capped', little = (r: Row) => r.p.status === 'uncapped' && r.l.g === 3;

// CURVE, with the SCALE and BASELINE in use
let knots = CURVE;
for (let i = 0; i < 25; i++) {
  // the base price's part of the last layer, along this round's curve
  const value = (r: Row) => r.x.value + (r.prior === undefined ? 0 : (1 - r.x.wr) * (1 - r.x.wl) * 0.5 * (valueFromRating(r.prior, knots) - valueFromRating(r.prior)));
  const vs = (f: (r: Row) => boolean) => pool.filter(f).map(value);
  const peakVals = peakRows.map(value);
  knots = ([
    [quantile(vs(little), 0.5), 53], [quantile(vs(capped), CAPPED_FLOOR), 60], [quantile(vs(established), 0.5), 72], [quantile(vs(established), 0.9), 82],
    ...TOP.map(([q, r]) => [q === 1 ? Math.max(...peakVals) : quantile(peakVals, q), r]),
  ] as [number, number][]).map(([v, r]) => [round(v), r]);
  if (knots.some((k, i) => i > 0 && k[0] <= knots[i - 1]![0])) throw new Error(`curve not increasing: ${JSON.stringify(knots)}`);
}
console.log('fitted: SCALE =', JSON.stringify(scale), ' CURVE =', JSON.stringify(knots));
console.log('in use: SCALE =', JSON.stringify(SCALE), ' CURVE =', JSON.stringify(CURVE), ' BASELINE =', JSON.stringify(BASELINE));

// the targets, with the constants in use
const rate = (r: Row) => ratingFromValue(r.x.value);
const spread = (rs: number[], qs: number[]) => (rs.length ? qs.map(q => String(quantile(rs, q)).padStart(2)).join(' ') : qs.map(() => ' –').join(' '));
console.log('\n          capped, <60          established internationals     uncapped, little record');
console.log('          n   <60  share       n    p5 p10 med p90 p95       n    p10 med p90');
const line = (label: string, rows: Row[]) => {
  const c = rows.filter(capped).map(rate), e = rows.filter(established).map(rate), u = rows.filter(little).map(rate), low = c.filter(r => r < 60).length;
  console.log(`${label.padEnd(6)} ${String(c.length).padStart(4)}  ${String(low).padStart(4)}  ${((100 * low) / Math.max(1, c.length)).toFixed(1).padStart(5)}%   ${String(e.length).padStart(5)}    ${spread(e, [0.05, 0.1, 0.5, 0.9, 0.95])}       ${String(u.length).padStart(4)}    ${spread(u, [0.1, 0.5, 0.9])}`);
};
for (const y of [...new Set(pool.map(r => r.y))]) line(String(y), pool.filter(r => r.y === y));
line('all', pool); line('peak', peakRows);
const targets = { capped: pool.filter(capped).map(rate), est: pool.filter(established).map(rate), little: pool.filter(little).map(rate) };
const share = (rs: number[], f: (r: number) => boolean) => `${((100 * rs.filter(f).length) / rs.length).toFixed(0)}%`;
console.log(`established internationals within 65–85: ${share(targets.est, r => r >= 65 && r <= 85)}; little record within 45–62: ${share(targets.little, r => r >= 45 && r <= 62)}`);

/** Why a capped player is under 60: hardly any cricket, a recent record well below his longer one, or a longer record that is this low itself. */
function reason(r: Row): string {
  const { x } = r, at = (v: number) => ratingFromValue(v), was = at(x.long), now = x.recent === null ? was : at(x.recent);
  if (x.balls < 240) return `tiny sample (${Math.round(x.balls)} balls)`;
  if (was - now >= 3) return `form collapse (${was} over the longer record, ${now} lately)`;
  return `poor throughout (${was} over ${Math.round(x.balls)} balls)`;
}
console.log('\ncapped players under 60 and why');
for (const r of [...pool, ...peakRows].filter(r => capped(r) && rate(r) < 60)) console.log(`  ${r.y || 'peak'}  ${String(rate(r)).padStart(2)}  ${r.p.name.padEnd(24)} ${reason(r)}`);

// checks, with the constants in use
const rows = peak.pool.map(p => ({ p, r: estimateRating(peak, p) })).sort((a, b) => b.r - a.r);
const rank = new Map(rows.map((x, i) => [x.p.id, i + 1]));
const label = (p: PoolPlayer) => `${p.ver?.whole ? 'career' : 'peak'} ${p.ver?.from}–${p.ver?.to}`;
console.log('\ntop 30 of the peak pool');
rows.slice(0, 30).forEach((x, i) => console.log(`${String(i + 1).padStart(3)}  ${String(x.r).padStart(2)}  ${x.p.name.padEnd(24)} ${x.p.role.padEnd(4)} ${label(x.p)}`));
const ties = rows.slice(0, 30).filter((x, i, a) => a.findIndex(y => y.r === x.r) !== i).length;
console.log(`players sharing a rating with someone above them in the top 30: ${ties}; at 95 or more: ${rows.filter(x => x.r >= 95).length}`);

const check = JSON.parse(readFileSync(join(import.meta.dirname, '../data/rating-checklist.json'), 'utf8')) as { players: { id: string; name: string; reasons: string[] }[] };
const listed = check.players.map(c => ({ ...c, rank: rank.get(c.id) ?? 9999 })).sort((a, b) => a.rank - b.rank);
const inTop = listed.filter(c => c.rank <= 60).length;
console.log(`\ncheck list: ${inTop} of ${listed.length} in the top 60 (${Math.round((100 * inTop) / listed.length)}%)`);
for (const c of listed) {
  const r = rows.find(x => x.p.id === c.id);
  console.log(`${String(c.rank).padStart(4)}  ${r ? String(r.r).padStart(2) : '--'}  ${c.name.padEnd(22)} ${r ? label(r.p).padEnd(17) : ''.padEnd(17)} ${c.reasons[0]}${c.reasons.length > 1 ? ` (+${c.reasons.length - 1})` : ''}`);
}

console.log('\nratings by role (peak pool): median, 90th percentile, best, players in the top 60');
const groups: [string, Role[]][] = [['batters + keepers', ['BAT', 'WK']], ['all-rounders', ['AR']], ['bowlers', ['PACE', 'SPIN']]];
for (const [name, roles] of groups) {
  const rs = rows.filter(x => roles.includes(x.p.role)).map(x => x.r);
  console.log(`  ${name.padEnd(18)} n ${String(rs.length).padStart(3)}  median ${quantile(rs, 0.5)}  p90 ${quantile(rs, 0.9)}  best ${Math.max(...rs)}  top 60: ${rows.slice(0, 60).filter(x => roles.includes(x.p.role)).length}`);
}
const allSeason = availableSeasons.flatMap(y => { const d = getSeason(y); return d.pool.filter(p => getSeasonModel(y).stats[p.id]?.m).map(p => estimateRating(d, p)); });
console.log(`season pools, players with a record: median ${quantile(allSeason, 0.5)}  p90 ${quantile(allSeason, 0.9)}  p99 ${quantile(allSeason, 0.99)}  best ${Math.max(...allSeason)}`);

function round(x: number) { return Math.round(x * 1000) / 1000; }
