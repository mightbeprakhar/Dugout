// A fantasy league's own auction: the same room and engine, with only the players in the real IPL squads of a
// season, and four to ten neutral clubs. The season is made from the real one (nothing more to download), under
// an id of its own: 9100 + the year. The league's rules (its clubs, squad size, purse) are applied on top with
// withLeagueRules(), so every client rebuilds exactly what the room runs. This file is only names and numbers, since
// every page needs them; leagueAuction.ts makes the season.

import type { TeamId, TeamSeason } from '../engine/types';

const BASE = 9100;
export const isLeague = (season: number | null | undefined): boolean => !!season && season >= BASE && season < BASE + 100;
export const leagueSeason = (year: number): number => BASE + (year - 2000);
export const leagueYear = (season: number): number => season - BASE + 2000;

export const CLUBS: Pick<TeamSeason, 'id' | 'name' | 'colors'>[] = [
  { id: 'FAL', name: 'Falcons', colors: { primary: '#4aa3ff', onPrimary: '#04203f' } },
  { id: 'BUL', name: 'Bulls', colors: { primary: '#ff5a52', onPrimary: '#2a0003' } },
  { id: 'OWL', name: 'Owls', colors: { primary: '#f9cd05', onPrimary: '#231900' } },
  { id: 'COB', name: 'Cobras', colors: { primary: '#5fd38a', onPrimary: '#00260f' } },
  { id: 'WOL', name: 'Wolves', colors: { primary: '#a9bbd9', onPrimary: '#0f1a2e' } },
  { id: 'SHK', name: 'Sharks', colors: { primary: '#22c3d0', onPrimary: '#002b30' } },
  { id: 'RHI', name: 'Rhinos', colors: { primary: '#ff7a1a', onPrimary: '#2a1200' } },
  { id: 'PUM', name: 'Pumas', colors: { primary: '#ff3d9a', onPrimary: '#2b0016' } },
  { id: 'STO', name: 'Storks', colors: { primary: '#b48cff', onPrimary: '#1c0a3d' } },
  { id: 'BSN', name: 'Bisons', colors: { primary: '#c98a4b', onPrimary: '#231300' } },
];
export const MIN_OWNERS = 4, MAX_OWNERS = 10;

export interface LeagueRules {
  /** The clubs that take part. */
  clubs: TeamId[];
  /** The most players a club may buy, 15 to 20. */
  squad: number;
  purseLakh: number;
}
export const LEAGUE_SQUAD_MIN = 15, LEAGUE_SQUAD_MAX = 20, LEAGUE_OVERSEAS = 8;
/** Tuned with `npm run sim:draft -- league`: clubs fill their squads and spend most of the purse. */
export const LEAGUE_DEFAULTS = { squad: 18, purseLakh: 7500 };
export const LEAGUE_PURSES = [6000, 7500, 9000, 12000];
