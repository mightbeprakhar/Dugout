// Ball-by-ball T20 match engine.
//
// Each ball's outcome depends on the batter's skill against the bowler's (adjusted for the ground
// and pace or spin), the phase of the innings, whether the batter is new, and the match situation
// (required rate, wickets in hand). Weather can wash a game out, cut it short before the start, or
// stop a chase, which is then settled by a simplified DLS par score. Ties go to super overs.
//
// Hot path: no allocation per ball. Runs ~20M balls in a few seconds.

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

// phase multipliers: powerplay, middle, death
const PH4 = [1.2, 0.86, 1.1];
const PH6 = [0.88, 0.97, 1.5];
const PHW = [0.92, 0.88, 1.45];
const PH0 = [1.04, 1.0, 0.84];
const PH1 = [0.94, 1.1, 1.0];
/** Calibration: shifts the batter-vs-bowler balance so scoring matches the Impact Player era (~185 first innings). */
const D0 = 0.15;

/**
 * One legal ball. Returns -1 for a wicket, otherwise runs off the bat.
 * d = batter skill minus effective bowler skill; agg = aggression (-0.6 cautious … 1 all-out attack).
 */
export function ball(rng: Rng, d: number, ph: number, agg: number, fresh: boolean, groundRuns: number): number {
  d += D0;
  const bnd = Math.exp(1.1 * d) * groundRuns * (1 + 0.42 * agg) * (fresh ? 0.72 : 1);
  const w4 = 0.14 * bnd * PH4[ph]!;
  const w6 = 0.074 * bnd * PH6[ph]! * (1 + 0.25 * Math.max(0, agg));
  const wW = 0.049 * Math.exp(-1.55 * d) * (1 + 0.75 * Math.max(agg, -0.35)) * PHW[ph]! * (fresh ? 1.3 : 1);
  const w0 = 0.35 * Math.exp(-0.7 * d) * (1 - 0.2 * agg) * PH0[ph]!;
  const w1 = 0.37 * PH1[ph]! * (1 - 0.1 * Math.max(0, agg));
  const w2 = 0.066 * (1 + 0.15 * agg);
  const w3 = 0.004;
  let r = next(rng) * (w0 + w1 + w2 + w3 + w4 + w6 + wW);
  if ((r -= wW) < 0) return -1;
  if ((r -= w0) < 0) return 0;
  if ((r -= w1) < 0) return 1;
  if ((r -= w4) < 0) return 4;
  if ((r -= w2) < 0) return 2;
  if ((r -= w6) < 0) return 6;
  return 3;
}

const effBowl = (b: SimPlayer, v: Venue, home: boolean) => b.bowl * (b.bowlType === 'spin' ? v.spin : v.pace) * (home ? 1.02 : 1);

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

function pickBowler(rng: Rng, side: Side, v: Venue, home: boolean, ph: number, cap: number, last: number): number {
  let best = -1, bestScore = -1;
  const n = Math.min(side.bowlers.length, 16);
  for (let i = 0; i < n; i++) {
    if (i === last || overCount[i]! >= cap) continue;
    const b = side.bowlers[i]!;
    const s = (effBowl(b, v, home) + (b.ph?.[3 + ph] ?? 0)) * fit(b, ph) * (0.92 + 0.16 * next(rng));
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
  const homeBat = bat.team === homeTeam ? 1.03 : 1;
  const homeBowl = bowl.team === homeTeam;
  const cap = Math.max(1, Math.ceil(overs / 5));
  overCount.fill(0);
  faced.fill(0);
  let striker = 0, non = 1, nextIn = 2, runs = 0, wk = 0, balls = 0, last = -1;
  const maxWk = Math.min(10, order.length - 1);
  const quota = overs * 6;
  const done = (stopped = false): InningsResult => ({ runs, wkts: wk, balls, quota, stopped });

  for (let o = 0; o < overs; o++) {
    const ph = phaseOf(o, overs);
    const bi = pickBowler(rng, bowl, v, homeBowl, ph, cap, last);
    overCount[bi]!++;
    last = bi;
    const b = bowl.bowlers[bi]!;
    const eb = effBowl(b, v, homeBowl) + (b.ph?.[3 + ph] ?? 0);
    let legal = 0;
    while (legal < 6) {
      if (balls >= stopAtBall) return done(true);
      // wides and no-balls: one run, ball bowled again
      if (next(rng) < 0.04 - 0.02 * b.bowl) {
        runs++;
        if (stats) stats.conceded[b.idx]! += 1;
        if (target !== null && runs >= target) return done();
        continue;
      }
      legal++;
      balls++;
      const s = order[striker]!;
      let agg: number;
      if (target !== null) {
        const left = quota - balls + 1;
        agg = Math.max(-0.6, Math.min(1, ((target - runs) / left * 6 - 9) / 6));
        if (maxWk - wk <= 2) agg = Math.min(agg, 0.2);
      } else {
        agg = ph === 2 ? (wk <= 6 ? 0.35 : 0.1) : 0.05;
      }
      if (wk >= 7 && ph < 2) agg -= 0.3;
      const r = ball(rng, (s.bat + (s.ph?.[ph] ?? 0)) * homeBat - eb + form + (v.shift ?? 0), ph, agg, faced[striker]! < 6, v.runs);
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
        if (r & 1) { const t = striker; striker = non; non = t; }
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
  const bowler = bowl.bowlers.reduce((a, b) => (effBowl(b, v, false) > effBowl(a, v, false) ? b : a));
  const eb = effBowl(bowler, v, false);
  let runs = 0, wk = 0, striker = 0, non = 1, legal = 0;
  while (legal < 6 && wk < 2) {
    if (next(rng) < 0.03) { runs++; continue; }
    legal++;
    const r = ball(rng, batters[striker]!.bat - eb + (v.shift ?? 0), 2, 0.8, false, v.runs);
    if (r < 0) { wk++; striker = 2; }
    else { runs += r; if (r & 1) { const t = striker; striker = non; non = t; } }
    if (target !== null && runs >= target) break;
  }
  return runs;
}

// ---------- match ----------

export interface MatchOptions { knockout?: boolean }

/** Spread of a side's form on the day, in skill units. */
const FORM = 0.12;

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

export function describe(r: MatchResult): string {
  const fmt = (t: TeamId, i: InningsResult) => `${t} ${i.runs}/${i.wkts}${i.balls < i.quota && i.wkts < 10 ? ` (${Math.floor(i.balls / 6)}.${i.balls % 6})` : ''}`;
  if (r.method === 'no-result') return r.inn1.balls ? `${fmt(r.first, r.inn1)}, no result` : `${r.home} v ${r.away} washed out`;
  const s = `${fmt(r.first, r.inn1)} · ${fmt(r.second, r.inn2!)}`;
  if (r.method === 'super-over') return `${s} · ${r.winner} won the super over`;
  if (r.method === 'dls') return `${s} · ${r.winner} won on DLS (par ${r.par})`;
  if (r.winner === r.second) return `${s} · ${r.winner} won by ${10 - r.inn2!.wkts} wickets`;
  return `${s} · ${r.winner} won by ${r.inn1.runs - r.inn2!.runs} runs`;
}
