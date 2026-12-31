// A fantasy league's own auction: the same room and engine, with only the players in the real IPL squads of a
// season, and four to ten neutral clubs. The season is made from the real one (nothing more to download), under
// an id of its own: 9100 + the year. The league's rules (its clubs, squad size, purse) are applied on top with
// withLeagueRules(), so every client rebuilds exactly what the room runs.

import type { PoolPlayer, Role, SeasonData, TeamId, TeamSeason } from '../engine/types';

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
