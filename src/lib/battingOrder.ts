// Order an XI as a batting order: openers, middle order, finishers, then bowlers.

import type { Role, SquadEntry } from '../engine/types';
import type { PlayerStats } from '../sim/model';

/** Where a player with no IPL innings usually bats, by role. */
const DEFAULT_POS: Record<Role, number> = { BAT: 3.5, WK: 4.5, AR: 6, SPIN: 9, PACE: 9.5 };
/** Innings it takes before his own record outweighs the role default. */
const PRIOR_INNINGS = 4;

/** His expected batting position: his average position before the auction, shrunk toward the role default. */
export function usualPosition(p: SquadEntry, st?: PlayerStats): number {
  const def = DEFAULT_POS[p.role];
  const i = st?.i ?? 0;
  if (!st?.pos || i === 0) return def;
  return (st.pos * i + def * PRIOR_INNINGS) / (i + PRIOR_INNINGS);
}

export function battingOrder<T extends SquadEntry>(xi: T[], stats: Record<string, PlayerStats>): T[] {
  return xi
    .map((p, i) => ({ p, i, pos: usualPosition(p, stats[p.playerId]), bat: stats[p.playerId]?.bat ?? 0 }))
    // lower position first; among tail-enders with the same slot, the better batter goes in first
    .sort((a, b) => a.pos - b.pos || b.bat - a.bat || a.i - b.i)
    .map(x => x.p);
}
