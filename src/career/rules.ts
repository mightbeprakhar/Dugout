// The rules of each career year: which kind of auction, the salary cap, retention rules and who's in the league.
// Everything here was known before that year's auction.

import type { RetentionRules, Rules, SeasonData, TeamId } from '../engine/types';
import type { Career, CareerTeam, Club, Cycle } from './types';
import mega11 from '../../data/seasons/2011/season.json';
import mega14 from '../../data/seasons/2014/season.json';
import mega18 from '../../data/seasons/2018/season.json';
import mega22 from '../../data/seasons/2022/season.json';
import mega25 from '../../data/seasons/2025/season.json';

/** The last year with real data. Later years use its rules, teams and grounds. */
export const LAST_REAL = 2027;
export const realYear = (year: number): number => Math.min(year, LAST_REAL);
/** The purse grows this much a year after the last real season. */
export const PURSE_GROWTH = 0.05;
/** Real mega auctions came in 2022 and 2025; the calendar carries on every third year. */
const LAST_MEGA = 2025, MEGA_EVERY = 3;

/**
 * The salary cap each year: the official one where our sources state it (season.json retention.capLakh). Our sources
 * don't for 2009, 2010, 2012, 2013, 2023 and 2027: those come from the squads.json working caps, the highest one
 * up to 2013 (the others lack some salaries) and the usual one since. 2010's works out below 2009's, so it keeps that.
 */
export const CAPS: Record<number, number> = {
  2008: 2400, 2009: 3150, 2010: 3150, 2011: 4050, 2012: 5250, 2013: 5850, 2014: 6000, 2015: 6300, 2016: 6600, 2017: 6600,
  2018: 8000, 2019: 8200, 2020: 8500, 2021: 8500, 2022: 9000, 2023: 9500, 2024: 10000, 2025: 12000, 2026: 12500, 2027: 13000,
};
export const capOf = (year: number): number => (year <= LAST_REAL ? CAPS[year]! : Math.round((CAPS[LAST_REAL]! * (1 + PURSE_GROWTH) ** (year - LAST_REAL)) / 50) * 50);

/** This year's kind of auction. `real` is what it really was (years with data). */
export function auctionType(cycle: Cycle, year: number, real: 'mini' | 'mega' | undefined): 'mini' | 'mega' {
  if (year === 2008) return 'mega'; // nobody had a squad
  if (cycle !== 'real') return cycle;
  if (year <= LAST_REAL && real) return real;
  return (year - LAST_MEGA) % MEGA_EVERY === 0 ? 'mega' : 'mini';
}

interface MegaFile { season: number; rules: Rules; retention?: RetentionRules }
const MEGAS = [mega11, mega14, mega18, mega22, mega25] as unknown as MegaFile[];
/** The mega auction whose rules a year uses: the latest one held by then (2011's before that). */
const megaBy = (year: number): MegaFile => MEGAS.filter(m => m.season <= year).pop() ?? MEGAS[0]!;

/** Retention rules for a year: a mini auction keeps contracts; a mega one charges that era's slabs, scaled to the year's cap. */
export function retentionRules(year: number, type: 'mini' | 'mega'): RetentionRules {
  const capLakh = capOf(year);
  if (type === 'mini') return { kind: 'mini', capLakh };
  const m = megaBy(year), r = m.retention!, k = capLakh / capOf(m.season);
  const scaled = (x: number) => (k === 1 ? x : Math.round((x * k) / 25) * 25);
  return {
    ...r, capLakh, cost: 'slab',
    slabs: Object.fromEntries(Object.entries(r.slabs ?? {}).map(([n, s]) => [n, s.map(scaled)])),
    ...(r.uncappedLakh != null ? { uncappedLakh: scaled(r.uncappedLakh) } : {}),
  };
}

/**
 * Auction rules for a year: that season's squad limits, with Right to Match only in a mega auction of an era that had
 * it. The early seasons' data allow squads of 8, because most players joined outside the auction; a career has only
 * the auction, so there franchises keep enough back for a side with cover.
 */
export function rulesOf(real: SeasonData, year: number, type: 'mini' | 'mega'): Rules {
  const { rtm: _, ...rules } = real.rules;
  const rtm = type === 'mega' && year > 2008 ? megaBy(year).rules.rtm : undefined;
  return { ...rules, squadMin: Math.max(rules.squadMin, SQUAD_FLOOR), ...(rtm ? { rtm } : {}) };
}

/** The fewest players a squad needs: a side, an Impact Player and cover. Short squads sign up to it after the auction. */
export const SQUAD_FLOOR = 16;
export const fillTo = (r: Rules): number => Math.min(r.squadMax, Math.max(r.squadMin, SQUAD_FLOOR));

const CLUB: Record<TeamId, Club> = { DD: 'DC', KXIP: 'PBKS', DCH: 'SRH' };
/** The franchise behind a team id: new names and the 2013 change of owner in Hyderabad keep the squad and the history. */
export const clubOf = (id: TeamId): Club => CLUB[id] ?? id;

/** The most franchises in a career's league. */
const LEAGUE_MAX = 10;
/** Who took whose place in the league while two franchises were suspended (2016 and 2017). */
const STAND_IN: Record<Club, TeamId> = { CSK: 'RPS', RR: 'GL' };

/**
 * The league in a year: the real franchises, except that the user's never folds. If it really had (or was
 * suspended), it plays on: Chennai and Rajasthan keep their place from the team that took it, any other joins as an
 * extra, and if that makes more than ten, the newest franchise that isn't in yet doesn't get in.
 */
export function leagueFor(real: SeasonData, venues: { home: string; id: string; name: string; city: string; runs: number; pace: number; spin: number; rain: number }[], prev: CareerTeam[], mine: Club): CareerTeam[] {
  const ground = (id: TeamId) => {
    const v = venues.find(x => x.home === id);
    return v ? { id: v.id, name: v.name, city: v.city, runs: v.runs, pace: v.pace, spin: v.spin, rain: v.rain } : undefined;
  };
  let list: CareerTeam[] = real.teams.map(t => {
    const club = clubOf(t.id), g = ground(t.id) ?? prev.find(x => x.club === club)?.ground;
    return { club, id: t.id, name: t.name, colors: t.colors, ...(g ? { ground: g } : {}) };
  });
  const me = prev.find(t => t.club === mine);
  if (me && !list.some(t => t.club === mine)) {
    const at = list.findIndex(t => t.id === STAND_IN[mine]);
    if (at >= 0) list[at] = me;
    else {
      list.push(me);
      if (list.length > LEAGUE_MAX) {
        const out = list.filter(t => !prev.some(x => x.club === t.club)).pop() ?? list[0]!;
        list = list.filter(t => t !== out);
      }
    }
  }
  return list;
}

export const teamOf = (c: Career, club: Club = c.club): CareerTeam => c.teams.find(t => t.club === club)!;
