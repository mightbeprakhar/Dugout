// Makes a fantasy league's auction out of a real season, and applies a room's own rules to a season (see league.ts).

import type { PoolPlayer, Role, SeasonData } from '../engine/types';
import { withDraftRules, type DraftRules } from './draft';
import { CLUBS, LEAGUE_DEFAULTS, LEAGUE_OVERSEAS, LEAGUE_PURSES, LEAGUE_SQUAD_MAX, LEAGUE_SQUAD_MIN, isLeague, leagueSeason, type LeagueRules } from './league';

/** Lots on offer for every place there is to fill. The rest of the IPL's players go straight to the free agents. */
const LOTS_PER_PLACE = 1.4;
const CODE: Record<Role, string> = { BAT: 'BA', AR: 'AL', WK: 'WK', PACE: 'FA', SPIN: 'SP' };
const ORDER: Role[] = ['BAT', 'AR', 'WK', 'PACE', 'SPIN'];
/** Base prices by rating, best first: the share of the pool down to each. */
const TIERS: [share: number, lakh: number][] = [[0.1, 200], [0.2, 150], [0.35, 100], [0.55, 50], [1, 30]];

type Rated = Omit<PoolPlayer, 'lot' | 'set' | 'basePriceLakh'> & { rating: number };

/** The players on offer, in sets: the marquee names, then each role in turn, best sets first. */
export function leaguePool(players: Rated[], places: number): PoolPlayer[] {
  const byRating = players.slice().sort((a, b) => b.rating - a.rating || (a.id < b.id ? -1 : 1)), want = Math.min(players.length, Math.round(places * LOTS_PER_PLACE));
  // each role in the share it has in the IPL, so there are always keepers and bowlers enough
  const pick = new Set(ORDER.flatMap(r => { const all = byRating.filter(p => p.role === r); return all.slice(0, Math.ceil((all.length / players.length) * want)); }));
  const list = byRating.filter(p => pick.has(p)), out: PoolPlayer[] = [];
  const add = (p: Rated, set: string) => out.push({ ...p, lot: out.length + 1, set, basePriceLakh: TIERS.find(([share]) => list.indexOf(p) < share * list.length)![1] });
  const star = list.slice(0, Math.min(16, Math.ceil(list.length / 10)));
  // not in order of rating: nobody should know who comes next from who came before
  const mix = (xs: Rated[]) => xs.slice().sort((a, b) => hash(a.id) - hash(b.id));
  mix(star).forEach((p, i) => add(p, `M${1 + Math.floor(i / 8)}`));
  const rest = ORDER.map(r => list.filter(p => p.role === r && !star.includes(p)));
  for (let n = 0; rest.some(x => x.length > n * 10); n++) for (const [i, xs] of rest.entries()) for (const p of mix(xs.slice(n * 10, n * 10 + 10))) add(p, `${CODE[ORDER[i]!]}${n + 1}`);
  return out;
}
const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

/** The pseudo-season before a league's rules: every squad player, all ten clubs. */
export function leagueData(real: SeasonData, rating: (p: PoolPlayer) => number): SeasonData {
  const players: Rated[] = [];
  for (const t of real.teams) for (const r of t.retained) players.push({ id: r.id, name: r.name, country: r.country ?? '', overseas: r.overseas, role: r.role, status: 'capped', rating: Math.round(r.ratingEstimate) });
  for (const r of real.results) {
    const p = real.pool.find(x => x.id === r.playerId)!;
    players.push({ id: p.id, name: p.name, country: p.country, overseas: p.overseas, role: p.role, status: p.status, rating: Math.round(rating(p)) });
  }
  return {
    season: leagueSeason(real.season), type: 'mega', draft: true, results: [], pool: leaguePool(players, players.length),
    rules: { squadMax: LEAGUE_DEFAULTS.squad, squadMin: LEAGUE_SQUAD_MIN, overseasMax: LEAGUE_OVERSEAS, overseasInXIMax: LEAGUE_OVERSEAS, rtmCards: 0, minPlayerPriceLakh: 30, bidSteps: real.rules.bidSteps, acceleratedRound: true },
    teams: CLUBS.map(c => ({ ...c, purseLakh: LEAGUE_DEFAULTS.purseLakh, retained: [] })),
  };
}

export function leagueRules(r: Partial<LeagueRules> | undefined): LeagueRules {
  const clubs = CLUBS.map(c => c.id).filter(id => !r?.clubs || r.clubs.includes(id));
  return {
    clubs: clubs.length >= 2 ? clubs : CLUBS.map(c => c.id),
    squad: Math.max(LEAGUE_SQUAD_MIN, Math.min(LEAGUE_SQUAD_MAX, Math.round(r?.squad ?? LEAGUE_DEFAULTS.squad))),
    purseLakh: LEAGUE_PURSES.includes(r?.purseLakh ?? 0) ? r!.purseLakh! : LEAGUE_DEFAULTS.purseLakh,
  };
}

const ruled = new WeakMap<SeasonData, Map<string, SeasonData>>();
/** A league's auction under its own rules. Other seasons pass through. */
export function withLeagueRules(base: SeasonData, r: Partial<LeagueRules> | undefined): SeasonData {
  if (!isLeague(base.season)) return base;
  const x = leagueRules(r), key = `${x.clubs.join()}/${x.squad}/${x.purseLakh}`;
  let m = ruled.get(base);
  if (!m) ruled.set(base, (m = new Map()));
  let d = m.get(key);
  if (!d) {
    d = {
      ...base,
      rules: { ...base.rules, squadMax: x.squad },
      teams: base.teams.filter(t => x.clubs.includes(t.id)).map(t => ({ ...t, purseLakh: x.purseLakh })),
      pool: leaguePool(base.pool as Rated[], x.clubs.length * x.squad),
    };
    m.set(key, d);
  }
  return d;
}

/** A season under a room's own rules: the all-time draft's or a fantasy league's. */
export const withRoomRules = (base: SeasonData, s: { draft?: Partial<DraftRules>; league?: Partial<LeagueRules> }): SeasonData => withLeagueRules(withDraftRules(base, s.draft), s.league);
