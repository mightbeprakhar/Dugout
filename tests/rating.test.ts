// The rating model (src/engine/rating.ts) against public record: scripts/fit-ratings.ts prints the same checks.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSeason, getSeasonModel } from '../src/data/all';
import { availableSeasons } from '../src/data/load';
import { DRAFT_PEAK, DRAFT_YEARS, draftId } from '../src/data/draft';
import { estimateRating as shownRating, recordRating as estimateRating } from '../src/engine/auction';
import { BASELINE, bidCaps, combinedValue, CURVE, curveOf, freeMarketValue, underCap, INTL, internationalLift, internationalRating, layersOf, LEGEND_MIN, LEGEND_T20S, legendLift, legendRating, marketScale, OLD, PEAK_CURVE, priorRating, RATE_BALLS, ratingFromSkills, ratingFromValue, TRUST, type IntlRecord, type RatingInput } from '../src/engine/rating';
import type { Role } from '../src/engine/types';
import { profileFor } from '../src/sim/model';

const peak = getSeason(DRAFT_PEAK);
const rows = peak.pool.map(p => ({ p, r: estimateRating(peak, p) })).sort((a, b) => b.r - a.r);
const rank = new Map(rows.map((x, i) => [x.p.id, i + 1]));
const quantile = (xs: number[], q: number) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]!; };

describe('ratings: the curve', () => {
  it.each([['seasons', CURVE], ['peaks', PEAK_CURVE]] as const)('rises everywhere and stays in 0–99: %s', (_, CURVE) => {
    for (let i = 1; i < CURVE.length; i++) {
      expect(CURVE[i]![0]).toBeGreaterThan(CURVE[i - 1]![0]);
      expect(CURVE[i]![1]).toBeGreaterThan(CURVE[i - 1]![1]);
    }
    let last = -1;
    for (let v = -3; v <= 4; v += 0.01) { const r = ratingFromValue(v, CURVE); expect(r).toBeGreaterThanOrEqual(last); expect(r).toBeLessThanOrEqual(99); expect(r).toBeGreaterThanOrEqual(0); last = r; }
  });

  it('separates the elite: the top 1% spreads over 88–99 with few ties', () => {
    const top = rows.slice(0, Math.ceil(rows.length * 0.01)).map(x => x.r);
    expect(top[0]).toBeGreaterThanOrEqual(97);
    expect(top[top.length - 1]).toBeGreaterThanOrEqual(87);
    expect(new Set(top).size).toBeGreaterThanOrEqual(top.length - 3);
    expect(rows.filter(x => x.r >= 95).length).toBeLessThanOrEqual(3);
  });

  it('keeps the free market on its feet: the base price for a 55, about ₹2 Cr for a 72, about ₹10 Cr for an 85', () => {
    expect(freeMarketValue(55, 30)).toBeLessThan(40);
    expect(freeMarketValue(72, 30)).toBeGreaterThan(180); expect(freeMarketValue(72, 30)).toBeLessThan(280);
    expect(freeMarketValue(85, 30)).toBeGreaterThan(900); expect(freeMarketValue(85, 30)).toBeLessThan(1250);
  });

  it('takes a fixed drop off what a player of 36 or over shrinks towards, and nothing from a peak', () => {
    const line: RatingInput = { bat: 0.6, bowl: 0.1, m: 60, vb: 3, vw: 0, bpm: 25, wpm: 0, sb: 0.6, sw: 0, long: [2.5, 0, 25, 0, 2500, 0], g: 0 };
    const at = (age?: number, prior?: number) => layersOf({ ...line, ...(age ? { age } : {}) }, prior);
    for (const prior of [undefined, 70]) {
      expect(at(35, prior)).toEqual(at(undefined, prior));
      expect(at(35, prior).base - at(OLD.age, prior).base).toBeCloseTo(OLD.drop, 6);
      expect(at(42, prior)).toEqual(at(36, prior));
      expect(at(36, prior).wr).toBe(at(35, prior).wr); // his record counts as much as anyone's
    }
    const peakLine = { ...line, pick: true as const };
    expect(layersOf({ ...peakLine, age: 40 })).toEqual(layersOf(peakLine));
  });

  it('caps a bid at 1.5× the next-best player of the same kind, and lets the keenest team still go highest', () => {
    const p = (rating: number, role: Role, basePriceLakh = 30) => ({ rating, role, basePriceLakh });
    const caps = bidCaps([p(85, 'SPIN'), p(72, 'SPIN'), p(80, 'BAT'), p(79, 'WK'), p(60, 'AR'), p(50, 'PACE', 200)], 1);
    expect(caps[0]).toBe(Math.round(1.5 * freeMarketValue(72, 0)));
    expect(caps[2]).toBe(Math.round(1.5 * freeMarketValue(79, 0))); // keepers and batters do the same job
    expect(caps[4]).toBe(Math.round(1.5 * freeMarketValue(50, 0))); // the only all-rounder: the best of anyone below him
    expect(caps[5]).toBe(300); // nobody below him: his own value, which is his base price here
    expect(underCap(100, 1000)).toBeCloseTo(100, 0);
    expect(underCap(1500, 1000)).toBeGreaterThan(underCap(1200, 1000));
    expect(underCap(1e6, 1000)).toBeLessThanOrEqual(1000);
    expect(underCap(1500, undefined)).toBe(1500);
  });

  it('prices only the overseas players there are slots for, and a mini-auction a little higher', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ rating: i < 100 ? 80 : 65, basePriceLakh: 30, overseas: i < 100 }));
    const all = marketScale(many, 50000, 150, 150, 10), few = marketScale(many, 50000, 150, 30, 10);
    expect(few).toBeGreaterThan(all * 1.3);
    // room for every overseas name: the slots don't matter
    expect(marketScale(many, 50000, 150, 100, 10)).toBe(all);
    // 11 open slots a team against 12, the same money and nearly the same players
    expect(marketScale(many, 50000, 119, 30, 10)).toBeGreaterThan(marketScale(many, 50000, 120, 30, 10) * 1.25);
  });
});

describe('ratings: where each kind of player lands', () => {
  const seasons = availableSeasons.map(y => {
    const d = getSeason(y), st = getSeasonModel(y).stats;
    return { y, rows: d.pool.filter(p => st[p.id]).map(p => ({ p, l: st[p.id]!, r: estimateRating(d, p) })) };
  });
  const all = seasons.flatMap(s => s.rows);

  it('few capped players with a record are under 60 in any season, or in the peak pool', () => {
    for (const { y, rows } of seasons) {
      const c = rows.filter(x => x.p.status === 'capped');
      expect(c.filter(x => x.r < 60).length / c.length, String(y)).toBeLessThanOrEqual(0.08);
    }
    const c = peak.pool.filter(p => p.status === 'capped');
    expect(c.filter(p => estimateRating(peak, p) < 60).length / c.length).toBeLessThanOrEqual(0.02);
  });

  it('established internationals centre on 72 and mostly sit in 65–85', () => {
    const e = all.filter(x => x.l.g === 0).map(x => x.r);
    expect(e.length).toBeGreaterThan(700);
    expect(Math.abs(quantile(e, 0.5) - 72)).toBeLessThanOrEqual(1);
    expect(e.filter(r => r >= 65 && r <= 85).length / e.length).toBeGreaterThan(0.85);
  });

  it('uncapped players with little record are mostly 45–62', () => {
    const u = all.filter(x => x.p.status === 'uncapped' && x.l.g === 3).map(x => x.r);
    expect(u.length).toBeGreaterThan(700);
    expect(u.filter(r => r >= 45 && r <= 62).length / u.length).toBeGreaterThan(0.9);
  });

  it('a thin record with no IPL in it moves a player only a little from his baseline, in every season', () => {
    for (const { y, rows } of seasons) {
      const top = new Set(rows.slice().sort((a, b) => b.r - a.r).slice(0, 20));
      let thinOnTop = 0;
      for (const x of rows) {
        const l = layersOf(x.l, priorRating(x.p, getSeason(y).rules.minPlayerPriceLakh));
        if (x.l.m || l.balls >= 300) continue;
        const own = ratingFromValue(l.base);
        expect(Math.abs(x.r - own), `${y} ${x.p.name}: ${own} → ${x.r}`).toBeLessThanOrEqual(6);
        if (top.has(x)) thinOnTop++;
      }
      // one at most, on his standing and base price (the first IPL auctions and the smallest had little else to go on)
      if (y >= 2011 && rows.length >= 150) expect(thinOnTop, String(y)).toBeLessThanOrEqual(1);
    }
  });
});

describe('ratings: three layers', () => {
  const B = RATE_BALLS.bat;
  /** A batter with `recent` and `long` value per match above average, over so many effective balls, facing 24 a match. */
  const batter = (recent: number, balls: number, long: number, longBalls: number, g = 0): RatingInput =>
    ({ bat: 0.5, bowl: 0.1, m: 40, vb: recent, vw: 0, bpm: 24, wpm: 0, sb: balls / (balls + B), sw: 0, long: [long, 0, 24, 0, longBalls, 0], g });

  it('a thin recent record leans on his own longer one, not on a fringe player', () => {
    const good = 3, thin = layersOf(batter(0, 60, good, 3000));
    expect(thin.wr).toBeLessThan(0.1);
    expect(ratingFromValue(thin.value)).toBeGreaterThan(ratingFromSkills('BAT', batter(0, 60, 0, 3000)) + 3);
  });

  it('with no record to speak of, his standing decides: international, capped, uncapped, beginner', () => {
    const rs = BASELINE.map((_, g) => ratingFromSkills('BAT', batter(0, 5, 0, 5, g)));
    for (let i = 1; i < rs.length; i++) expect(rs[i]!).toBeLessThan(rs[i - 1]!);
    expect(rs[0]).toBeGreaterThanOrEqual(72);
    expect(rs[3]).toBeLessThan(60);
  });

  it('counts no ball twice: the longer layer gets only what the recent one did not use', () => {
    for (const balls of [100, 400, 1500]) {
      const same = layersOf(batter(4, balls, 4, balls)), more = layersOf(batter(4, balls, 4, balls + 600));
      const left = balls * (1 - same.wr), { long, p } = TRUST.season;
      expect(same.wl / (1 - same.wl)).toBeCloseTo((left / (long * B)) ** p, 2);
      expect(more.wl / (1 - more.wl)).toBeCloseTo(((left + 600) / (long * B)) ** p, 2);
    }
  });

  it("under a season's worth of balls he is mostly his baseline; an all-time peak is trusted sooner", () => {
    for (const balls of [50, 200, 400, 600]) {
      const l = layersOf(batter(4, balls, 4, balls));
      expect((1 - l.wr) * (1 - l.wl), String(balls)).toBeGreaterThan(0.7);
      expect(layersOf({ ...batter(4, balls, 4, balls), pick: true }).wr).toBeGreaterThan(l.wr);
    }
    expect(layersOf(batter(4, 1800, 4, 6000)).wr).toBeGreaterThan(0.5); // years of cricket: his record
    expect(curveOf(batter(0, 1, 0, 1))).toBe(CURVE);
    expect(curveOf({ ...batter(0, 1, 0, 1), pick: true })).toBe(PEAK_CURVE);
  });

  it('one bad season after years of good ones costs a few points; a lasting collapse costs a lot', () => {
    // 40 T20s a year, 24 balls each, half outside the IPL (so 0.75 of the balls count); seasons are latest first
    const season = 40 * 24 * 0.75, years = (perBall: number[]) => {
      const w = perBall.map((_, i) => 0.5 ** (i + 0.5)), sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
      return batter(24 * sum(perBall.map((v, i) => v * w[i]!)) / sum(w), season * sum(w), 24 * sum(perBall) / perBall.length, season * perBall.length);
    };
    const steady = ratingFromSkills('BAT', years([0.1, 0.1, 0.1, 0.1, 0.1]));
    const oneBad = ratingFromSkills('BAT', years([-0.1, 0.1, 0.1, 0.1, 0.1]));
    const collapse = ratingFromSkills('BAT', years([-0.3, -0.25, 0, 0.05, 0.05]));
    expect(steady - oneBad).toBeGreaterThanOrEqual(2);
    expect(steady - oneBad).toBeLessThanOrEqual(8);
    expect(collapse).toBeLessThan(64);
    expect(steady - collapse).toBeGreaterThan(15);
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

  it('batters who face few balls a match can rate highly too: at least 6 in the top 100', () => {
    // under 17 balls a match and clearly above average with the bat (4 before finishers were measured against new batters)
    const st = getSeasonModel(DRAFT_PEAK).stats;
    const cut = rows[99]!.r; // ties with the 100th count
    const short = rows.filter(x => x.r >= cut).filter(x => { const l = st[x.p.id]; return l && ['BAT', 'WK', 'AR'].includes(x.p.role) && (l.bpm ?? 0) > 5 && (l.bpm ?? 0) < 17 && (l.vb ?? 0) > 2; });
    expect(short.length).toBeGreaterThanOrEqual(6);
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
    // the list is IPL honours, the ratings all T20s: a peak elsewhere can take a place from an IPL one
    expect(ranks.filter(r => r <= 60).length / ranks.length).toBeGreaterThan(0.5);
    expect(ranks.filter(r => r <= 200).length / ranks.length).toBeGreaterThan(0.9);
    // Players of the Season, the headline award, sit higher still
    const pos = list.players.filter(c => c.reasons.some(r => r.startsWith('Player of the Season'))).map(c => rank.get(c.id) ?? Infinity);
    expect(quantile(pos, 0.5)).toBeLessThanOrEqual(35);
  });
});

describe('ratings: the optional international standing', () => {
  const peaks = JSON.parse(readFileSync(join(import.meta.dirname, '../data/peaks.json'), 'utf8')) as Record<string, { intl?: IntlRecord }>;
  const star: IntlRecord = { n: 90, wc: 20, line: [6, 0, 24, 0, 2600, 0] };

  it('is off: no pool carries it', () => {
    expect(JSON.parse(readFileSync(join(import.meta.dirname, '../data/rating-config.json'), 'utf8')).internationalStanding).toBe(false);
    for (const S of [DRAFT_PEAK, ...DRAFT_YEARS.map(y => draftId(y)), ...availableSeasons]) expect(getSeason(S).pool.some(p => p.intlLift !== undefined)).toBe(false);
  });

  it('would be a small lift that never reaches the legends, for players with many T20Is who did well in them', () => {
    expect(internationalRating(star)).toBeGreaterThanOrEqual(INTL.to);
    expect(internationalLift(80, star)).toBe(INTL.max);
    expect(internationalLift(LEGEND_MIN - 2, star)).toBe(1);
    expect(internationalLift(95, star)).toBe(0); // never lowers
    expect(internationalLift(80, { ...star, n: INTL.min - 1 })).toBe(0);
    expect(internationalLift(80, { ...star, line: [-4, 0, 24, 0, 2600, 0] })).toBe(0);
    expect(internationalLift(80, undefined)).toBe(0);
    for (const { p, r } of rows) {
      const up = internationalLift(r, peaks[p.id]?.intl);
      expect(up, p.name).toBeGreaterThanOrEqual(0); expect(up, p.name).toBeLessThanOrEqual(INTL.max);
      if (up) expect(r + up, p.name).toBeLessThan(LEGEND_MIN);
    }
  });
});
