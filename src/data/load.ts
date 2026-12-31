// Season data: one folder per auction in data/seasons/<year>/ (season, teams, pool, results, sim, stats,
// squads; t20.json is loaded separately by loadT20).
//
// The catalog (what seasons exist, their date, size and type) is tiny and always bundled. The seasons
// themselves are loaded on demand so the first screen stays light on mobile data:
//   await loadSeason(2018)   // fetches the chunk once, then getSeason(2018) works synchronously
// The room server, scripts and tests import src/data/all.ts, which registers every season up front.

import type { PoolPlayer, RealResult, RetentionRules, Rules, SeasonData, TeamSeason, TeamSquad } from '../engine/types';
import type { RatingInput } from '../engine/rating';
import type { PlayerStats, SeasonModel, SimFile, Venue } from '../sim/model';
import catalog from '../../data/seasons/index.json';
import draftCatalog from '../../data/draft/index.json';
import { estimateRating } from '../engine/auction';
import { isCareer, isDraft } from './draft';
import { CLUBS, LEAGUE_DEFAULTS, isLeague, leagueData, leagueSeason, leagueYear } from './league';
import type { T20File } from './comps';
import venuesFile from '../../data/venues.json';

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

export interface SeasonFiles {
  season: { season: number; type: string; auctionDate: string; venue: string; rules: Rules; retention?: RetentionRules; sources: Record<string, unknown> };
  teams: TeamSeason[];
  pool: PoolPlayer[];
  results: RealResult[];
  sim: SimFile;
  stats: Record<string, PlayerStats>;
  /** Last season's squads for the retention round (empty for 2008). */
  squads?: { season: number; teams: Record<string, TeamSquad> };
}

interface Bundle { data: SeasonData; meta: SeasonMeta; model: SeasonModel; sources: Record<string, unknown> }

const metas = (catalog as SeasonMeta[]).slice().sort((a, b) => b.season - a.season);
export const availableSeasons = metas.map(m => m.season);
export const latestSeason = availableSeasons[0]!;

/** The all-time draft's pools (src/data/draft.ts): not in the season list, but loaded like a season. */
const draftMetas = draftCatalog as SeasonMeta[];

/** What a pool player's rating reads from his stats line (src/engine/rating.ts RatingInput). */
const skillOf = (st: PlayerStats): RatingInput => {
  const out: RatingInput = { bat: st.bat, bowl: st.bowl, m: st.m, bf: st.bf, bb: st.bb };
  for (const k of ['vb', 'vw', 'bpm', 'wpm', 'sb', 'sw', 'g', 'age'] as const) if (st[k] !== undefined) out[k] = st[k];
  if (st.long) out.long = st.long;
  if (st.pick) out.pick = true;
  return out;
};

/** A fantasy league's auction, described from the season its players come from. */
const leagueMeta = (year: number): SeasonMeta => {
  const m = getSeasonMeta(leagueYear(year));
  return { ...m, season: year, type: 'mega', teams: CLUBS, pool: m.retained + m.sold, purseLakh: LEAGUE_DEFAULTS.purseLakh * CLUBS.length, retained: 0, rtm: false, soldOnly: false, blurb: 'A fantasy league’s own auction' };
};
export function getSeasonMeta(year: number): SeasonMeta {
  if (isLeague(year)) return leagueMeta(year);
  const m = metas.find(x => x.season === year) ?? draftMetas.find(x => x.season === year) ?? cache.get(year)?.meta;
  if (!m) throw new Error(`No data for season ${year}`);
  return m;
}
export const seasonMetas = (): SeasonMeta[] => metas;

const cache = new Map<number, Bundle>();
const pending = new Map<number, Promise<Bundle>>();

// One entry per season folder. Each import becomes its own chunk.
const loaders: Record<number, () => Promise<SeasonFiles>> = {
  2027: () => import('../../data/seasons/2027/bundle').then(m => m.default),
  2026: () => import('../../data/seasons/2026/bundle').then(m => m.default),
  2025: () => import('../../data/seasons/2025/bundle').then(m => m.default),
  2024: () => import('../../data/seasons/2024/bundle').then(m => m.default),
  2023: () => import('../../data/seasons/2023/bundle').then(m => m.default),
  2022: () => import('../../data/seasons/2022/bundle').then(m => m.default),
  2021: () => import('../../data/seasons/2021/bundle').then(m => m.default),
  2020: () => import('../../data/seasons/2020/bundle').then(m => m.default),
  2019: () => import('../../data/seasons/2019/bundle').then(m => m.default),
  2018: () => import('../../data/seasons/2018/bundle').then(m => m.default),
  2017: () => import('../../data/seasons/2017/bundle').then(m => m.default),
  2016: () => import('../../data/seasons/2016/bundle').then(m => m.default),
  2015: () => import('../../data/seasons/2015/bundle').then(m => m.default),
  2014: () => import('../../data/seasons/2014/bundle').then(m => m.default),
  2013: () => import('../../data/seasons/2013/bundle').then(m => m.default),
  2012: () => import('../../data/seasons/2012/bundle').then(m => m.default),
  2011: () => import('../../data/seasons/2011/bundle').then(m => m.default),
  2010: () => import('../../data/seasons/2010/bundle').then(m => m.default),
  2009: () => import('../../data/seasons/2009/bundle').then(m => m.default),
  2008: () => import('../../data/seasons/2008/bundle').then(m => m.default),
  // the all-time draft: at their peak, then as of each year
  9000: () => import('../../data/draft/peak/bundle').then(m => m.default),
  9026: () => import('../../data/draft/2026/bundle').then(m => m.default),
  9025: () => import('../../data/draft/2025/bundle').then(m => m.default),
  9024: () => import('../../data/draft/2024/bundle').then(m => m.default),
  9023: () => import('../../data/draft/2023/bundle').then(m => m.default),
  9022: () => import('../../data/draft/2022/bundle').then(m => m.default),
  9021: () => import('../../data/draft/2021/bundle').then(m => m.default),
  9020: () => import('../../data/draft/2020/bundle').then(m => m.default),
  9019: () => import('../../data/draft/2019/bundle').then(m => m.default),
  9018: () => import('../../data/draft/2018/bundle').then(m => m.default),
  9017: () => import('../../data/draft/2017/bundle').then(m => m.default),
  9016: () => import('../../data/draft/2016/bundle').then(m => m.default),
  9015: () => import('../../data/draft/2015/bundle').then(m => m.default),
  9014: () => import('../../data/draft/2014/bundle').then(m => m.default),
  9013: () => import('../../data/draft/2013/bundle').then(m => m.default),
  9012: () => import('../../data/draft/2012/bundle').then(m => m.default),
  9011: () => import('../../data/draft/2011/bundle').then(m => m.default),
  9010: () => import('../../data/draft/2010/bundle').then(m => m.default),
  9009: () => import('../../data/draft/2009/bundle').then(m => m.default),
  9008: () => import('../../data/draft/2008/bundle').then(m => m.default),
};

// Each player's record per T20 competition, for the player card's "All T20s" tab. Not in the season
// bundle: it loads on its own, the first time a card's tab asks for it.
const t20Loaders: Record<number, () => Promise<T20File>> = {
  2027: () => import('../../data/seasons/2027/t20.json').then(m => m.default as unknown as T20File),
  2026: () => import('../../data/seasons/2026/t20.json').then(m => m.default as unknown as T20File),
  2025: () => import('../../data/seasons/2025/t20.json').then(m => m.default as unknown as T20File),
  2024: () => import('../../data/seasons/2024/t20.json').then(m => m.default as unknown as T20File),
  2023: () => import('../../data/seasons/2023/t20.json').then(m => m.default as unknown as T20File),
  2022: () => import('../../data/seasons/2022/t20.json').then(m => m.default as unknown as T20File),
  2021: () => import('../../data/seasons/2021/t20.json').then(m => m.default as unknown as T20File),
  2020: () => import('../../data/seasons/2020/t20.json').then(m => m.default as unknown as T20File),
  2019: () => import('../../data/seasons/2019/t20.json').then(m => m.default as unknown as T20File),
  2018: () => import('../../data/seasons/2018/t20.json').then(m => m.default as unknown as T20File),
  2017: () => import('../../data/seasons/2017/t20.json').then(m => m.default as unknown as T20File),
  2016: () => import('../../data/seasons/2016/t20.json').then(m => m.default as unknown as T20File),
  2015: () => import('../../data/seasons/2015/t20.json').then(m => m.default as unknown as T20File),
  2014: () => import('../../data/seasons/2014/t20.json').then(m => m.default as unknown as T20File),
  2013: () => import('../../data/seasons/2013/t20.json').then(m => m.default as unknown as T20File),
  2012: () => import('../../data/seasons/2012/t20.json').then(m => m.default as unknown as T20File),
  2011: () => import('../../data/seasons/2011/t20.json').then(m => m.default as unknown as T20File),
  2010: () => import('../../data/seasons/2010/t20.json').then(m => m.default as unknown as T20File),
  2009: () => import('../../data/seasons/2009/t20.json').then(m => m.default as unknown as T20File),
  2008: () => import('../../data/seasons/2008/t20.json').then(m => m.default as unknown as T20File),
  9000: () => import('../../data/draft/peak/t20.json').then(m => m.default as unknown as T20File),
  9026: () => import('../../data/draft/2026/t20.json').then(m => m.default as unknown as T20File),
  9025: () => import('../../data/draft/2025/t20.json').then(m => m.default as unknown as T20File),
  9024: () => import('../../data/draft/2024/t20.json').then(m => m.default as unknown as T20File),
  9023: () => import('../../data/draft/2023/t20.json').then(m => m.default as unknown as T20File),
  9022: () => import('../../data/draft/2022/t20.json').then(m => m.default as unknown as T20File),
  9021: () => import('../../data/draft/2021/t20.json').then(m => m.default as unknown as T20File),
  9020: () => import('../../data/draft/2020/t20.json').then(m => m.default as unknown as T20File),
  9019: () => import('../../data/draft/2019/t20.json').then(m => m.default as unknown as T20File),
  9018: () => import('../../data/draft/2018/t20.json').then(m => m.default as unknown as T20File),
  9017: () => import('../../data/draft/2017/t20.json').then(m => m.default as unknown as T20File),
  9016: () => import('../../data/draft/2016/t20.json').then(m => m.default as unknown as T20File),
  9015: () => import('../../data/draft/2015/t20.json').then(m => m.default as unknown as T20File),
  9014: () => import('../../data/draft/2014/t20.json').then(m => m.default as unknown as T20File),
  9013: () => import('../../data/draft/2013/t20.json').then(m => m.default as unknown as T20File),
  9012: () => import('../../data/draft/2012/t20.json').then(m => m.default as unknown as T20File),
  9011: () => import('../../data/draft/2011/t20.json').then(m => m.default as unknown as T20File),
  9010: () => import('../../data/draft/2010/t20.json').then(m => m.default as unknown as T20File),
  9009: () => import('../../data/draft/2009/t20.json').then(m => m.default as unknown as T20File),
  9008: () => import('../../data/draft/2008/t20.json').then(m => m.default as unknown as T20File),
};
const t20Cache = new Map<number, Promise<T20File>>();

/** A season's per-competition T20 records (players with none are absent). */
export function loadT20(year: number): Promise<T20File> {
  let p = t20Cache.get(year);
  if (!p) {
    const loader = t20Loaders[fileOf(year)];
    p = loader ? loader() : Promise.resolve({});
    t20Cache.set(year, p);
    p.catch(() => t20Cache.delete(year));
  }
  return p;
}

/** Turn a season's files into what the engine and simulator use, and remember it. */
export function registerSeason(f: SeasonFiles): void {
  const year = f.season.season;
  const meta = getSeasonMeta(year);
  const data: SeasonData = {
    season: year,
    type: f.season.type as 'mini' | 'mega',
    rules: f.season.rules,
    teams: f.teams,
    // Pre-auction record only (stats.json holds matches before the auction): never results.json.
    pool: f.pool.map(p => {
      const st = f.stats[p.id];
      if (!st) return p;
      return { ...p, ...(st.teams ? { played: st.teams } : {}), skill: skillOf(st) };
    }),
    results: f.results,
    ...(isDraft(year) ? { draft: true as const } : {}),
  };
  if (f.season.retention && f.squads && Object.keys(f.squads.teams).length) {
    const teams: Record<string, TeamSquad> = {};
    for (const [id, t] of Object.entries(f.squads.teams)) {
      teams[id] = {
        ...t,
        players: t.players.map(p => {
          const st = f.stats[p.id];
          return st ? { ...p, ...(st.teams ? { played: st.teams } : {}), skill: skillOf(st) } : p;
        }),
      };
    }
    data.retention = { rules: f.season.retention, teams };
  }
  const grounds = venuesFile.venues as Omit<Venue, 'home'>[];
  const ground = (id: string, home: string): Venue => {
    const g = grounds.find(v => v.id === id);
    if (!g) throw new Error(`Unknown ground ${id} in ${year}`);
    return { ...g, home, shift: f.sim.scoring?.shift ?? 0 };
  };
  const venues: Venue[] = [];
  for (const [team, id] of Object.entries(f.sim.home ?? {})) venues.push(ground(id, team));
  for (const id of [...(f.sim.neutral ?? []), ...Object.values(f.sim.playoffs)]) if (!venues.some(v => v.id === id)) venues.push(ground(id, ''));
  const model: SeasonModel = {
    season: year, impactPlayer: f.sim.impactPlayer, format: f.sim.format, venues, neutral: f.sim.neutral,
    playoffs: f.sim.playoffs, notes: [...f.sim.notes, ...venuesFile.notes.slice(0, 1)], stats: f.stats,
  };
  cache.set(year, { data, meta, model, sources: f.season.sources });
  if (LEAGUES.includes(year)) {
    const id = leagueSeason(year);
    cache.set(id, { data: leagueData(data, p => estimateRating(data, p)), meta: leagueMeta(id), model: { ...model, season: id }, sources: f.season.sources });
  }
}
/** The seasons fantasy leagues are played on: the next IPL, and the one the practice season replays. */
const LEAGUES = [2026, 2027];

/** Career mode: put a season built in the browser (src/career/season.ts) where the auction, cards and simulator look for one. */
export function registerCareerSeason(b: { data: SeasonData; meta: SeasonMeta; model: SeasonModel }): void {
  if (!isCareer(b.data.season)) throw new Error('Career seasons have ids of their own');
  cache.set(b.data.season, { ...b, sources: {} });
}

/** Where a season's files are: a league's auction is made from the real season's. */
const fileOf = (year: number) => (isLeague(year) ? leagueYear(year) : year);

export const isSeasonLoaded = (year: number): boolean => cache.has(year);

export function loadSeason(year: number): Promise<SeasonData> {
  const hit = cache.get(year);
  if (hit) return Promise.resolve(hit.data);
  const loader = loaders[fileOf(year)];
  if (!loader || (isLeague(year) && !LEAGUES.includes(leagueYear(year)))) return Promise.reject(new Error(`No data for season ${year}`));
  let p = pending.get(year);
  if (!p) {
    p = loader().then(f => { if (!cache.has(fileOf(year)) || !cache.has(year)) registerSeason(f); return cache.get(year)!; });
    pending.set(year, p);
    p.catch(() => pending.delete(year));
  }
  return p.then(b => b.data);
}

function bundle(year: number): Bundle {
  const b = cache.get(year);
  if (!b) throw new Error(`Season ${year} is not loaded yet: await loadSeason(${year}) first`);
  return b;
}

export const getSeason = (year: number): SeasonData => bundle(year).data;
/** Venues, format, rules and player stats the season simulator needs. */
export const getSeasonModel = (year: number): SeasonModel => bundle(year).model;
export const getSeasonSources = (year: number): Record<string, unknown> => bundle(year).sources;
