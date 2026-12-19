// Inputs to the season simulator: player profiles, venues and the season format.
//
// Player skills are derived from the placeholder ratings until the Cricsheet stats pipeline exists.
// Everything downstream only reads SimPlayer, so real stats can replace profileFor() without
// touching the match engine.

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
  /** Index into the season's stat arrays, set by the simulator. */
  idx: number;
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
}

export interface SeasonModel {
  season: number;
  impactPlayer: boolean;
  format: {
    groups: [TeamId[], TeamId[]];
    description: string;
    playoffs: { q1: string; eliminator: string; q2: string; final: string };
  };
  venues: Venue[];
  notes: string[];
}

/** What the simulator needs: every franchise's final squad. Plain JSON, safe to post to a worker. */
export interface SimInput {
  season: number;
  teams: { id: TeamId; squad: SquadEntry[] }[];
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Placeholder profile from role + rating. Replace with real batting/bowling numbers in phase 4. */
export function profileFor(p: SquadEntry, team: TeamId): SimPlayer {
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
