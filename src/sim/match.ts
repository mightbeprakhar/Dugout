// Ball-by-ball T20 match engine.
//
// Each ball's outcome depends on the batter's skill and the bowler's (adjusted for the ground and pace or
// spin), the phase of the innings, whether the batter is new, and the match situation (required rate,
// wickets lost). Weather can wash a game out, cut it short before the start, or
// stop a chase, which is then settled by a simplified DLS par score. Ties go to super overs.
//
// Hot path: no allocation and no exp() per ball. Runs ~20M balls in a few seconds.

import { next } from '../engine/rng';
import type { TeamId } from '../engine/types';
import type { SimPlayer, Venue } from './model';

export type Rng = { rngState: number };

export interface Side {
  team: TeamId;
  batting: SimPlayer[]; // batting order, 11 players
  bowlers: SimPlayer[]; // everyone who may bowl, best first
}

/** Per-player season counters, indexed by SimPlayer.idx. */
export interface Stats {
  runs: Float64Array;
  balls: Float64Array;
  outs: Float64Array;
  wkts: Float64Array;
  conceded: Float64Array;
  bowled: Float64Array; // legal balls bowled
}

export function makeStats(n: number): Stats {
  return { runs: new Float64Array(n), balls: new Float64Array(n), outs: new Float64Array(n), wkts: new Float64Array(n), conceded: new Float64Array(n), bowled: new Float64Array(n) };
}

export interface InningsResult {
  runs: number;
  wkts: number;
  balls: number; // legal balls faced
  quota: number; // balls allowed (for net run rate: all out counts as the full quota)
  stopped: boolean; // halted by rain
}

export interface MatchResult {
  home: TeamId;
  away: TeamId;
  first: TeamId; // batted first
  second: TeamId;
  inn1: InningsResult;
  inn2: InningsResult | null;
  winner: TeamId | null; // null = no result
  method: 'normal' | 'dls' | 'super-over' | 'no-result';
  overs: number;
  par?: number; // DLS par at the stop
  /** Runs credited to the side batting first for net run rate (DLS par when the chase was cut). */
  nrrFirstRuns: number;
}

// ---------- the ball ----------

// Every ball is a wicket, a dot, 2 (or 3), 4 or 6, each with a weight against a single (weight 1). The weights are
// exp(a + b·x), fitted to 236,000 IPL balls, 2008-2026, against the skills this file plays with (each player's from
// before that season): npm run fit:balls prints them. What the fit says, and why it's written this way:
// - a better batter mostly hits more sixes and gets out a little less; a better bowler mostly bowls more dots and
//   gives fewer boundaries. Neither moves wickets much ball by ball, so no innings runs away with itself.
// - low-scoring seasons had fewer sixes and more dots, not more wickets (ERA).
// - a side with wickets in hand attacks and one that has lost several digs in, which pulls every innings back
//   towards six down (DOWN).
//                    wicket   dot     2       4       6
const START = /*   */ [-2.126, -0.911, -1.955, -1.453, -2.578];
const BAT = /*     */ [-0.602, 0.134, 0.042, 0.295, 1.025];
const BOWL = /*    */ [0.157, 0.415, 0.043, -0.527, -0.484];
/**
 * Per wicket lost beyond the usual number at this point. The wicket column here and in TAIL is set by how wickets really
 * spread per innings (npm run data:calibrate -- check), not by the fit (-0.071 and 0.355): the fit can't see the pitch,
 * and the sides that lost many were often on a bad one.
 */
const DOWN = /*    */ [-0.1, 0.116, -0.04, -0.072, -0.128];
/** Chasing: per 6 runs an over needed above 9. */
const NEED = /*    */ [0.226, -0.24, 0.067, 0.067, 0.417];
/** One step of a season's scoring level (Venue.shift). */
const ERA = /*     */ [0.141, -0.246, -0.184, 0.318, 1];
/** A side having a good day: fitted to how far real innings spread, beyond what skill and luck explain. */
const DAY = /*     */ [-0.5, -0.6, 0, 0.6, 0.9];
/** Added in the powerplay, the middle, the death, and the last two overs. */
const PHASE = [
  /*               */ [0.526, 0.817, 0.157, 1.154, 0.549],
  /*               */ [0, 0, 0, 0, 0],
  /*               */ [0.462, -0.121, 0.272, 0.287, 0.497],
  /*               */ [1.059, -0.148, 0.725, 0.683, 1.069],
];
/** His first six balls. */
const FRESH = /*   */ [-0.134, 0.374, -0.04, -0.189, -0.529];
/** Seven down or more: the tail has a swing. */
const TAIL = /*    */ [0.25, 0.314, 0.059, 0.169, 0.233];
/** The last pair, on top of that: they hang on. */
const LAST = /*    */ [-0.1, 0.264, -0.237, -0.136, -0.267];
/** Wickets an innings has usually lost after a share x of its balls. */
const usual = (x: number) => 6 * x ** 1.25;

// A weight is a product, so everything that doesn't change from ball to ball is worked out once: by phase, for a new
// batter and the tail, by wickets down, by the stage of the innings, and by how hard the chase is (in steps of 1/64).
const K = 5;
const table = (n: number, f: (i: number, k: number) => number) => { const t = new Float64Array(n * K); for (let i = 0; i < n; i++) for (let k = 0; k < K; k++) t[i * K + k] = Math.exp(f(i, k)); return t; };
const BY_PHASE = table(4, (i, k) => START[k]! + PHASE[i]![k]!);
/** fresh × 3 + tail (0, 1, or 2 for the last pair). */
const BY_STATE = table(6, (i, k) => (i >= 3 ? FRESH[k]! : 0) + (i % 3 ? TAIL[k]! : 0) + (i % 3 === 2 ? LAST[k]! : 0));
const BY_WICKETS = table(11, (i, k) => DOWN[k]! * i);
const BY_NEED = table(161, (i, k) => NEED[k]! * (i / 64 - 1));
const stages = new Map<number, Float64Array>();
/** By legal balls bowled, for an innings of this many. */
const byStage = (quota: number): Float64Array => stages.get(quota) ?? (stages.set(quota, table(quota, (i, k) => -DOWN[k]! * usual(i / quota))), stages.get(quota)!);

/** The weights of the next ball: wicket, dot, 2 or 3, 4, 6, against 1 for a single. */
const W = new Float64Array(K);

/** One legal ball from W. Returns -1 for a wicket, LEG_BYE, otherwise runs off the bat. */
function ball(rng: Rng): number {
  const wW = W[0]!, w0 = W[1]!, w2 = W[2]!, w4 = W[3]!;
  let r = next(rng) * (wW + w0 + 1 + w2 + w4 + W[4]!);
  if ((r -= wW) < 0) return -1;
  if ((r -= w0) < 0) return r > -0.045 * w0 ? LEG_BYE : 0;
  if ((r -= 1) < 0) return 1;
  if ((r -= w4) < 0) return 4;
  if ((r -= w2) < 0) return r < -0.06 * w2 ? 2 : 3;
  return 6;
}
/** No run off the bat, but they ran one: about one dot in twenty. */
const LEG_BYE = 7;

const effBowl = (b: SimPlayer, v: Venue) => b.bowl * (b.bowlType === 'spin' ? v.spin : v.pace);

function phaseOf(over: number, overs: number): number {
  const pp = Math.max(1, Math.round(overs * 0.3));
  const death = overs - Math.max(1, Math.round(overs * 0.25));
  return over < pp ? 0 : over >= death ? 2 : 1;
}

function fit(b: SimPlayer, ph: number): number {
  if (b.bowlType === 'spin') return ph === 1 ? 1.12 : ph === 0 ? 0.92 : 0.86;
  return ph === 1 ? 0.95 : 1.08;
}

const overCount = new Int8Array(16);
const faced = new Int16Array(12);
/** This innings' weights: what the bowler, phase, ground and day come to for the over, and each batter's by phase. */
const overW = new Float64Array(K), dayW = new Float64Array(K), batW = new Float64Array(12 * 3 * K), batKnown = new Uint8Array(12 * 3);

function pickBowler(rng: Rng, side: Side, v: Venue, ph: number, cap: number, last: number): number {
  let best = -1, bestScore = -1;
  const n = Math.min(side.bowlers.length, 16);
  for (let i = 0; i < n; i++) {
    if (i === last || overCount[i]! >= cap) continue;
    const b = side.bowlers[i]!;
    const s = (effBowl(b, v) + (b.ph?.[3 + ph] ?? 0)) * fit(b, ph) * (0.92 + 0.16 * next(rng));
    if (s > bestScore) { bestScore = s; best = i; }
  }
  if (best >= 0) return best;
  for (let i = 0; i < n; i++) if (i !== last) return i; // everyone capped: whoever is left
  return 0;
}

// ---------- innings ----------

export function innings(
  rng: Rng, bat: Side, bowl: Side, v: Venue, homeTeam: TeamId, overs: number,
  target: number | null, stats: Stats | null, stopAtBall = Infinity, form = 0,
): InningsResult {
  const order = bat.batting;
  const day = form + (bat.team === homeTeam ? HOME : bowl.team === homeTeam ? -HOME : 0), era = v.shift ?? 0;
  for (let k = 0; k < K; k++) dayW[k] = Math.exp(ERA[k]! * era + DAY[k]! * day) * (k >= 3 ? v.runs : 1);
  batKnown.fill(0);
  const cap = Math.max(1, Math.ceil(overs / 5));
  overCount.fill(0);
  faced.fill(0);
  let striker = 0, non = 1, nextIn = 2, runs = 0, wk = 0, balls = 0, last = -1;
  const maxWk = Math.min(10, order.length - 1);
  const quota = overs * 6, stage = byStage(quota);
  const done = (stopped = false): InningsResult => ({ runs, wkts: wk, balls, quota, stopped });

  for (let o = 0; o < overs; o++) {
    const ph = phaseOf(o, overs);
    const bi = pickBowler(rng, bowl, v, ph, cap, last);
    overCount[bi]!++;
    last = bi;
    const b = bowl.bowlers[bi]!;
    const eb = effBowl(b, v) + (b.ph?.[3 + ph] ?? 0), slog = ph === 2 && o >= overs - 2 ? 3 : ph;
    for (let k = 0; k < K; k++) overW[k] = BY_PHASE[slog * K + k]! * dayW[k]! * Math.exp(BOWL[k]! * eb);
    let legal = 0;
    while (legal < 6) {
      if (balls >= stopAtBall) return done(true);
      // wides and no-balls: about four and a half an innings, now and then to the boundary; ball bowled again
      const wide = next(rng), chance = 0.05 - 0.02 * b.bowl;
      if (wide < chance) {
        const x = wide < 0.08 * chance ? 5 : 1;
        runs += x;
        if (stats) stats.conceded[b.idx]! += x;
        if (target !== null && runs >= target) return done();
        continue;
      }
      legal++;
      balls++;
      const s = order[striker]!;
      const at = (striker * 3 + ph) * K;
      if (!batKnown[striker * 3 + ph]) {
        const skill = s.bat + (s.ph?.[ph] ?? 0);
        for (let k = 0; k < K; k++) batW[at + k] = Math.exp(BAT[k]! * skill);
        batKnown[striker * 3 + ph] = 1;
      }
      const state = ((faced[striker]! < 6 ? 3 : 0) + (wk === 9 ? 2 : wk >= 7 ? 1 : 0)) * K, down = wk * K, st = (balls - 1) * K;
      // 0 is what batting first plays at; chasing, from 3 an over (-1) to 18 (1.5)
      const need = target === null ? 64 * K : Math.round(64 * Math.max(0, Math.min(2.5, ((target - runs) / (quota - balls + 1) * 6 - 3) / 6))) * K;
      for (let k = 0; k < K; k++) W[k] = overW[k]! * batW[at + k]! * BY_STATE[state + k]! * BY_WICKETS[down + k]! * stage[st + k]! * BY_NEED[need + k]!;
      const hit = ball(rng), r = hit === LEG_BYE ? 0 : hit;
      faced[striker]!++;
      if (stats) { stats.balls[s.idx]! += 1; stats.bowled[b.idx]! += 1; }
      if (r < 0) {
        wk++;
        if (stats) { stats.outs[s.idx]! += 1; stats.wkts[b.idx]! += 1; }
        if (wk >= maxWk) return done();
        striker = nextIn;
        faced[striker] = 0;
        nextIn++;
      } else {
        runs += r;
        if (stats) { stats.runs[s.idx]! += r; stats.conceded[b.idx]! += r; }
        if (hit === LEG_BYE) runs++;
        if (hit & 1) { const t = striker; striker = non; non = t; }
        if (target !== null && runs >= target) return done();
      }
    }
    const t = striker; striker = non; non = t;
  }
  return done();
}

// ---------- DLS ----------

// Simplified Duckworth–Lewis resources: R(u, w) = F(w)·(1 − e^(−b·u/F(w))), normalised so 50 overs, 0 down = 100%.
const DLS_B = 0.0275;
const DLS_F = [1, 0.93, 0.85, 0.74, 0.62, 0.49, 0.37, 0.26, 0.16, 0.07];
const DLS_NORM = 1 - Math.exp(-DLS_B * 50);

/** Percentage of a 50-over innings' resources left with u overs to go and w wickets down. */
export function resource(oversLeft: number, wktsLost: number): number {
  if (wktsLost >= 10 || oversLeft <= 0) return 0;
  const f = DLS_F[wktsLost]!;
  return (100 * f * (1 - Math.exp(-DLS_B * oversLeft / f))) / DLS_NORM;
}

/** Par score for the chasing side when its innings stops early. */
export function dlsPar(firstRuns: number, overs: number, ballsUsed: number, wktsLost: number): number {
  const r1 = resource(overs, 0);
  const used = r1 - resource((overs * 6 - ballsUsed) / 6, wktsLost);
  return Math.floor((firstRuns * used) / r1);
}

// ---------- super over ----------

function superOver(rng: Rng, bat: Side, bowl: Side, v: Venue, target: number | null): number {
  const batters = bat.batting.slice().sort((a, b) => b.bat - a.bat).slice(0, 3);
  const bowler = bowl.bowlers.reduce((a, b) => (effBowl(b, v) > effBowl(a, v) ? b : a));
  const eb = effBowl(bowler, v), era = v.shift ?? 0;
  let runs = 0, wk = 0, striker = 0, non = 1, legal = 0;
  while (legal < 6 && wk < 2) {
    if (next(rng) < 0.03) { runs++; continue; }
    legal++;
    // the last two overs' cricket, chasing twelve or fifteen
    for (let k = 0; k < K; k++) W[k] = BY_PHASE[3 * K + k]! * Math.exp(BAT[k]! * batters[striker]!.bat + BOWL[k]! * eb + NEED[k]! + ERA[k]! * era) * (k >= 3 ? v.runs : 1);
    const hit = ball(rng), r = hit === LEG_BYE ? 1 : hit;
    if (r < 0) { wk++; striker = 2; }
    else { runs += r; if (r & 1) { const t = striker; striker = non; non = t; } }
    if (target !== null && runs >= target) break;
  }
  return runs;
}

// ---------- match ----------

export interface MatchOptions { knockout?: boolean }

/** Spread of a side's form on the day, and what playing at home is worth, in steps of DAY. */
const FORM = 0.12, HOME = 0.03;

export function playMatch(rng: Rng, home: Side, away: Side, v: Venue, stats: Stats | null, _opts: MatchOptions = {}): MatchResult {
  let overs = 20;
  let stopAt = Infinity;
  const base = { home: home.team, away: away.team };
  if (next(rng) < v.rain) {
    const kind = next(rng);
    if (kind < 0.45) {
      const empty: InningsResult = { runs: 0, wkts: 0, balls: 0, quota: 0, stopped: true };
      return { ...base, first: home.team, second: away.team, inn1: empty, inn2: null, winner: null, method: 'no-result', overs: 0, nrrFirstRuns: 0 };
    }
    if (kind < 0.75) overs = 6 + Math.floor(next(rng) * 12);
    else stopAt = 30 + Math.floor(next(rng) * 85); // the chase gets stopped somewhere after 5 overs
  }
  const homeWinsToss = next(rng) < 0.5;
  const chase = next(rng) < 0.65;
  const tossWinner = homeWinsToss ? home : away;
  const tossLoser = homeWinsToss ? away : home;
  const first = chase ? tossLoser : tossWinner;
  const second = chase ? tossWinner : tossLoser;

  // how each side turns up on the day
  const f1 = (next(rng) + next(rng) - 1) * FORM, f2 = (next(rng) + next(rng) - 1) * FORM;
  const inn1 = innings(rng, first, second, v, v.home, overs, null, stats, Infinity, f1 - f2);
  const target = inn1.runs + 1;
  const inn2 = innings(rng, second, first, v, v.home, overs, target, stats, stopAt, f2 - f1);
  const common = { ...base, first: first.team, second: second.team, inn1, inn2, overs };

  if (inn2.stopped && inn2.runs < target) {
    if (inn2.balls < 30) return { ...common, winner: null, method: 'no-result', nrrFirstRuns: inn1.runs };
    const par = dlsPar(inn1.runs, overs, inn2.balls, inn2.wkts);
    if (inn2.runs !== par) return { ...common, winner: inn2.runs > par ? second.team : first.team, method: 'dls', par, nrrFirstRuns: par };
    return { ...common, winner: superOverWinner(rng, first, second, v), method: 'super-over', par, nrrFirstRuns: par };
  }
  if (inn2.runs >= target) return { ...common, winner: second.team, method: 'normal', nrrFirstRuns: inn1.runs };
  if (inn2.runs < inn1.runs) return { ...common, winner: first.team, method: 'normal', nrrFirstRuns: inn1.runs };
  return { ...common, winner: superOverWinner(rng, first, second, v), method: 'super-over', nrrFirstRuns: inn1.runs };
}

/** Super overs, repeated while tied (the side batting second in the match bats first in the super over). */
function superOverWinner(rng: Rng, first: Side, second: Side, v: Venue): TeamId {
  for (let i = 0; i < 6; i++) {
    const a = superOver(rng, second, first, v, null);
    const b = superOver(rng, first, second, v, a + 1);
    if (a !== b) return a > b ? second.team : first.team;
  }
  return next(rng) < 0.5 ? first.team : second.team;
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function describe(r: MatchResult): string {
  const fmt = (t: TeamId, i: InningsResult) => `${t} ${i.runs}/${i.wkts}${i.balls < i.quota && i.wkts < 10 ? ` (${Math.floor(i.balls / 6)}.${i.balls % 6})` : ''}`;
  if (r.method === 'no-result') return r.inn1.balls ? `${fmt(r.first, r.inn1)}, no result` : `${r.home} v ${r.away} washed out`;
  const s = `${fmt(r.first, r.inn1)} · ${fmt(r.second, r.inn2!)}`;
  if (r.method === 'super-over') return `${s} · ${r.winner} won the super over`;
  if (r.method === 'dls') return `${s} · ${r.winner} won on DLS (par ${r.par})`;
  if (r.winner === r.second) return `${s} · ${r.winner} won by ${count(10 - r.inn2!.wkts, 'wicket')}`;
  return `${s} · ${r.winner} won by ${count(r.inn1.runs - r.inn2!.runs, 'run')}`;
}
