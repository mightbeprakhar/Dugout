// Loads one season's data files into a SeasonData object.
// Each season lives in data/seasons/<year>/ as season.json, teams.json, pool.json, results.json.

import type { PoolPlayer, RealResult, Rules, SeasonData, TeamSeason } from '../engine/types';
import season2027 from '../../data/seasons/2027/season.json';
import teams2027 from '../../data/seasons/2027/teams.json';
import pool2027 from '../../data/seasons/2027/pool.json';
import results2027 from '../../data/seasons/2027/results.json';

export const season2027Data: SeasonData = {
  season: season2027.season,
  type: season2027.type as 'mini' | 'mega',
  rules: season2027.rules as Rules,
  teams: teams2027 as TeamSeason[],
  pool: pool2027 as PoolPlayer[],
  results: results2027 as RealResult[],
};

export interface SeasonMeta {
  season: number;
  type: 'mini' | 'mega';
  auctionDate: string;
  venue: string;
}

const seasons: Record<number, { data: SeasonData; meta: SeasonMeta }> = {
  2027: {
    data: season2027Data,
    meta: { season: 2027, type: 'mini', auctionDate: season2027.auctionDate, venue: season2027.venue },
  },
};

export const availableSeasons = Object.keys(seasons).map(Number).sort((a, b) => b - a);

export function getSeason(year: number): SeasonData {
  const s = seasons[year];
  if (!s) throw new Error(`No data for season ${year}`);
  return s.data;
}

export function getSeasonMeta(year: number): SeasonMeta {
  const s = seasons[year];
  if (!s) throw new Error(`No data for season ${year}`);
  return s.meta;
}
