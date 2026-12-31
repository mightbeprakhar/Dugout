// What to call the players a franchise already had going into an auction. In its first season it had nobody to retain:
// in 2008 the icons and local players were signed before the auction, and new franchises since got their first few the
// same way (Gujarat Lions and Pune in the 2015 draft, Gujarat Titans and Lucknow with three picks each in 2022).

import { seasonYear } from '../data/draft';
import type { TeamId } from '../engine/types';

const NEW: Record<number, TeamId[]> = { 2011: ['PWI', 'KTK'], 2016: ['RPS', 'GL'], 2022: ['GT', 'LSG'] };
export const firstSeason = (season: number, team: TeamId): boolean => { const y = seasonYear(season); return y === 2008 || !!(y && NEW[y]?.includes(team)); };

/** "14 retained", "14 signed before the auction". */
export const keptPhrase = (season: number, team: TeamId): string => (firstSeason(season, team) ? 'signed before the auction' : 'retained');
/** One word for a price column. */
export const keptWord = (season: number, team: TeamId): string => (firstSeason(season, team) ? 'Signed' : 'Kept');
