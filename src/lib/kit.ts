// What the illustrated card wears: the franchise he's coming from, in that era's cut of shirt.

import { seasonYear } from '../data/draft';
import { isLeague } from '../data/league';
import { franchiseOf } from '../engine/personality';
import type { PlayerId, SeasonData, TeamId } from '../engine/types';
import type { PlayerStats } from '../sim/model';

export type Era = 'polo' | 'raglan' | 'panel' | 'fade';
/** The cut of an IPL shirt by season: collars to 2012, contrast sleeves to 2017, printed panels to 2022, fades since. */
export const eraOf = (season: number): Era => (season <= 2012 ? 'polo' : season <= 2017 ? 'raglan' : season <= 2022 ? 'panel' : 'fade');

export interface Dress { team: TeamId | null; season: number }

/** His franchise going into this auction (who retained him, whose squad he was in, else the last he played for), and the season. */
export function dressOf(data: SeasonData, stats: Record<string, PlayerStats>, id: PlayerId): Dress {
  const p = data.pool.find(x => x.id === id);
  const season = !data.draft || isLeague(data.season) ? seasonYear(data.season) : p?.ver ? (p.ver.asOf ? p.ver.to : Math.round((p.ver.from + p.ver.to) / 2)) : 2026;
  const here = (t: TeamId | undefined) => (t ? data.teams.find(x => x.id === t) ?? data.teams.find(x => franchiseOf(x.id) === franchiseOf(t)) : undefined)?.id;
  const kept = p ? undefined : data.teams.find(t => t.retained.some(r => r.id === id))?.id;
  const squad = Object.entries(data.retention?.teams ?? {}).find(([, t]) => t.players.some(x => x.id === id))?.[0];
  return { team: kept ?? here(p?.prevTeam) ?? here(squad) ?? here([...(stats[id]?.teams ?? [])].reverse().find(t => here(t))) ?? null, season };
}
