'use client';
// Loads a season's data on demand (its own chunk) and re-renders when it arrives.

import { useEffect, useState } from 'react';
import { getSeason, isSeasonLoaded, loadSeason } from '../data/load';
import type { SeasonData } from '../engine/types';
import type { DraftRules } from '../data/draft';
import type { LeagueRules } from '../data/league';
import { withRoomRules } from '../data/leagueAuction';

/** The season a room runs: its season, with the draft's rules applied for the all-time draft, or its league's. */
export function useRoomSeason(s: { season: number; draft?: DraftRules; league?: LeagueRules } | null | undefined): SeasonData | null {
  const base = useSeason(s?.season);
  return base && s ? withRoomRules(base, s) : base;
}

export function useSeason(year: number | undefined | null): SeasonData | null {
  const [, bump] = useState(0);
  useEffect(() => {
    if (!year || isSeasonLoaded(year)) return;
    let live = true;
    loadSeason(year).then(() => { if (live) bump(x => x + 1); }).catch(() => {});
    return () => { live = false; };
  }, [year]);
  return year && isSeasonLoaded(year) ? getSeason(year) : null;
}
