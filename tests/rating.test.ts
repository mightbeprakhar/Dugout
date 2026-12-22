// The rating model (src/engine/rating.ts) against public record: scripts/fit-ratings.ts prints the same checks.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSeason, getSeasonModel } from '../src/data/all';
import { availableSeasons } from '../src/data/load';
import { DRAFT_PEAK, DRAFT_YEARS, draftId } from '../src/data/draft';
import { estimateRating as shownRating, recordRating as estimateRating } from '../src/engine/auction';
import { combinedValue, CURVE, LEGEND_MIN, LEGEND_T20S, legendLift, legendRating, ratingFromSkills, ratingFromValue } from '../src/engine/rating';
import type { Role } from '../src/engine/types';
import { profileFor } from '../src/sim/model';

const peak = getSeason(DRAFT_PEAK);
const rows = peak.pool.map(p => ({ p, r: estimateRating(peak, p) })).sort((a, b) => b.r - a.r);
const rank = new Map(rows.map((x, i) => [x.p.id, i + 1]));
const quantile = (xs: number[], q: number) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]!; };

describe('ratings: the curve', () => {
  it('rises everywhere and stays in 0–99', () => {
    for (let i = 1; i < CURVE.length; i++) {
      expect(CURVE[i]![0]).toBeGreaterThan(CURVE[i - 1]![0]);
      expect(CURVE[i]![1]).toBeGreaterThan(CURVE[i - 1]![1]);
    }
    let last = -1;
    for (let v = -3; v <= 4; v += 0.01) { const r = ratingFromValue(v); expect(r).toBeGreaterThanOrEqual(last); expect(r).toBeLessThanOrEqual(99); expect(r).toBeGreaterThanOrEqual(0); last = r; }
  });

  it('separates the elite: the top 1% spreads over 88–99 with few ties', () => {
    const top = rows.slice(0, Math.ceil(rows.length * 0.01)).map(x => x.r);
    expect(top[0]).toBeGreaterThanOrEqual(97);
    expect(top[top.length - 1]).toBeGreaterThanOrEqual(87);
    expect(new Set(top).size).toBeGreaterThanOrEqual(top.length - 3);
    expect(rows.filter(x => x.r >= 95).length).toBeLessThanOrEqual(3);
  });

  it('keeps the season pools where the old model had them', () => {
    const rs: number[] = [];
    for (const y of availableSeasons) { const d = getSeason(y), st = getSeasonModel(y).stats; for (const p of d.pool) if (st[p.id]?.m) rs.push(estimateRating(d, p)); }
    expect(Math.abs(quantile(rs, 0.5) - 65)).toBeLessThanOrEqual(2);
    expect(quantile(rs, 0.99)).toBeLessThan(90);
  });
});

describe('ratings: what they reward', () => {
  // a line: impact per ball above average (as value per match, vb/vw) and balls per match
  const line = (o: { vb?: number; vw?: number; bpm?: number; wpm?: number }) => ({ bat: 0.5, bowl: 0.5, m: 40, vb: 0, vw: 0, bpm: 0, wpm: 0, sb: 0.8, sw: 0.8, ...o });

  it('an anchor who bats long at a good rate beats a cameo hitter', () => {
    // 32 balls a match, 0.08 an over above average per ball, vs 8 balls a match at 0.25
    expect(ratingFromSkills('BAT', line({ vb: 0.08 * 32, bpm: 32 }))).toBeGreaterThan(ratingFromSkills('BAT', line({ vb: 0.25 * 8, bpm: 8 })));
  });

  it('two average skills make an average player, not an all-rounder star', () => {
    const avgBoth = combinedValue(line({ bpm: 15, wpm: 18 }));
    const goodBat = combinedValue(line({ vb: 0.1 * 25, bpm: 25 }));
    expect(ratingFromValue(avgBoth)).toBeLessThan(ratingFromValue(goodBat));
    // a real second skill adds
    expect(combinedValue(line({ vb: 0.1 * 25, bpm: 25, vw: 1, wpm: 18 }))).toBeGreaterThan(goodBat);
  });

  it('the role label does not matter, only the record', () => {
    const l = line({ vb: 2, bpm: 25 });
    const rs = (['BAT', 'WK', 'AR', 'PACE', 'SPIN'] as Role[]).map(r => ratingFromSkills(r, l));
    expect(new Set(rs).size).toBe(1);
  });

  it('batters who face few balls a match can rate highly too: at least 8 in the top 100', () => {
    // under 17 balls a match and clearly above average with the bat (4 before finishers were measured against new batters)
    const st = getSeasonModel(DRAFT_PEAK).stats;
    const short = rows.slice(0, 100).filter(x => { const l = st[x.p.id]; return l && ['BAT', 'WK', 'AR'].includes(x.p.role) && (l.bpm ?? 0) > 5 && (l.bpm ?? 0) < 17 && (l.vb ?? 0) > 2; });
    expect(short.length).toBeGreaterThanOrEqual(8);
  });

  it('batters, all-rounders and bowlers have comparable spreads in the peak pool', () => {
    const groups: Role[][] = [['BAT', 'WK'], ['AR'], ['PACE', 'SPIN']];
    const stats = groups.map(g => rows.filter(x => g.includes(x.p.role)).map(x => x.r));
    const med = stats.map(s => quantile(s, 0.5)), p90 = stats.map(s => quantile(s, 0.9));
    expect(Math.max(...med) - Math.min(...med)).toBeLessThanOrEqual(5);
    expect(Math.max(...p90) - Math.min(...p90)).toBeLessThanOrEqual(4);
    // and both batters and bowlers fill the top 60
    const top = rows.slice(0, 60);
    expect(top.filter(x => ['BAT', 'WK'].includes(x.p.role)).length).toBeGreaterThanOrEqual(15);
    expect(top.filter(x => ['PACE', 'SPIN'].includes(x.p.role)).length).toBeGreaterThanOrEqual(15);
  });
});

describe('ratings: legends in the all-time draft', () => {
  const legends = peak.pool.filter(p => p.legend);

  const st = getSeasonModel(DRAFT_PEAK).stats;
  const named = (n: string) => peak.pool.find(p => p.name === n)!;

  it('lifts a legend by his T20 evidence: 91–99 with enough of it, and nobody else changes', () => {
    expect(legends.length).toBeGreaterThan(30);
    expect(legends.length).toBeLessThan(50);
    for (const p of peak.pool) {
      const r = estimateRating(peak, p), s = shownRating(peak, p);
      if (!p.legend) { expect(s, p.name).toBe(r); expect(p.legendLift).toBeUndefined(); continue; }
      const full = legendRating(r), n = st[p.id]!.n ?? 0;
      expect(s, p.name).toBeGreaterThanOrEqual(r);
      expect(s, p.name).toBeLessThanOrEqual(full);
      if (p.legendLift === undefined) expect(s, p.name).toBeGreaterThanOrEqual(LEGEND_MIN); // the whole lift
      else expect(n, p.name).toBeLessThan(LEGEND_T20S);
      if (n < 25 && p.legendLift !== undefined) expect(s - r, p.name).toBeLessThanOrEqual((full - r) / 2 + 0.5);
    }
    for (let r = 1; r <= 99; r++) expect(legendRating(r)).toBeGreaterThanOrEqual(legendRating(r - 1));
    for (const roles of [['BAT', 'WK'], ['AR'], ['PACE', 'SPIN']]) expect(legends.filter(p => roles.includes(p.role)).length).toBeGreaterThanOrEqual(5);
  });

  it('gives honours won in T20 the whole lift, and Hall of Famers their share', () => {
    expect(legendLift(0, true)).toBe(1);
    expect(legendLift(LEGEND_T20S, false)).toBe(1);
    expect(legendLift(24, false)).toBeLessThanOrEqual(0.5);
    // in the Hall of Fame and the IPL's greatest squad: the squad carries it
    expect(named('MS Dhoni').legendLift).toBeUndefined();
    expect(shownRating(peak, named('MS Dhoni'))).toBeGreaterThanOrEqual(LEGEND_MIN);
    // Test greats with a thin T20 record don't outrank the format's best
    const buttler = shownRating(peak, named('Jos Buttler'));
    for (const n of ['Ricky Ponting', 'Shivnarine Chanderpaul', 'Glenn McGrath', 'Shaun Pollock', 'Sourav Ganguly']) expect(shownRating(peak, named(n)), n).toBeLessThan(buttler);
  });

  it('play like their rating in the season sim, and nobody else is touched', () => {
    for (const p of peak.pool) {
      const l = st[p.id];
      if (!p.legend) { expect(l?.sim, p.name).toBeUndefined(); continue; }
      const q = profileFor({ playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: 0, priceLakh: null }, 'X', l);
      expect(q.bat, p.name).toBeGreaterThanOrEqual(l!.bat);
      if (p.role !== 'WK') expect(q.bowl, p.name).toBeGreaterThanOrEqual(l!.bowl);
      if (p.legendLift !== undefined) continue; // a part of the lift is a part of the step
      const main = p.role === 'AR' ? Math.max(q.bat - 0.83, q.bowl - 0.86) : p.role === 'BAT' || p.role === 'WK' ? q.bat - 0.83 : q.bowl - 0.86;
      expect(main, p.name).toBeGreaterThanOrEqual(-0.001);
    }
    for (const S of [...availableSeasons, ...DRAFT_YEARS.map(y => draftId(y))]) for (const l of Object.values(getSeasonModel(S).stats)) expect(l.sim).toBeUndefined();
  });

  it('are in the peak pool only: a season or an "as of" year never knows what came later', () => {
    for (const y of availableSeasons) expect(getSeason(y).pool.some(p => p.legend)).toBe(false);
    for (const y of DRAFT_YEARS) expect(getSeason(draftId(y)).pool.some(p => p.legend)).toBe(false);
  });
});

describe('ratings: the consensus check list', () => {
  const list = JSON.parse(readFileSync(join(import.meta.dirname, '../data/rating-checklist.json'), 'utf8')) as { players: { id: string; name: string; reasons: string[] }[] };

  it('is built from public record and names every season', () => {
    expect(list.players.length).toBeGreaterThan(40);
    const reasons = list.players.flatMap(p => p.reasons).join('\n');
    for (let y = 2008; y <= 2026; y++) { expect(reasons).toContain(`Orange Cap ${y}`); expect(reasons).toContain(`Purple Cap ${y}`); }
    expect(reasons).toContain('#1 run-scorer of all time');
    expect(reasons).toContain('#1 wicket-taker of all time');
  });

  it('puts most of the list in the top 60 of the peak pool, and almost all in the top 200', () => {
    const ranks = list.players.map(c => rank.get(c.id) ?? Infinity);
    expect(ranks.filter(r => r <= 60).length / ranks.length).toBeGreaterThan(0.55);
    expect(ranks.filter(r => r <= 200).length / ranks.length).toBeGreaterThan(0.9);
    // Players of the Season, the headline award, sit higher still
    const pos = list.players.filter(c => c.reasons.some(r => r.startsWith('Player of the Season'))).map(c => rank.get(c.id) ?? Infinity);
    expect(quantile(pos, 0.5)).toBeLessThanOrEqual(30);
  });
});
