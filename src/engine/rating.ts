// Player ratings from what was known BEFORE the auction, never from what happened in it.
//
// results.json (who really bought whom, for how much) may only steer how closely AI teams replay
// history (settings.realism). It must never feed a rating, a sim profile, anything on screen, or
// the AI's free-market valuation. A test empties results.json and checks nothing here moves.
//
// - With an IPL record (stats.json, matches before the auction): value per match from the record (all
//   T20s, the IPL counting double), shrunk towards league average by sample size, counted from
//   replacement level and mapped to 0–99 along a fitted curve. See the value model below.
// - The rating curve and scales are fitted by scripts/fit-ratings.ts, which also checks the ratings
//   against a list of players public record puts at the top (data/rating-checklist.json). Nothing in
//   the model reads that list or any player's name.
// - Without one: the prior, from the base price the player set, capped/uncapped status, role and
//   whether he's in a marquee set. (Age would help; our sources don't have it.)
//
// Used by the engine (estimateRating) and by the data pipeline (scripts/data/), so both agree.

import type { PoolPlayer, Role } from './types';

/** The pre-auction facts the prior reads. */
export type Facts = Pick<PoolPlayer, 'basePriceLakh' | 'status' | 'role' | 'set'>;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** Marquee sets (M1, M2, …) are where the auction puts its headline names before it starts. */
export const isMarquee = (set: string) => /^M\d/.test(set);

/**
 * Rating (45–95) from pre-auction facts alone. A ₹2 Cr capped marquee name lands around 80; a capped
 * ₹2 Cr player around 72; an uncapped player at the minimum around 50.
 */
export function priorRating(p: Facts, minPriceLakh: number): number {
  const steps = Math.log(Math.max(1, p.basePriceLakh / Math.max(1, minPriceLakh)));
  const r = 50 + 7.5 * steps + (p.status === 'capped' ? 5 : 0) + (isMarquee(p.set) ? 7 : 0);
  return Math.round(clamp(r, 45, 92));
}

/**
 * What a rating reads from a record: the sim skills, IPL usage, and the value per match the pipeline
 * measures (scripts/data/skills.ts t20Skills: `vb`, `vw`). Lines from before those fields existed, or with
 * no T20 record outside Cricsheet's IPL files, fall back to the skills times IPL usage.
 */
export interface RatingInput { bat: number; bowl: number; m: number; bf?: number; bb?: number; vb?: number; vw?: number; bpm?: number; wpm?: number; sb?: number; sw?: number }

/** Tuning overrides for scripts/fit-ratings.ts (Node only; the browser has no process). */
const env = (k: string): string | undefined => (typeof process !== 'undefined' ? process.env?.[k] : undefined);

// ---- the value model (see ARCHITECTURE.md, "Ratings") ----
// Value per match, in "average balls" (scripts/data/t20.ts impact): league- and era-adjusted impact per ball
// above replacement level, times balls faced (batting) or bowled (bowling) per match. So volume counts: an
// opener who faces 30 balls a match at a good average is worth more than a hitter who faces 10 at a higher
// strike rate; a bowler gets his economy and his wickets, over his four overs. Then the record is trusted as
// far as its sample allows (sb, sw: effective balls / (balls + RATE_*_BALLS)) and the rest is the prior: the
// rating his base price and status imply, or PRIOR when there are none.

/** The sim's skill scale (scripts/data/skills.ts BAT_MID/BAT_K, BOWL_MID/BOWL_K): skill = MID + K × impact per ball. */
const SKILL = { batMid: 0.575, batK: 1.3, bowlMid: 0.68, bowlK: 1.1 };
/** Per-match value of one point on each side, fitted so elite batting and elite bowling rate alike (scripts/fit-ratings.ts). */
export const SCALE = { bat: 6.127, bowl: 4.798 };
/**
 * Replacement level, in impact per ball below league average: what the next man in the squad gives. Value is
 * counted from here, so a batter who faces 35 balls a match at a little above average is worth more than one
 * who faces 8 at a strike rate of 200, and a bowler is credited for bowling his four overs well.
 */
export const REPLACEMENT = { bat: Number(env('REPL_BAT') ?? 0.2), bowl: Number(env('REPL_BOWL') ?? 0.1) };
/** The prior where there is no register to read (the all-time draft, retained players): a fringe IPL player. */
export const PRIOR = 58;
/** A second skill counts this much on top of the better one, and only when it's above average. */
export const SECOND = Number(env('SECOND') ?? 0.6);
/**
 * The curve from value to rating: straight lines between these points (value, rating), fitted by
 * scripts/fit-ratings.ts. The middle keeps the old model's spread over the season pools (so register priors,
 * free-market prices and the AI keep their footing); above that, the all-time peak pool's top 1% spreads
 * from 88 to 99, so the elite separate instead of piling up at a cap.
 */
export const CURVE: [number, number][] = [[0.172,47], [0.237,58], [0.355,65], [0.545,72], [0.715,78], [1.33,88], [1.421,92], [1.699,95], [2.074,98.6]];

/**
 * Batting and bowling value per match from a record as it stands: above replacement (`bat`, `bowl`), above
 * average (`batAvg`, `bowlAvg`), and how far to trust each (`sb`, `sw`). Lines from before these fields
 * existed read the sim skills and IPL usage instead, trusted by IPL balls.
 */
export function valueOf(s: RatingInput): { bat: number; bowl: number; batAvg: number; bowlAvg: number; sb: number; sw: number } {
  const usage = (balls: number | undefined) => (s.m > 0 && balls ? balls / s.m : 0);
  const bpm = s.bpm ?? usage(s.bf), wpm = s.wpm ?? usage(s.bb);
  const batAvg = s.vb ?? ((s.bat - SKILL.batMid) / SKILL.batK) * bpm;
  const bowlAvg = s.vw ?? ((s.bowl - SKILL.bowlMid) / SKILL.bowlK) * wpm;
  const sb = s.sb ?? (s.bf ?? 0) / ((s.bf ?? 0) + 600), sw = s.sw ?? (s.bb ?? 0) / ((s.bb ?? 0) + 480);
  return {
    bat: (batAvg + REPLACEMENT.bat * bpm) / SCALE.bat, bowl: (bowlAvg + REPLACEMENT.bowl * wpm) / SCALE.bowl,
    batAvg: batAvg / SCALE.bat, bowlAvg: bowlAvg / SCALE.bowl, sb, sw,
  };
}

/** The value a rating corresponds to: CURVE read backwards. */
export function valueFromRating(r: number): number {
  let i = 1;
  while (i < CURVE.length - 1 && r > CURVE[i]![1]) i++;
  const [x0, y0] = CURVE[i - 1]!, [x1, y1] = CURVE[i]!;
  return x0 + ((r - y0) * (x1 - x0)) / (y1 - y0);
}

/**
 * One number for a player: his better side plus SECOND of the other side's value above average (so an
 * all-rounder earns the bonus only with a second skill that is actually good, not by being average twice),
 * trusted as far as the better side's sample allows and the rest taken from the prior rating.
 */
export function combinedValue(s: RatingInput, prior = PRIOR): number {
  const v = valueOf(s);
  const batSide = v.bat + SECOND * Math.max(0, v.bowlAvg * v.sw), bowlSide = v.bowl + SECOND * Math.max(0, v.batAvg * v.sb);
  // the side he's known for: the better one once each is weighed by its sample
  const bat = v.sb * batSide >= v.sw * bowlSide;
  const [obs, w] = bat ? [batSide, v.sb] : [bowlSide, v.sw];
  return w * obs + (1 - w) * valueFromRating(prior);
}

/** Value to a 0–99 rating along CURVE (the end segments carry on past the last points). */
export function ratingFromValue(v: number): number {
  let i = 1;
  while (i < CURVE.length - 1 && v > CURVE[i]![0]) i++;
  const [x0, y0] = CURVE[i - 1]!, [x1, y1] = CURVE[i]!;
  return Math.round(clamp(y0 + ((v - x0) * (y1 - y0)) / (x1 - x0), 0, 99));
}

/** A player's rating from his record, shrunk towards `prior`. The role doesn't enter: value decides, not the label. */
export function ratingFromSkills(_role: Role, s: RatingInput, prior = PRIOR): number {
  return ratingFromValue(combinedValue(s, prior));
}

/** The lowest rating a legend with a full T20 record gets. */
export const LEGEND_MIN = 91;
/** T20s (every competition, in the record being rated) a Hall of Famer needs for the whole lift; fewer give that share of it. */
export const LEGEND_T20S = 60;
/**
 * How much of the legend lift a player gets, 0–1. Honours won in T20 cricket itself (the IPL's greatest squad,
 * career milestones: `earned`) carry it whole; the others only as far as there's T20 evidence, so a Test great
 * with a handful of T20s isn't rated above the format's best (under 25 matches: less than half the lift).
 */
export const legendLift = (t20s: number, earned: boolean): number => (earned ? 1 : Math.round(100 * clamp(t20s / LEGEND_T20S, 0, 1)) / 100);
/** Where the whole lift takes a record: 58 → 91, 82 → 94, 92 → 97, 99 → 99, so the record still decides the order. */
function fullLegend(record: number): number {
  const x = clamp((record - PRIOR) / (99 - PRIOR), 0, 1);
  return Math.max(record, LEGEND_MIN + (99 - LEGEND_MIN) * x * x);
}
/**
 * All-time draft, peak pool only: a legend's rating (PoolPlayer.legend; data/legends.json), because reputation
 * counts there and an IPL record from the end of a career undersells him. `lift` is legendLift().
 */
export function legendRating(record: number, lift = 1): number {
  return Math.round(record + lift * (fullLegend(record) - record));
}

/**
 * What a legend bats and bowls like in the season sim, so he plays like his rating. The floors are the sim
 * skills players rated that on their records have (Kohli 92 bats 0.82, Gayle 99 bats 1.02; Rashid 90 bowls
 * 0.89, Bumrah 92 bowls 0.95). Batters and keepers get the batting floor, bowlers the bowling one. An
 * all-rounder gets the one he's nearer to, and his other skill rises by the same step, up to AR_SECOND (the
 * second skill of the best all-round record, Watson's). `lift` scales the step as it does the rating's. Never
 * lowers a skill.
 */
const LEGEND_BAT = [0.83, 0.99] as const, LEGEND_BOWL = [0.86, 0.95] as const, AR_SECOND = 0.74;
export function legendSkills(role: Role, record: number, lift: number, s: { bat: number; bowl: number }): { bat: number; bowl: number } {
  const x = clamp((Math.round(fullLegend(record)) - LEGEND_MIN) / (99 - LEGEND_MIN), 0, 1);
  const up = {
    bat: Math.max(0, LEGEND_BAT[0] + (LEGEND_BAT[1] - LEGEND_BAT[0]) * x - s.bat),
    bowl: Math.max(0, LEGEND_BOWL[0] + (LEGEND_BOWL[1] - LEGEND_BOWL[0]) * x - s.bowl),
  };
  const main = role === 'AR' ? (up.bat <= up.bowl ? 'bat' : 'bowl') : role === 'BAT' || role === 'WK' ? 'bat' : 'bowl';
  const other = main === 'bat' ? 'bowl' : 'bat';
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const out = { bat: s.bat, bowl: s.bowl };
  out[main] = r3(s[main] + lift * up[main]);
  if (role === 'AR') out[other] = Math.max(s[other], r3(Math.min(AR_SECOND, s[other] + lift * up[main])));
  return out;
}

/** The skills part of a pre-auction record, as the loader attaches it to a pool player. */
export type Skill = RatingInput;

/** A player's rating as of the auction: his record if he has one, shrunk towards the prior; else the prior. */
export function preAuctionRating(p: Facts, minPriceLakh: number, skill?: Skill): number {
  const prior = priorRating(p, minPriceLakh);
  return skill ? ratingFromSkills(p.role, skill, prior) : prior;
}

/**
 * What a free market would pay, from the rating and the base price only (the AI's valuation at
 * realism 0). At scale 1, roughly: base price for a 55, ₹2 Cr for a 72, ₹10 Cr for an 85;
 * marketScale() fits the scale to the season's purses.
 */
export function freeMarketValue(rating: number, basePriceLakh: number, scale = 1): number {
  // above KNEE the price grows half as fast: the ratings spread the elite over 88–99, but no franchise pays a
  // 99 three times what it pays an 88 (one star would soak up the market and leave every other team short)
  const r = rating > KNEE ? KNEE + (rating - KNEE) / 2 : rating;
  return Math.max(basePriceLakh, Math.round(scale * 20 * Math.exp((r - 50) / 8.6)));
}
const KNEE = 85;

/**
 * How much money this auction has, relative to the free-market curve: the curve is in lakh, but
 * purses grew about threefold from 2008 to 2025 and a mini-auction has far less to spend. The scale
 * makes the free-market values of the best players, one per open squad slot, add up to MARKET_SHARE of
 * the purses in the room. Pre-auction facts only: purses, squad sizes, ratings and base prices.
 */
/** The free market's share of the purses in the room (more, and purses bind before taste does). */
const MARKET_SHARE = 0.6;

export function marketScale(players: { rating: number; basePriceLakh: number }[], purseLakh: number, openSlots: number): number {
  const top = players.map(p => freeMarketValue(p.rating, p.basePriceLakh)).sort((a, b) => b - a).slice(0, Math.max(1, openSlots));
  const sum = top.reduce((s, v) => s + v, 0);
  return sum > 0 ? Math.max(0.3, Math.min(4, (MARKET_SHARE * purseLakh) / sum)) : 1;
}
