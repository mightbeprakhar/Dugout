// The all-time draft: every IPL player, at his peak or as he was in one season, bid for by today's ten
// franchises. Its pools are built by `npm run data:draft` (scripts/data/build-draft.ts) into
// data/draft/<variant>/, season folders like any other, under their own season ids:
//   9000        everyone at his peak
//   9008…9026   everyone as of 2008…2026
// The host's rules (squad size, overseas limits, purse) are applied on top with withDraftRules(), so
// clients rebuild exactly the season the room runs from RoomSettings.

import type { SeasonData } from '../engine/types';
import { isLeague, leagueYear, withLeagueRules, type LeagueRules } from './league';

export const DRAFT_PEAK = 9000;
/** The seasons an "as of" draft can be set in. */
export const DRAFT_YEARS = Array.from({ length: 19 }, (_, i) => 2008 + i);

export const isDraft = (season: number | null | undefined): boolean => !!season && season >= DRAFT_PEAK && season < DRAFT_PEAK + 100;
/** The season id of a draft variant: null = at their peak. */
export const draftId = (year: number | null): number => (year ? DRAFT_PEAK + (year - 2000) : DRAFT_PEAK);
/** Every draft variant's season id: the peak draft first, then as of 2026 back to 2008. */
export const draftSeasons = (): number[] => [DRAFT_PEAK, ...DRAFT_YEARS.slice().reverse().map(draftId)];
/** The year an "as of" draft is set in, or null for the peak draft. */
export const draftYear = (season: number): number | null => (season === DRAFT_PEAK ? null : 2000 + (season - DRAFT_PEAK));

/** Today's franchise for each name a franchise has played under. Defunct teams (Deccan, Kochi, Pune, Gujarat Lions) have none. */
export const FRANCHISE: Record<string, string> = {
  CSK: 'CSK', MI: 'MI', RCB: 'RCB', KKR: 'KKR', RR: 'RR', SRH: 'SRH', DC: 'DC', DD: 'DC', PBKS: 'PBKS', KXIP: 'PBKS', GT: 'GT', LSG: 'LSG',
};

/** The host's rules for a draft. */
export interface DraftRules {
  /** Players every franchise buys (the squad minimum and maximum). */
  squad: number;
  /** Overseas players allowed in a squad, and in a playing XI. */
  overseas: number;
  overseasXI: number;
  /** Each franchise's purse. */
  purseLakh: number;
}

/**
 * Defaults. The purse is tuned with `npm run sim:draft` (scripts/sim-draft.ts): in AI-only drafts every
 * franchise fills its squad, spends 85–95% of its purse on average, and no one gets more than four of
 * the top thirty players.
 */
export const DRAFT_DEFAULTS: DraftRules = { squad: 18, overseas: 8, overseasXI: 4, purseLakh: 9000 };

/** Smallest squad: an XI, an Impact Player and cover. */
export const SQUAD_MIN = 12;
export const SQUAD_MAX = 25;
export const PURSE_STEPS = [6000, 7500, 9000, 12000, 15000];

/** Players a pool keeps beyond the squads it fills, so franchises still have a choice at the end. */
const SLACK = 1.15;
/** The biggest squad the pool can fill for every franchise with some to spare (an "as of" year has a smaller pool). */
export const maxSquad = (poolSize: number, teams: number): number => Math.max(SQUAD_MIN, Math.min(SQUAD_MAX, Math.floor(poolSize / (teams * SLACK))));

/** The host's rules, made valid for this pool. */
export function draftRules(r: Partial<DraftRules> | undefined, poolSize: number, teams: number): DraftRules {
  const d = { ...DRAFT_DEFAULTS, ...r };
  const squad = Math.max(SQUAD_MIN, Math.min(maxSquad(poolSize, teams), Math.round(d.squad)));
  const overseas = Math.max(0, Math.min(squad, Math.round(d.overseas)));
  return {
    squad, overseas,
    overseasXI: Math.max(0, Math.min(overseas, 11, Math.round(d.overseasXI))),
    purseLakh: Math.max(PURSE_STEPS[0]!, Math.min(PURSE_STEPS[PURSE_STEPS.length - 1]!, Math.round(d.purseLakh / 100) * 100)),
  };
}

const ruled = new WeakMap<SeasonData, Map<string, SeasonData>>();

/** A draft season under the host's rules (memoised, so engine lookups keyed on the season object stay cheap). Other seasons pass through. */
export function withDraftRules(base: SeasonData, r: Partial<DraftRules> | undefined): SeasonData {
  if (!isDraft(base.season)) return base;
  const x = draftRules(r, base.pool.length, base.teams.length);
  const key = `${x.squad}/${x.overseas}/${x.overseasXI}/${x.purseLakh}`;
  let m = ruled.get(base);
  if (!m) ruled.set(base, (m = new Map()));
  let d = m.get(key);
  if (!d) {
    d = {
      ...base,
      rules: { ...base.rules, squadMax: x.squad, squadMin: x.squad, overseasMax: x.overseas, overseasInXIMax: x.overseasXI },
      teams: base.teams.map(t => ({ ...t, purseLakh: x.purseLakh })),
    };
    m.set(key, d);
  }
  return d;
}

/**
 * Career seasons (src/career) are built in the browser and registered under their own ids, 20000 + the year, so
 * they never stand in for the real season of that year. Everything on screen shows seasonYear().
 */
const CAREER = 20000;
export const careerId = (year: number): number => CAREER + year;
export const isCareer = (season: number): boolean => season >= CAREER;
export const seasonYear = (season: number): number => (isCareer(season) ? season - CAREER : isLeague(season) ? leagueYear(season) : season);

/** How a season is named on screen: "IPL 2024", "All-time draft", or "All-time draft · 2013". */
export function seasonTitle(season: number): string {
  if (isLeague(season)) return `League auction · IPL ${leagueYear(season)} players`;
  if (!isDraft(season)) return `IPL ${seasonYear(season)}`;
  const y = draftYear(season);
  return y ? `All-time draft · ${y}` : 'All-time draft';
}

/** Which version of a player the draft offers: "Peak: 2016–2018", "Peak: 2008" or "As of 2013". */
export function versionLabel(ver: { from: number; to: number; asOf?: true; pre?: true; whole?: true }): string {
  if (ver.asOf) return `As of ${ver.to}`;
  const span = ver.from === ver.to ? String(ver.from) : `${ver.from}–${ver.to}`;
  // no three years with a real sample: his whole T20 career, rated on its sample
  return ver.whole ? `Career: ${span}` : `Peak: ${span}`;
}

/** A season under a room's own rules: the all-time draft's or a fantasy league's. */
export const withRoomRules = (base: SeasonData, s: { draft?: Partial<DraftRules>; league?: Partial<LeagueRules> }): SeasonData => withLeagueRules(withDraftRules(base, s.draft), s.league);
