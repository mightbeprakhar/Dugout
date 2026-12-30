// Inputs to the season simulator: player profiles, venues and the season format.
//
// Player skills come from each player's T20 record before the auction, every competition, adjusted for
// league strength and run environment (data/seasons/<year>/stats.json, built from Cricsheet by
// scripts/data/build-seasons.ts and t20.ts). Players with no T20 record fall back to a profile from role
// and rating. Everything downstream only reads SimPlayer.

import type { Role, SquadEntry, TeamId } from '../engine/types';

export type BowlType = 'pace' | 'spin';

export interface SimPlayer {
  id: string;
  name: string;
  team: TeamId;
  role: Role;
  overseas: boolean;
  keeper: boolean;
  /** 0-1: how well he scores and survives. */
  bat: number;
  /** 0-1: how well he bowls. Part-timers sit near 0.1. */
  bowl: number;
  bowlType: BowlType;
  /** Phase adjustments from his T20 record: batting [powerplay, middle, death], then bowling (see PlayerStats.ph). */
  ph?: number[];
  /** Index into the season's stat arrays, set by the simulator. */
  idx: number;
  /** A replacement-level stand-in the simulator adds to a squad too short to field a side. */
  stand?: true;
}

export interface Venue {
  id: string;
  name: string;
  city: string;
  home: TeamId;
  runs: number; // boundary multiplier, 1 = average ground
  pace: number; // pace bowlers' effectiveness multiplier
  spin: number; // spinners' effectiveness multiplier
  rain: number; // chance per match that weather interferes
  /** Era scoring: added to batter-minus-bowler on every ball, so each season scores like it really did. */
  shift?: number;
}

/** Playoffs: Qualifier 1, Eliminator, Qualifier 2 and Final (2011 on), or two semi-finals and a final (2008-2010). */
export type Playoffs = { q1: string; eliminator: string; q2: string; final: string } | { semi1: string; semi2: string; final: string };

export type SeasonFormat =
  | { kind: 'groups'; groups: [TeamId[], TeamId[]]; description: string }
  | { kind: 'roundRobin'; description: string };

/**
 * A player's record before the auction. The counting fields (m, r, bf, …, the stat sheet) are his IPL
 * record, all 0 for a player who has not played the IPL yet. The skills (bat, bowl, ph) come from all his
 * T20 cricket before the auction, league- and era-adjusted (scripts/data/t20.ts, skills.ts).
 */
export interface PlayerStats {
  m: number; r: number; bf: number; o: number; w: number; bb: number; rc: number;
  last: number;
  bat: number; bowl: number;
  bowlType: BowlType;
  /** T20 matches (every competition) the skills are based on. */
  n?: number;
  /** What ratings read (scripts/data/rate.ts; engine/rating.ts RatingInput): batting and bowling value per match in his recent record. */
  vb?: number; vw?: number;
  /** Balls faced and bowled per T20 match in the same record, and how far a rating trusts each side (0–1). */
  bpm?: number; wpm?: number; sb?: number; sw?: number;
  /** His longer record [vb, vw, bpm, wpm, balls faced, balls bowled], his standing (rating.ts BASELINE), and whether the recent record is a peak window. */
  long?: number[]; g?: number; pick?: true;
  /** Age in completed years on the auction date (data/players/born.json). */
  age?: number;
  /** Phase adjustments added to bat/bowl: batting [powerplay, middle, death], then bowling. */
  ph?: number[];
  /** All-time draft legends: the [bat, bowl] the sim plays him at instead (rating.ts legendSkills). */
  sim?: [number, number];
  keeper?: boolean;
  /** Teams of this season he played for in earlier IPL seasons, most recent last. */
  teams?: string[];
  // Stat sheet, career before the auction (fields that would be 0 are left out; see scripts/data/skills.ts).
  /** Batting innings, high score, fifties, hundreds, fours, sixes, dot balls faced. */
  i?: number; hs?: number; h50?: number; h100?: number; f4?: number; s6?: number; df?: number;
  /** Batting [runs, balls] × [powerplay, middle, death], flattened. */
  bp?: number[];
  /** Usual batting position. */
  pos?: number;
  /** Dot balls bowled; best figures (wickets/runs). */
  db?: number; bw?: number; br?: number;
  /** Bowling [runs, balls] × [powerplay, middle, death], flattened. */
  wp?: number[];
  ct?: number; st?: number;
  /** Career mode (src/career): his seasons there, what his rating is based on, and whether he's one of our generated players. */
  career?: { note: string; gen?: true; seasons: CareerLine[]; t20?: number };
  /** The last IPL season before the auction. */
  ls?: { y: number; m: number; r?: number; bf?: number; o?: number; w?: number; bb?: number; rc?: number };
}

/** One simulated season of a career: [year, team id, price (null = kept), matches, runs, balls, outs, wickets, conceded, bowled, rating]. */
export type CareerLine = [number, string, number | null, number, number, number, number, number, number, number, number];

/** data/seasons/<year>/sim.json */
export interface SimFile {
  season: number;
  impactPlayer: boolean;
  format: SeasonFormat;
  /** Team -> home ground id. */
  home?: Record<TeamId, string>;
  /** Seasons played at neutral grounds (2022): league games rotate over these, with no home advantage. */
  neutral?: string[];
  playoffs: Playoffs;
  /** Real average first-innings score that season (Cricsheet) and the shift that makes the simulator match it. */
  scoring?: { firstInnings: number; shift: number; note?: string };
  notes: string[];
}

export interface SeasonModel {
  season: number;
  impactPlayer: boolean;
  format: SeasonFormat;
  /** Every ground the season uses. A home ground carries its team in `home`; neutral grounds have home ''. */
  venues: Venue[];
  neutral?: string[];
  playoffs: SimFile['playoffs'];
  notes: string[];
  stats: Record<string, PlayerStats>;
}

/** What the simulator needs: every franchise's final squad. Plain JSON, safe to post to a worker. */
export interface SimInput {
  season: number;
  teams: { id: TeamId; squad: SquadEntry[] }[];
  /** Overseas players allowed in an XI (default 4; the all-time draft's host can change it). */
  overseasXI?: number;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Profile from the player's T20 record when we have one, else from role and rating. */
export function profileFor(p: SquadEntry, team: TeamId, st?: PlayerStats): SimPlayer {
  if (st) {
    const [bat, bowl] = st.sim ?? [st.bat, st.bowl];
    return {
      id: p.playerId, name: p.name, team, role: p.role, overseas: p.overseas, keeper: p.role === 'WK' || !!st.keeper,
      bat, bowl: p.role === 'WK' ? Math.min(bowl, 0.08) : bowl, bowlType: st.bowlType, idx: -1,
      ...(st.ph ? { ph: st.ph } : {}),
    };
  }
  const q = clamp01((p.rating - 45) / 50);
  const h = hash(p.playerId);
  let bat: number, bowl: number, bowlType: BowlType;
  switch (p.role) {
    case 'BAT': bat = 0.4 + 0.55 * q; bowl = 0.06 + 0.06 * ((h >>> 4) % 3); bowlType = (h >>> 2) % 2 ? 'spin' : 'pace'; break;
    case 'WK': bat = 0.36 + 0.55 * q; bowl = 0; bowlType = 'pace'; break;
    case 'AR': bat = 0.28 + 0.45 * q; bowl = 0.3 + 0.42 * q; bowlType = (h >>> 2) % 5 < 2 ? 'spin' : 'pace'; break;
    case 'PACE': bat = 0.05 + 0.14 * q; bowl = 0.42 + 0.55 * q; bowlType = 'pace'; break;
    case 'SPIN': bat = 0.07 + 0.14 * q; bowl = 0.42 + 0.55 * q; bowlType = 'spin'; break;
  }
  return { id: p.playerId, name: p.name, team, role: p.role, overseas: p.overseas, keeper: p.role === 'WK', bat, bowl, bowlType, idx: -1 };
}
