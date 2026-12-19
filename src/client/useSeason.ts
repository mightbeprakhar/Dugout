'use client';
// Loads a season's data on demand (its own chunk) and re-renders when it arrives.

import { useEffect, useState } from 'react';
import { getSeason, isSeasonLoaded, loadSeason } from '../data/load';
import type { SeasonData } from '../engine/types';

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
