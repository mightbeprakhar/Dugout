// Fits and checks the rating model (src/engine/rating.ts): npm run fit:ratings
//
// 1. SCALE: batting and bowling value per match are both in "average balls", but the best batters add more
//    per match than the best bowlers can in four overs. SCALE divides each by the mean of its top 30 in the
//    all-time peak pool, so elite batting and elite bowling count the same.
// 2. CURVE: straight lines from value to rating. The season pools' 5th, 25th, 50th, 75th and 90th
//    percentiles keep the ratings the old model gave them (OLD below, measured before the change), so the
//    register priors, free-market prices and the AI keep their footing; the peak pool's 99th percentile
//    goes to 88 and its best to 98.6, with two points between, so the top 1% spreads over 88–99.
// 3. Checks: the top 30 of the peak pool, where each player on data/rating-checklist.json lands (most
//    should be in the top 60), and the rating spread by role, which should be comparable.
//
// Prints the constants; paste them into rating.ts, rebuild (ARCHITECTURE.md, "Ratings") and run again.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import '../src/data/all';
import { availableSeasons, getSeason, getSeasonModel } from '../src/data/load';
import { DRAFT_PEAK } from '../src/data/draft';
import { recordRating as estimateRating } from '../src/engine/auction';
import { combinedValue, CURVE, priorRating, SCALE, valueOf } from '../src/engine/rating';
import type { PoolPlayer, Role } from '../src/engine/types';

/** The old model's ratings of season-pool players with an IPL record, at these percentiles (commit ed6e975). */
const OLD: [number, number][] = [[0.05, 47], [0.25, 58], [0.5, 65], [0.75, 72], [0.9, 78]];
/** The peak pool's top 1%, spread over 88–99 (at 755 players: about the 8th, 4th, 2nd best and the best). */
const TOP: [number, number][] = [[0.99, 88], [0.995, 92], [0.9975, 95], [1, 98.6]];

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

// CURVE, with the SCALE in use (run again after pasting a new SCALE: the two settle in a round or two)
const seasonVals: number[] = [];
for (const y of availableSeasons) {
  const d = getSeason(y), st = getSeasonModel(y).stats;
  for (const p of d.pool) { const l = st[p.id]; if (l && l.m > 0) seasonVals.push(combinedValue(l, priorRating(p, d.rules.minPlayerPriceLakh))); }
}
const peakVals = peakLines.map(l => combinedValue(l));
const knots: [number, number][] = [...OLD.map(([q, r]) => [round(quantile(seasonVals, q)), r] as [number, number]), ...TOP.map(([q, r]) => [round(q === 1 ? Math.max(...peakVals) : quantile(peakVals, q)), r] as [number, number])];
if (knots.some((k, i) => i > 0 && k[0] <= knots[i - 1]![0])) throw new Error(`curve not increasing: ${JSON.stringify(knots)}`);
console.log('fitted: SCALE =', JSON.stringify(scale), ' CURVE =', JSON.stringify(knots));
console.log('in use: SCALE =', JSON.stringify(SCALE), ' CURVE =', JSON.stringify(CURVE));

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
