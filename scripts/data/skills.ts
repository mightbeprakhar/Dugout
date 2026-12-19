// Turns a player's IPL ball-by-ball record before an auction into the simulator's batting and bowling skills.
//
// Every number is relative to the league in the same seasons, so a 2014 player is measured against 2014
// scoring and a 2026 player against 2026 scoring: the match engine stays calibrated to one era and the
// skills say who was better than whom. Recent seasons count more. Small samples lean on the prior
// (the role-and-rating placeholder), so a debutant keeps his placeholder and a veteran is all record.

import type { Role } from '../../src/engine/types';
import type { BatLine, BowlLine, Cricsheet, CsPerson } from './sources';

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
}

// Where an exactly league-average record lands. Tuned with `npm run season` so the engine stays at ~186/6.
export const BAT_MID = Number(process.env.BAT_MID ?? 0.56);
export const BOWL_MID = Number(process.env.BOWL_MID ?? 0.7);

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
export function skillsFor(cs: Cricsheet, p: CsPerson | null, season: number, role: Role, rating: number, styleType?: 'pace' | 'spin'): StatLine | null {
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
    const fromRecord = clamp(BAT_MID + 0.42 * index, 0.04, 1.05);
    const w = bat.b / (bat.b + 140);
    batSkill = (1 - w) * prior.bat + w * fromRecord;
  }

  let bowlSkill = prior.bowl;
  if (bowl.b > 0) {
    const epb = (bowl.r + 36 * lg.epb) / (bowl.b + 36);
    const wpb = (bowl.w + 36 * lg.wpb) / (bowl.b + 36);
    const index = 2.6 * Math.log(lg.epb / epb) + 0.5 * Math.log(wpb / lg.wpb);
    const fromRecord = clamp(BOWL_MID + 0.45 * index, 0.05, 1.05);
    const w = bowl.b / (bowl.b + 170);
    // a batter who barely bowls stays a part-timer whatever his tiny sample says
    bowlSkill = (1 - w) * prior.bowl + w * fromRecord;
  }

  // pace or spin: an explicit style wins; otherwise spinners bowl mostly in the middle overs
  let bowlType: 'pace' | 'spin' = styleType ?? (role === 'SPIN' ? 'spin' : 'pace');
  if (!styleType && bowl.b >= 60 && role !== 'SPIN' && role !== 'PACE') bowlType = bowl.mid / bowl.b > 0.62 ? 'spin' : 'pace';

  return {
    m: tot.m, r: tot.r, bf: tot.bf, o: tot.o, w: tot.w, bb: tot.bb, rc: tot.rc, last: tot.last,
    bat: round(clamp(batSkill, 0.03, 1.05)), bowl: round(clamp(bowlSkill, 0, 1.05)), bowlType,
    ...(tot.keep >= 3 ? { keeper: true } : {}),
  };
}

/** Pace or spin from the phase pattern alone, for players whose style we don't know. */
export function phaseBowlType(p: CsPerson | null, before: number): 'pace' | 'spin' | undefined {
  if (!p) return undefined;
  let b = 0, mid = 0;
  for (const [y, s] of p.seasons) if (y < before) { b += s.bowl.b; mid += s.bowl.mid; }
  return b >= 60 ? (mid / b > 0.62 ? 'spin' : 'pace') : undefined;
}

/** Rating (45-95) implied by the skills, for players with no price-based estimate. */
export function ratingFromSkills(role: Role, s: { bat: number; bowl: number }): number {
  const q = role === 'BAT' ? (s.bat - 0.4) / 0.55 : role === 'WK' ? (s.bat - 0.36) / 0.55 : role === 'AR' ? Math.max((s.bat - 0.28) / 0.45, (s.bowl - 0.3) / 0.42) * 0.6 + Math.min((s.bat - 0.28) / 0.45, (s.bowl - 0.3) / 0.42) * 0.4 : (s.bowl - 0.42) / 0.55;
  return Math.round(clamp(45 + 50 * q, 45, 95));
}

const round = (x: number) => Math.round(x * 1000) / 1000;
