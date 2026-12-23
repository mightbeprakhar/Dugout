// Player ratings from what was known BEFORE the auction, never from what happened in it.
//
// results.json (who really bought whom, for how much) may only steer how closely AI teams replay
// history (settings.realism). It must never feed a rating, a sim profile, anything on screen, or
// the AI's free-market valuation. A test empties results.json and checks nothing here moves.
//
// - With a T20 record (stats.json, matches before the auction): value per match (all T20s, the IPL counting
//   double) from his recent record, shrunk by sample size towards his own longer record, and that towards
//   what players of his standing are worth, mapped to 0–99 along a fitted curve. See the value model below.
// - The rating curve and scales are fitted by scripts/fit-ratings.ts, which also checks the ratings
//   against a list of players public record puts at the top (data/rating-checklist.json). Nothing in
//   the model reads that list or any player's name.
// - Without one: the prior, from the base price the player set, capped/uncapped status, role and
//   whether he's in a marquee set.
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
 * What a rating reads from a record, measured by the pipeline (scripts/data/rate.ts): value per match above
 * average (`vb`, `vw`), balls per match and sample weights of his recent record (or peak window), the same for
 * his longer record (`long`), and his standing (`g`). Lines without those fields (no match in Cricsheet's
 * all-T20 files) fall back to the sim skills times IPL usage.
 */
export interface RatingInput {
  bat: number; bowl: number; m: number; bf?: number; bb?: number;
  vb?: number; vw?: number; bpm?: number; wpm?: number; sb?: number; sw?: number;
  /** The longer record: [vb, vw, bpm, wpm, effective balls faced, effective balls bowled]. */
  long?: number[];
  /** Standing before the date: an index into BASELINE. */
  g?: number;
  /** Age in completed years on the auction date; missing when we have no date of birth. Peak lines have none. */
  age?: number;
  /** The recent record is an all-time peak window: see TRUST. */
  pick?: true;
}

/** Tuning overrides for scripts/fit-ratings.ts (Node only; the browser has no process). */
const env = (k: string): string | undefined => (typeof process !== 'undefined' ? process.env?.[k] : undefined);

// ---- the value model (see ARCHITECTURE.md, "Ratings") ----
// Value per match, in "average balls" (scripts/data/t20.ts ratingImpact): league-, era- and phase-adjusted
// impact per ball above replacement level, times balls faced (batting) or bowled (bowling) per match. So volume
// counts: an opener who faces 30 balls a match at a good average is worth more than a hitter who faces 10 at a
// higher strike rate; a bowler gets his economy and his wickets, over his four overs.
//
// Then three layers, each trusted as far as its sample allows:
//   recent record  →  his own longer record  →  the baseline for players of his standing
// Recent is all his T20s with a one-year half-life (in the all-time draft, his peak window); longer is his last
// five years (in the draft, his whole career). An auction's base price is half of the last layer.

/** The sim's skill scale (scripts/data/skills.ts BAT_MID/BAT_K, BOWL_MID/BOWL_K): skill = MID + K × impact per ball. */
const SKILL = { batMid: 0.575, batK: 1.3, bowlMid: 0.68, bowlK: 1.1 };
/** Per-match value of one point on each side, fitted so elite batting and elite bowling rate alike (scripts/fit-ratings.ts). */
export const SCALE = { bat: 6.12, bowl: 4.759 };
/**
 * Replacement level, in impact per ball below league average: what the next man in the squad gives. Value is
 * counted from here, so a batter who faces 35 balls a match at a little above average is worth more than one
 * who faces 8 at a strike rate of 200, and a bowler is credited for bowling his four overs well.
 */
export const REPLACEMENT = { bat: Number(env('REPL_BAT') ?? 0.2), bowl: Number(env('REPL_BOWL') ?? 0.1) };
/**
 * What players of each standing are worth: established T20 internationals, other capped players, uncapped
 * players with 20 or more T20s, and uncapped players with less than that. The median value of each group, as
 * npm run data:ratings (scripts/data/rate-lines.ts) measures and prints it.
 */
export const BASELINE = [0.69, 0.48, 0.41, 0.02] as const;
/**
 * Players this old on the auction date shrink towards something lower: their next seasons fall short of their
 * records by more than younger players' do. `drop` is by how much the last layer has to come down for the
 * forecasts of both to be equally good (scripts/fit-age.ts: 0.115 ± 0.04 over 578 seasons of 230 players of 36 and
 * over; their records themselves are worth as much trust as anyone's). Never for an all-time peak.
 */
export const OLD = { age: 36, drop: Number(env('OLD_DROP') ?? 0.12) };
export const STANDING = ['established international', 'capped', 'uncapped, 20+ T20s', 'uncapped, little record'] as const;
/** Effective balls faced and bowled at which a recent record counts as much as what's behind it. */
export const RATE_BALLS = { bat: Number(env('RATE_BAT_BALLS') ?? 600), bowl: Number(env('RATE_BOWL_BALLS') ?? 480) };
/**
 * How much of a record it takes to be believed: a record of e effective balls counts e^p / (e^p + K^p) against
 * what's behind it (the longer record, then the baseline), K in RATE_BALLS. Going into an auction, set by how
 * well records of each size predicted the same players' next 12 months (2012–2025; ARCHITECTURE.md, "Ratings"):
 * a batter needs about 1,200 recent balls and 4,800 in the longer record to count half, and `p` above 1 keeps
 * less than a season's worth close to the baseline. An all-time peak isn't a forecast but a description of
 * three years, so it takes less.
 */
export const TRUST = {
  season: { recent: Number(env('RECENT_K') ?? 2), long: Number(env('LONG_K') ?? 8), p: Number(env('TRUST_P') ?? 1.5) },
  peak: { recent: 2, long: 2, p: 1 },
};
const believed = (balls: number, k: number, p: number) => balls ** p / (balls ** p + k ** p);
/** The base price's share of the last layer in an auction; the rest is the baseline. */
const PRICE_SHARE = 0.5;
/** A second skill counts this much on top of the better one, and only when it's above average. */
export const SECOND = Number(env('SECOND') ?? 0.6);
/**
 * The curves from value to rating: straight lines between these points (value, rating), fitted by
 * scripts/fit-ratings.ts. CURVE is for a player going into an auction, PEAK_CURVE for an all-time peak. They
 * differ because the values do: a forecast is shrunk hard, so its best and worst sit closer together than
 * three-year peaks do. Both put a middling international around 72; the peaks' top 1% spreads over 88–99.
 */
export const CURVE: [number, number][] = [[-0.133,53], [0.225,60], [0.557,72], [0.716,82], [0.891,86], [1.118,90]];
export const PEAK_CURVE: [number, number][] = [[0.02,56], [0.369,67], [0.518,71], [0.715,78], [0.944,83], [1.437,88], [1.634,92], [1.763,95], [1.992,98.6]];
/** An all-time peak line: a peak window, or (no longer record behind it) a whole career. */
const isPeak = (s: RatingInput) => !!s.pick || !s.long;
export const curveOf = (s: RatingInput) => (isPeak(s) ? PEAK_CURVE : CURVE);

interface Sides { bat: number; bowl: number; batAvg: number; bowlAvg: number; sb: number; sw: number }
const sides = (vb: number, vw: number, bpm: number, wpm: number, sb: number, sw: number): Sides => ({
  bat: (vb + REPLACEMENT.bat * bpm) / SCALE.bat, bowl: (vw + REPLACEMENT.bowl * wpm) / SCALE.bowl,
  batAvg: vb / SCALE.bat, bowlAvg: vw / SCALE.bowl, sb, sw,
});

/**
 * Batting and bowling value per match from the recent record (or peak window) as it stands: above replacement
 * (`bat`, `bowl`), above average (`batAvg`, `bowlAvg`), and how far to trust each (`sb`, `sw`). Lines without
 * the pipeline's fields read the sim skills and IPL usage instead, trusted by IPL balls.
 */
export function valueOf(s: RatingInput): Sides {
  const usage = (balls: number | undefined) => (s.m > 0 && balls ? balls / s.m : 0);
  const bpm = s.bpm ?? usage(s.bf), wpm = s.wpm ?? usage(s.bb);
  const vb = s.vb ?? ((s.bat - SKILL.batMid) / SKILL.batK) * bpm;
  const vw = s.vw ?? ((s.bowl - SKILL.bowlMid) / SKILL.bowlK) * wpm;
  const trust = (balls: number | undefined, k: number) => (balls ?? 0) / ((balls ?? 0) + k);
  return sides(vb, vw, bpm, wpm, s.sb ?? trust(s.bf, RATE_BALLS.bat), s.sw ?? trust(s.bb, RATE_BALLS.bowl));
}
/** The same from his longer record; his only record when the line has just one. */
export function longValueOf(s: RatingInput): Sides {
  if (!s.long) return valueOf(s);
  const [vb, vw, bpm, wpm, eb, ew] = s.long as [number, number, number, number, number, number];
  return sides(vb, vw, bpm, wpm, eb / (eb + RATE_BALLS.bat), ew / (ew + RATE_BALLS.bowl));
}

/** The value a rating corresponds to: CURVE read backwards. */
export function valueFromRating(r: number, curve = CURVE): number {
  let i = 1;
  while (i < curve.length - 1 && r > curve[i]![1]) i++;
  const [x0, y0] = curve[i - 1]!, [x1, y1] = curve[i]!;
  return x0 + ((r - y0) * (x1 - x0)) / (y1 - y0);
}

/** One side's value plus SECOND of the other's above average, so an all-rounder earns the bonus only with a second skill that is actually good. */
const withSecond = (v: Sides, bat: boolean) => (bat ? v.bat + SECOND * Math.max(0, v.bowlAvg * v.sw) : v.bowl + SECOND * Math.max(0, v.batAvg * v.sb));

/** How a rating was reached: each layer's value and weight. The rating is recent × wr + (longer × wl + base × (1 − wl)) × (1 − wr). */
export interface Layers { value: number; side: 'bat' | 'bowl'; recent: number | null; wr: number; long: number; wl: number; base: number; balls: number }

/**
 * One number for a player, from the side he's known for (the better one on his longer record, each weighed by
 * its sample). `prior` is the rating his base price and status imply; leave it out where there is no price (the
 * all-time draft, retained players) and the last layer is the baseline alone.
 */
export function layersOf(s: RatingInput, prior?: number): Layers {
  const L = longValueOf(s);
  const bat = L.sb * withSecond(L, true) >= L.sw * withSecond(L, false);
  const K = bat ? RATE_BALLS.bat : RATE_BALLS.bowl;
  const balls = (v: Sides) => { const t = Math.min(0.999, bat ? v.sb : v.sw); return (K * t) / (1 - t); };
  const trust = isPeak(s) ? TRUST.peak : TRUST.season, group = BASELINE[s.g ?? 1]!;
  const old = !isPeak(s) && s.age !== undefined && s.age >= OLD.age ? OLD.drop : 0;
  const base = (prior === undefined ? group : (1 - PRICE_SHARE) * group + PRICE_SHARE * valueFromRating(prior)) - old;
  const long = withSecond(L, bat), eL = balls(L);
  if (!s.long) { // one record: straight to the baseline
    const wl = believed(eL, trust.long * K, trust.p);
    return { value: wl * long + (1 - wl) * base, side: bat ? 'bat' : 'bowl', recent: null, wr: 0, long, wl, base, balls: eL };
  }
  const R = valueOf(s), eR = balls(R);
  const wr = believed(eR, trust.recent * K, trust.p);
  // the recent balls are in the longer record too: there they count only for what the recent layer didn't use
  const rest = Math.max(0, eL - eR) + eR * (1 - wr);
  const wl = believed(rest, trust.long * K, trust.p);
  const recent = withSecond(R, bat);
  return { value: wr * recent + (1 - wr) * (wl * long + (1 - wl) * base), side: bat ? 'bat' : 'bowl', recent, wr, long, wl, base, balls: eL };
}
export const combinedValue = (s: RatingInput, prior?: number): number => layersOf(s, prior).value;

/** Value to a 0–99 rating along a curve (the end segments carry on past the last points). */
export function ratingFromValue(v: number, curve = CURVE): number {
  let i = 1;
  while (i < curve.length - 1 && v > curve[i]![0]) i++;
  const [x0, y0] = curve[i - 1]!, [x1, y1] = curve[i]!;
  return Math.round(clamp(y0 + ((v - x0) * (y1 - y0)) / (x1 - x0), 0, 99));
}

/** A player's rating from his record (layersOf). The role doesn't enter: value decides, not the label. */
export function ratingFromSkills(_role: Role, s: RatingInput, prior?: number): number {
  return ratingFromValue(combinedValue(s, prior), curveOf(s));
}

/** The lowest rating a legend with a full T20 record gets. */
export const LEGEND_MIN = 91;
/** T20s (every competition, in the record being rated) a Hall of Famer needs for the whole lift; fewer give that share of it. */
export const LEGEND_T20S = 70;
/**
 * How much of the legend lift a player gets, 0–1. Honours won in T20 cricket itself (the IPL's greatest squad,
 * career milestones: `earned`) carry it whole; the others only as far as there's T20 evidence, so a Test great
 * with a handful of T20s isn't rated above the format's best (under 25 matches: less than half the lift).
 */
export const legendLift = (t20s: number, earned: boolean): number => (earned ? 1 : Math.round(100 * clamp(t20s / LEGEND_T20S, 0, 1)) / 100);
/** The record the whole lift takes to LEGEND_MIN. */
const LEGEND_FROM = 58;
/** Where the whole lift takes a record: 58 → 91, 82 → 94, 92 → 97, 99 → 99, so the record still decides the order. */
function fullLegend(record: number): number {
  const x = clamp((record - LEGEND_FROM) / (99 - LEGEND_FROM), 0, 1);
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
 * International standing: an optional input of the all-time draft's peak pool, off unless
 * data/rating-config.json turns it on (then `npm run data:draft`). A small lift for players with many T20Is who
 * did well in them, World Cup matches counting double: up to `max` points, in proportion to how much he played
 * (all of it from `full` T20Is, World Cup ones twice) and to how far his T20I record rates above a middling
 * international's (`from`; all of it at `to`). It never takes anyone to LEGEND_MIN, and legends, who have a lift
 * of their own, don't get it.
 */
export const INTL = { min: 40, worldCup: 2, full: 100, from: 72, to: 88, max: 4 } as const;
/** T20Is played, World Cup ones among them, and the record: value per match (bat, bowl), balls per match, balls. */
export interface IntlRecord { n: number; wc: number; line: number[] }
/** What his T20I record alone rates, shrunk like a whole-career line. */
export const internationalRating = (i: IntlRecord): number => {
  const [vb, vw, bpm, wpm, eb, ew] = i.line as [number, number, number, number, number, number];
  return ratingFromValue(combinedValue({ bat: 0, bowl: 0, m: 0, vb, vw, bpm, wpm, sb: eb / (eb + RATE_BALLS.bat), sw: ew / (ew + RATE_BALLS.bowl), g: 0 }), PEAK_CURVE);
};
export function internationalLift(record: number, i: IntlRecord | undefined): number {
  if (!i || i.n < INTL.min) return 0;
  const played = clamp((i.n + i.wc) / INTL.full, 0, 1), good = clamp((internationalRating(i) - INTL.from) / (INTL.to - INTL.from), 0, 1);
  return Math.max(0, Math.min(LEGEND_MIN - 1, record + Math.round(INTL.max * played * good)) - record);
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

/** A player's rating as of the auction: from his record if he has one, with the prior in the last layer; else the prior. */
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

/** The most the free market pays for a player, over what the next-best player of his kind is worth. */
export const OVER_NEXT = Number(env('OVER_NEXT') ?? 1.5);
/** Players a team would look at for the same job. */
const KIND: Record<Role, string> = { BAT: 'bat', WK: 'bat', AR: 'ar', PACE: 'pace', SPIN: 'spin' };
/**
 * The cap on a free-market bid for each player: OVER_NEXT times the value of the best other player of his kind
 * in this auction rated no higher than him (of anyone, if he's the last of his kind). Without it a team's need, its taste
 * and a lucky draw multiply, and in a mini-auction one player soaks up a purse that could buy the next man
 * and change. Ratings and base prices only.
 */
export function bidCaps(players: { rating: number; basePriceLakh: number; role: Role }[], scale: number): number[] {
  const order = players.map((_, i) => i).sort((a, b) => players[b]!.rating - players[a]!.rating);
  const caps = new Array<number>(players.length);
  // from the lowest rated up: the best seen so far of each kind, and of all
  const next = new Map<string, number>();
  for (const i of order.reverse()) {
    const p = players[i]!, own = freeMarketValue(p.rating, p.basePriceLakh, scale), kind = KIND[p.role];
    caps[i] = Math.max(p.basePriceLakh, Math.round(OVER_NEXT * (next.get(kind) ?? next.get('any') ?? own)));
    const plain = freeMarketValue(p.rating, 0, scale); // his worth, not a base price he set himself
    for (const k of [kind, 'any']) next.set(k, Math.max(next.get(k) ?? 0, plain));
  }
  return caps;
}

const CAP_BEND = Number(env('CAP_BEND') ?? 3);
/**
 * A team's limit once the cap has its say: it levels off towards the cap instead of stopping dead at it, so the
 * team that wants him most still goes highest, and none goes past the cap.
 */
export const underCap = (bidLakh: number, capLakh: number | undefined): number => (capLakh ? bidLakh / (1 + (bidLakh / capLakh) ** CAP_BEND) ** (1 / CAP_BEND) : bidLakh);

/**
 * The free market's share of the purses in the room: in a big auction more than this and purses run out before
 * squads fill. A mini-auction has few slots and few bidders with room for each player, so prices stop further
 * below what he's worth to the winner, and it takes a higher share to spend about what those auctions spent.
 */
const MARKET_SHARE = { mega: 0.6, mini: 0.8 };
/** The same where bidCaps applies (season auctions): it stops the bidding for the best players short, and this puts that money back into the rest. */
const CAPPED_SHARE = { mega: Number(env('MEGA_SHARE') ?? 0.95), mini: Number(env('MINI_SHARE') ?? 1.3) };
/** Teams with this many open slots or more each are building a squad: a big auction. */
const MEGA_SLOTS = 12;

/**
 * How much money this auction has, relative to the free-market curve: the curve is in lakh, but
 * purses grew about threefold from 2008 to 2025 and a mini-auction has far less to spend. The scale
 * makes the free-market values of the best players, one per open squad slot, add up to MARKET_SHARE of
 * the purses in the room. Only as many overseas players count as there are overseas slots: in a mini-auction
 * most of the best names are overseas, few of them can be bought, and the money goes to those who can.
 * Pre-auction facts only: purses, squad sizes, ratings and base prices.
 */
export function marketScale(players: { rating: number; basePriceLakh: number; overseas: boolean }[], purseLakh: number, openSlots: number, overseasSlots: number, teams: number, capped = false): number {
  const share = capped ? CAPPED_SHARE : MARKET_SHARE;
  const all = players.map(p => ({ v: freeMarketValue(p.rating, p.basePriceLakh), overseas: p.overseas })).sort((a, b) => b.v - a.v);
  let sum = 0, slots = Math.max(1, openSlots), abroad = overseasSlots;
  for (const p of all) {
    if (!slots) break;
    if (p.overseas && abroad-- <= 0) continue;
    sum += p.v; slots--;
  }
  return sum > 0 ? Math.max(0.3, Math.min(4, ((openSlots / teams >= MEGA_SLOTS ? share.mega : share.mini) * purseLakh) / sum)) : 1;
}
