// What seasons exist, with their dates, sizes and franchises: all that the home page and the season picker need.
// Keep it light: nothing here may import the engine, the simulator or a season's data (src/data/load.ts does).

import catalog from '../../data/seasons/index.json';
import draftCatalog from '../../data/draft/index.json';
import { CLUBS, LEAGUE_DEFAULTS, isLeague, leagueYear } from './league';

export interface SeasonMeta {
  season: number;
  type: 'mini' | 'mega';
  auctionDate: string;
  venue: string;
  teams: { id: string; name: string; colors: { primary: string; onPrimary: string } }[];
  pool: number;
  sold: number;
  /** Money in the room at the start: every franchise's purse. */
  purseLakh: number;
  retained: number;
  rtm: boolean;
  impactPlayer: boolean;
  /** True when only the sold players are in the pool (no full register in our sources). */
  soldOnly: boolean;
  /** One line about the auction, for the season picker. */
  blurb: string;
}

const metas = (catalog as SeasonMeta[]).slice().sort((a, b) => b.season - a.season);
export const availableSeasons = metas.map(m => m.season);
export const latestSeason = availableSeasons[0]!;
export const seasonMetas = (): SeasonMeta[] => metas;

/** The all-time draft's pools (src/data/draft.ts): not in the season list, but loaded like a season. */
const draftMetas = draftCatalog as SeasonMeta[];
/** Seasons made in the browser: career years. */
const made = new Map<number, SeasonMeta>();
export const nameSeason = (m: SeasonMeta): void => { made.set(m.season, m); };

/** A fantasy league's auction, described from the season its players come from. */
export const leagueMeta = (year: number): SeasonMeta => {
  const m = getSeasonMeta(leagueYear(year));
  return { ...m, season: year, type: 'mega', teams: CLUBS, pool: m.retained + m.sold, purseLakh: LEAGUE_DEFAULTS.purseLakh * CLUBS.length, retained: 0, rtm: false, soldOnly: false, blurb: 'A fantasy league’s own auction' };
};
export function getSeasonMeta(year: number): SeasonMeta {
  if (isLeague(year)) return leagueMeta(year);
  const m = metas.find(x => x.season === year) ?? draftMetas.find(x => x.season === year) ?? made.get(year);
  if (!m) throw new Error(`No data for season ${year}`);
  return m;
}
