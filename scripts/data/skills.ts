// Turns a player's IPL ball-by-ball record before an auction into the simulator's batting and bowling skills.
//
// Every number is relative to the league in the same seasons, so a 2014 player is measured against 2014
// scoring and a 2026 player against 2026 scoring: the match engine stays calibrated to one era and the
// skills say who was better than whom. Recent seasons count more. Small samples lean on the prior
// (the role-and-rating placeholder), so a debutant keeps his placeholder and a veteran is all record.

import type { Role } from '../../src/engine/types';
import type { BatLine, BowlLine, Cricsheet, CsPerson } from './sources';
import type { T20Record } from './t20';

export interface StatLine {
  /** IPL matches, runs, balls faced, dismissals, wickets, balls bowled, runs conceded: career before the auction. */
  m: number; r: number; bf: number; o: number; w: number; bb: number; rc: number;
  /** Seasons in the record, most recent last. */
  last: number;
  /** Sim skills (0-1) after blending record and prior. */
  bat: number; bowl: number;
  bowlType: 'pace' | 'spin';
  keeper?: boolean;
  /** Teams of this season he played for in earlier IPL seasons, most recent last. */
  teams?: string[];
  /** T20 matches (all competitions) the skills are based on. */
  n?: number;
  /** What ratings read (see t20Skills): value per match above average, balls per match and sample weights. */
  vb?: number; vw?: number; bpm?: number; wpm?: number; sb?: number; sw?: number;
  /** Phase adjustments to the skills: batting [powerplay, middle, death], then bowling, added on top of bat/bowl. */
  ph?: number[];
  // ---- stat sheet (career before the auction; any field that would be 0 is left out) ----
  /** Batting innings, high score, fifties, hundreds, fours, sixes, dot balls faced. */
  i?: number; hs?: number; h50?: number; h100?: number; f4?: number; s6?: number; df?: number;
  /** Batting runs and balls by phase: [powerplay runs, balls, middle runs, balls, death runs, balls]. */
  bp?: number[];
  /** Usual batting position (average, one decimal). */
  pos?: number;
  /** Dot balls bowled, best figures (wickets, runs). */
  db?: number; bw?: number; br?: number;
  /** Bowling runs and balls by phase, same layout as bp. */
  wp?: number[];
  /** Catches and stumpings. */
  ct?: number; st?: number;
  /** Form: the last IPL season before the auction (year, matches, runs, balls, outs, wickets, balls, runs conceded). */
  ls?: { y: number; m: number; r?: number; bf?: number; o?: number; w?: number; bb?: number; rc?: number };
}

/** The stat-sheet part of a StatLine: career totals before `season`, and the last season's headline numbers. */
function sheet(p: CsPerson, season: number, from = 0): Partial<StatLine> {
  const c = { i: 0, hs: 0, h50: 0, h100: 0, f4: 0, s6: 0, df: 0, bp: [0, 0, 0, 0, 0, 0], pos: 0, posN: 0, db: 0, bw: 0, br: 0, wp: [0, 0, 0, 0, 0, 0], ct: 0, st: 0 };
  let lastY = 0;
  for (const [y, s] of p.seasons) {
    if (y >= season || y < from) continue;
    const k = s.card;
    c.i += s.bat.inn; c.hs = Math.max(c.hs, k.hs); c.h50 += k.i50; c.h100 += k.i100; c.f4 += s.bat.f4; c.s6 += s.bat.s6; c.df += k.dotF;
    for (let j = 0; j < 3; j++) { c.bp[2 * j]! += k.bR[j]!; c.bp[2 * j + 1]! += k.bB[j]!; c.wp[2 * j]! += k.wR[j]!; }
    c.wp[1]! += s.bowl.pp; c.wp[3]! += s.bowl.mid; c.wp[5]! += s.bowl.death;
    c.pos += k.posSum; c.posN += k.posN;
    c.db += k.dotB; c.ct += k.ct; c.st += k.st;
    if (k.bestW > c.bw || (k.bestW === c.bw && k.bestW > 0 && k.bestR < c.br)) { c.bw = k.bestW; c.br = k.bestR; }
    if (y > lastY) lastY = y;
  }
  const out: Partial<StatLine> = {};
  const put = <K extends keyof StatLine>(key: K, v: StatLine[K] | undefined, keep: boolean) => { if (keep && v !== undefined) out[key] = v; };
  put('i', c.i, c.i > 0); put('hs', c.hs, c.hs > 0); put('h50', c.h50, c.h50 > 0); put('h100', c.h100, c.h100 > 0);
  put('f4', c.f4, c.f4 > 0); put('s6', c.s6, c.s6 > 0); put('df', c.df, c.df > 0);
  put('bp', c.bp, c.bp.some(x => x > 0));
  put('pos', Math.round((c.pos / Math.max(1, c.posN)) * 10) / 10, c.posN > 0);
  put('db', c.db, c.db > 0); put('bw', c.bw, c.bw > 0); put('br', c.br, c.wp[1]! + c.wp[3]! + c.wp[5]! > 0);
  put('wp', c.wp, c.wp.some(x => x > 0));
  put('ct', c.ct, c.ct > 0); put('st', c.st, c.st > 0);
  const l = p.seasons.get(lastY);
  if (l) {
    const ls: NonNullable<StatLine['ls']> = { y: lastY, m: l.m };
    if (l.bat.r) ls.r = l.bat.r; if (l.bat.b) ls.bf = l.bat.b; if (l.bat.o) ls.o = l.bat.o;
    if (l.bowl.w) ls.w = l.bowl.w; if (l.bowl.b) ls.bb = l.bowl.b; if (l.bowl.r) ls.rc = l.bowl.r;
    out.ls = ls;
  }
  return out;
}

/**
 * A player's IPL sheet for seasons `from` to `to` only (an all-time peak window): totals, the stat sheet and
 * the last season of the window as his form line.
 */
export function iplWindow(p: CsPerson, from: number, to: number): Pick<StatLine, 'm' | 'r' | 'bf' | 'o' | 'w' | 'bb' | 'rc' | 'last'> & Partial<StatLine> {
  const t = { m: 0, r: 0, bf: 0, o: 0, w: 0, bb: 0, rc: 0, last: 0, keep: 0 };
  for (const [y, s] of p.seasons) {
    if (y < from || y > to) continue;
    t.m += s.m; t.r += s.bat.r; t.bf += s.bat.b; t.o += s.bat.o; t.w += s.bowl.w; t.bb += s.bowl.b; t.rc += s.bowl.r; t.keep += s.keep;
    t.last = Math.max(t.last, y);
  }
  const { keep, ...tot } = t;
  return { ...tot, ...sheet(p, to + 1, from), ...(keep >= 3 ? { keeper: true } : {}) };
}

// Where an exactly league-average record lands. Tuned with `npm run season` so the engine stays at ~186/6.
export const BAT_MID = Number(process.env.BAT_MID ?? 0.575);
export const BOWL_MID = Number(process.env.BOWL_MID ?? 0.68);

/** The midpoints the register estimates (base price, status, lot order in build-seasons.ts preAuction) were made with. */
export const REGISTER_MID = { bat: 0.56, bowl: 0.7 };

const WEIGHTS = [1, 0.75, 0.55, 0.4, 0.3, 0.22, 0.16];
const weight = (yearsBack: number) => WEIGHTS[Math.min(yearsBack, WEIGHTS.length - 1)]!;

function weighted(p: CsPerson, before: number) {
  const bat = { r: 0, b: 0, o: 0, f: 0 }, bowl = { b: 0, r: 0, w: 0, mid: 0 };
  const tot = { m: 0, r: 0, bf: 0, o: 0, w: 0, bb: 0, rc: 0, last: 0, keep: 0 };
  for (const [y, s] of p.seasons) {
    if (y >= before) continue;
    const k = weight(before - 1 - y);
    bat.r += k * s.bat.r; bat.b += k * s.bat.b; bat.o += k * s.bat.o; bat.f += k * (s.bat.f4 + s.bat.s6);
    bowl.b += k * s.bowl.b; bowl.r += k * s.bowl.r; bowl.w += k * s.bowl.w; bowl.mid += k * s.bowl.mid;
    tot.m += s.m; tot.r += s.bat.r; tot.bf += s.bat.b; tot.o += s.bat.o; tot.w += s.bowl.w; tot.bb += s.bowl.b; tot.rc += s.bowl.r;
    tot.keep += s.keep;
    tot.last = Math.max(tot.last, y);
  }
  return { bat, bowl, tot };
}

function leagueBefore(cs: Cricsheet, before: number) {
  const bat: BatLine = { r: 0, b: 0, o: 0, inn: 0, f4: 0, s6: 0 }, bowl: BowlLine = { b: 0, r: 0, w: 0, mid: 0, pp: 0, death: 0 };
  let wsum = 0;
  for (const [y, l] of cs.league) {
    if (y >= before) continue;
    const k = weight(before - 1 - y);
    wsum += k;
    bat.r += k * l.bat.r; bat.b += k * l.bat.b; bat.o += k * l.bat.o;
    bowl.b += k * l.bowl.b; bowl.r += k * l.bowl.r; bowl.w += k * l.bowl.w;
  }
  return { rpb: bat.r / bat.b, opb: bat.o / bat.b, epb: bowl.r / bowl.b, wpb: bowl.w / bowl.b, wsum };
}

// Same shape as profileFor() in src/sim/model.ts, kept here so the blend has a prior.
export function priorSkills(role: Role, rating: number) {
  const q = Math.max(0, Math.min(1, (rating - 45) / 50));
  switch (role) {
    case 'BAT': return { bat: 0.4 + 0.55 * q, bowl: 0.1 };
    case 'WK': return { bat: 0.36 + 0.55 * q, bowl: 0 };
    case 'AR': return { bat: 0.28 + 0.45 * q, bowl: 0.3 + 0.42 * q };
    case 'PACE': case 'SPIN': return { bat: 0.05 + 0.14 * q, bowl: 0.42 + 0.55 * q };
  }
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** Skills for a player before the auction for season `season`. */
export function skillsFor(cs: Cricsheet, p: CsPerson | null, season: number, role: Role, rating: number, styleType?: 'pace' | 'spin', mid = { bat: BAT_MID, bowl: BOWL_MID }): StatLine | null {
  if (!p) return null;
  const { bat, bowl, tot } = weighted(p, season);
  if (!tot.m) return null;
  const lg = leagueBefore(cs, season);
  const prior = priorSkills(role, rating);

  // batting: scoring rate matters most in T20, then how long he lasts
  let batSkill = prior.bat;
  if (bat.b > 0) {
    const rpb = (bat.r + 30 * lg.rpb) / (bat.b + 30); // light pull towards average for tiny samples
    const opb = (bat.o + 30 * lg.opb) / (bat.b + 30);
    const index = 2.4 * Math.log(rpb / lg.rpb) + 0.55 * Math.log(lg.opb / Math.max(opb, 0.005));
    // what the record says about a specialist batter with this index
    const fromRecord = clamp(mid.bat + 0.42 * index, 0.04, 1.05);
    const w = bat.b / (bat.b + 140);
    batSkill = (1 - w) * prior.bat + w * fromRecord;
  }

  let bowlSkill = prior.bowl;
  if (bowl.b > 0) {
    const epb = (bowl.r + 36 * lg.epb) / (bowl.b + 36);
    const wpb = (bowl.w + 36 * lg.wpb) / (bowl.b + 36);
    const index = 2.6 * Math.log(lg.epb / epb) + 0.5 * Math.log(wpb / lg.wpb);
    const fromRecord = clamp(mid.bowl + 0.45 * index, 0.05, 1.05);
    const w = bowl.b / (bowl.b + 170);
    // a batter who barely bowls stays a part-timer whatever his tiny sample says
    bowlSkill = (1 - w) * prior.bowl + w * fromRecord;
  }

  // pace or spin: an explicit style wins; otherwise spinners bowl mostly in the middle overs
  let bowlType: 'pace' | 'spin' = styleType ?? (role === 'SPIN' ? 'spin' : 'pace');
  if (!styleType && bowl.b >= 60 && role !== 'SPIN' && role !== 'PACE') bowlType = bowl.mid / bowl.b > 0.62 ? 'spin' : 'pace';

  return {
    m: tot.m, r: tot.r, bf: tot.bf, o: tot.o, w: tot.w, bb: tot.bb, rc: tot.rc, last: tot.last,
    ...sheet(p, season),
    bat: round(clamp(batSkill, 0.03, 1.05)), bowl: round(clamp(bowlSkill, 0, 1.05)), bowlType,
    ...(tot.keep >= 3 ? { keeper: true } : {}),
  };
}

// ---------- skills from all T20 cricket ----------

/** Skill points per unit of impact (league-adjusted extra "average balls" per ball). Tuned with `npm run season`. */
export const BAT_K = Number(process.env.BAT_K ?? 1.3);
export const BOWL_K = Number(process.env.BOWL_K ?? 1.1);
/** Balls at which the record and the prior count equally. */
const BAT_HALF = 140, BOWL_HALF = 170, PHASE_HALF = 400;
/**
 * For ratings, a record counts in full only with a real sample: the rating shrinks it towards a prior with
 * these many effective balls on the other side (at the defaults a 600-ball batting record counts half), so one
 * hot season can't make an elite rating. Tuned with scripts/fit-ratings.ts against the consensus check list.
 */
export const RATE_BAT_BALLS = Number(process.env.RATE_BAT_BALLS ?? 600), RATE_BOWL_BALLS = Number(process.env.RATE_BOWL_BALLS ?? 480);

/**
 * Skills from a player's whole T20 record before the auction (scripts/data/t20.ts): league- and
 * environment-adjusted impact per ball, recent seasons weighted more, shrunk towards the role-and-status
 * prior by sample size. Phase adjustments say how much better or worse he is in each phase than overall.
 */
export function t20Skills(rec: T20Record, role: Role, rating: number, styleType?: 'pace' | 'spin'): Pick<StatLine, 'bat' | 'bowl' | 'bowlType' | 'keeper' | 'n' | 'ph' | 'vb' | 'vw' | 'bpm' | 'wpm' | 'sb' | 'sw'> {
  const prior = priorSkills(role, rating);
  const tot = (a: number[]) => a[0]! + a[1]! + a[2]!;
  const mean = (v: number[], b: number[]) => (tot(b) > 0 ? (v[0]! * b[0]! + v[1]! * b[1]! + v[2]! * b[2]!) / tot(b) : 0);
  const batIdx = mean(rec.bat, rec.batBalls), bowlIdx = mean(rec.bowl, rec.bowlBalls);
  const bEff = tot(rec.batEff), wEff = tot(rec.bowlEff);
  const wb = bEff / (bEff + BAT_HALF), ww = wEff / (wEff + BOWL_HALF);
  const bat = (1 - wb) * prior.bat + wb * clamp(BAT_MID + BAT_K * batIdx, 0.04, 1.05);
  const bowl = (1 - ww) * prior.bowl + ww * clamp(BOWL_MID + BOWL_K * bowlIdx, 0.05, 1.05);
  const off = (v: number[], eff: number[], overall: number, k: number, w: number) =>
    v.map((x, p) => clamp(w * k * (x - overall) * (eff[p]! / (eff[p]! + PHASE_HALF)), -0.08, 0.08));
  const ph = [...off(rec.bat, rec.batEff, batIdx, BAT_K, wb), ...off(rec.bowl, rec.bowlEff, bowlIdx, BOWL_K, ww)].map(x => Math.round(x * 100) / 100);
  let bowlType: 'pace' | 'spin' = styleType ?? (role === 'SPIN' ? 'spin' : 'pace');
  if (!styleType && rec.bowled >= 60 && role !== 'SPIN' && role !== 'PACE') bowlType = rec.midShare > 0.62 ? 'spin' : 'pace';
  // value per match for ratings: shrunk impact per ball × balls per match (recency-weighted, like the impact)
  const perMatch = (balls: number[]) => (rec.wm > 0 ? tot(balls) / rec.wm : 0);
  // the record as it stands, and how far to trust it (the rating shrinks towards a prior by these weights)
  const vb = rec.rate.bat * rec.rate.bpm, vw = rec.rate.bowl * rec.rate.wpm;
  const sb = bEff / (bEff + RATE_BAT_BALLS), sw = wEff / (wEff + RATE_BOWL_BALLS);
  return {
    bat: round(clamp(bat, 0.03, 1.05)), bowl: round(clamp(bowl, 0, 1.05)), bowlType,
    ...(rec.stumpings >= 3 ? { keeper: true } : {}),
    n: rec.n, vb: round(vb), vw: round(vw), bpm: round(rec.rate.bpm), wpm: round(rec.rate.wpm), sb: round(sb), sw: round(sw),
    ...(ph.some(x => Math.abs(x) >= 0.01) ? { ph } : {}),
  };
}

/** Pace or spin from the phase pattern alone, for players whose style we don't know. */
export function phaseBowlType(p: CsPerson | null, before: number): 'pace' | 'spin' | undefined {
  if (!p) return undefined;
  let b = 0, mid = 0;
  for (const [y, s] of p.seasons) if (y < before) { b += s.bowl.b; mid += s.bowl.mid; }
  return b >= 60 ? (mid / b > 0.62 ? 'spin' : 'pace') : undefined;
}

export { ratingFromSkills } from '../../src/engine/rating';

const round = (x: number) => Math.round(x * 1000) / 1000;
