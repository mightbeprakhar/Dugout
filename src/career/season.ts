// Turns a career year into the SeasonData and SeasonModel the auction, the cards and the season simulator already
// run on: squads and contracts from the career, rules, grounds and format from the era.
//
// The first season is the real one (unless the career's auction cycle changes its kind): real pool, real squads,
// and the realism slider. From the second season nothing real is left in it but the rules, and in "follow real
// form" careers the players' records up to that year's auction. results.json is only ever in the first season's data.

import { estimateRating } from '../engine/auction';
import { personalityOf, taste } from '../engine/personality';
import { freeMarketValue, marketScale } from '../engine/rating';
import { applyRetentions, checkRetention, choosable, hasRetentionRound, squadRating } from '../engine/retention';
import { next, seedFrom } from '../engine/rng';
import type { PlayerId, PoolPlayer, Role, SeasonData, SquadPlayer, Status, TeamId, TeamSeason, TeamSquad } from '../engine/types';
import { careerId } from '../data/draft';
import type { SeasonMeta } from '../data/load';
import { profileFor, type PlayerStats, type SeasonFormat, type SeasonModel, type Venue } from '../sim/model';
import { ageOn, auctionDay } from './people';
import { LAST_REAL, capOf, clubOf, retentionRules, rulesOf } from './rules';
import type { Career, CareerPlayer, CareerTeam } from './types';

/** A real season's files, as the loader registers them. */
export interface Real { data: SeasonData; model: SeasonModel; meta: SeasonMeta }

/** Lots in a career auction before the released players join: the best of what's on offer. */
const POOL_MAX = 320;

/** Whether this year is the real auction, history and all. */
export const isHistory = (c: Career, real: Real): boolean => c.year === c.start && c.type === real.data.type;

/** Whether this year's ratings come from the real record. */
export const realForm = (c: Pick<Career, 'form' | 'start'>, year: number): boolean => year === c.start || (c.form === 'real' && year <= LAST_REAL);

export const dayOf = (year: number, real: Real): string => auctionDay(year, year <= LAST_REAL ? real.meta.auctionDate : undefined);

export interface Newcomer { id: PlayerId; name: string; country: string; overseas: boolean; role: Role; status: Status; rating: number; stats?: PlayerStats }

/** Everyone in a year's real data who could play that season, as he was on the auction date. Never reads results. */
export function peopleOf(real: Real): Map<PlayerId, Newcomer> {
  const { data, model } = real, out = new Map<PlayerId, Newcomer>();
  const put = (p: { id: string; name: string; country?: string; overseas: boolean; role: Role }, status: Status, rating: number) => {
    if (!out.has(p.id)) out.set(p.id, { id: p.id, name: p.name, country: p.country || (p.overseas ? '' : 'India'), overseas: p.overseas, role: p.role, status, rating, ...(model.stats[p.id] ? { stats: model.stats[p.id]! } : {}) });
  };
  for (const p of data.pool) put(p, p.status, estimateRating(data, p));
  for (const t of Object.values(data.retention?.teams ?? {})) for (const p of t.players) if (p.real !== 'left') put(p, p.status, squadRating(data, p));
  for (const r of data.teams.flatMap(t => t.retained)) {
    const g = model.stats[r.id]?.g;
    put(r, (g === undefined ? r.ratingEstimate >= 70 : g <= 1) ? 'capped' : 'uncapped', r.ratingEstimate);
  }
  return out;
}

/** The sim skills behind a newcomer: his record's, else the profile for his role and rating. */
export function skillsOf(p: Newcomer): Pick<CareerPlayer, 'bat' | 'bowl' | 'bt' | 'ph' | 'kp'> {
  const s = profileFor({ playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: p.rating, priceLakh: null }, '', p.stats);
  return { bat: s.bat, bowl: s.bowl, bt: s.bowlType, ...(s.ph ? { ph: s.ph } : {}), ...(s.keeper ? { kp: true as const } : {}) };
}

// ---------- the season before its auction ----------

const squadPlayer = (c: Career, p: CareerPlayer): SquadPlayer => ({
  id: p.id, name: p.name, country: p.country, role: p.role, overseas: p.overseas, status: p.status,
  salaryLakh: p.pay, real: 'released', rating: Math.round(p.rating), played: exIds(c, p),
});

/** His old clubs that are in the league this year, by the names they use now. */
const exIds = (c: Career, p: CareerPlayer): TeamId[] => p.ex.flatMap(x => c.teams.find(t => t.club === x)?.id ?? []);

const teamSeason = (t: CareerTeam, purseLakh: number): TeamSeason => ({ id: t.id, name: t.name, colors: t.colors, purseLakh, retained: [] });

/** Last season's squad with nothing real decided about it, so every choice is open. */
const openSquad = (t: TeamSquad, capLakh: number): TeamSquad => ({
  ...t, capLakh,
  players: t.players.map(p => { const { retainLakh: _r, free: _f, order: _o, ...q } = p; return choosable(p) ? { ...q, real: 'released' as const } : q; }),
});

/** The career season before its retentions: squads on their contracts, free agents and newcomers in the pool. */
export function baseSeason(c: Career, real: Real): SeasonData {
  const id = careerId(c.year);
  const rules = rulesOf(real.data, c.year, c.type);
  if (isHistory(c, real)) return { ...real.data, season: id, rules };
  const ret = retentionRules(c.year, c.type), cap = capOf(c.year);
  const cards = rules.rtm ? { rtmCards: ret.rtmByRetained?.[0] ?? 0 } : {};
  if (c.year === c.start) { // the real squads, but another kind of auction than they really had
    const teams = Object.fromEntries(Object.entries(real.data.retention?.teams ?? {}).map(([k, t]) => [k, openSquad(t, cap)]));
    return {
      season: id, type: c.type, rules, career: true, results: [], pool: real.data.pool.map(({ prevTeam: _, ...p }) => p),
      teams: real.data.teams.map(t => (teams[t.id] ? { ...teamSeason({ ...t, club: clubOf(t.id) }, cap), ...cards } : { id: t.id, name: t.name, colors: t.colors, purseLakh: t.purseLakh, retained: t.retained })),
      retention: { rules: ret, teams },
    };
  }
  const all = Object.values(c.players);
  const free = all.filter(p => !p.club).sort((a, b) => b.rating - a.rating || (a.id < b.id ? -1 : 1)).slice(0, POOL_MAX);
  const teams: Record<TeamId, TeamSquad> = {};
  for (const t of c.teams) {
    const players = all.filter(p => p.club === t.club).sort((a, b) => b.pay - a.pay || b.rating - a.rating);
    if (players.length) teams[t.id] = { fromSeason: c.year - 1, capLakh: cap, players: players.map(p => squadPlayer(c, p)) };
  }
  const data: SeasonData = {
    season: id, type: c.type, rules, career: true, results: [],
    teams: c.teams.map(t => ({ ...teamSeason(t, cap), ...cards })),
    pool: free.map((p, i) => ({
      id: p.id, lot: i + 1, set: 'BA1', name: p.name, country: p.country, overseas: p.overseas, role: p.role, status: p.status,
      basePriceLakh: basePrice(Math.round(p.rating), p.status, rules.minPlayerPriceLakh), rating: Math.round(p.rating), played: exIds(c, p),
    })),
    retention: { rules: ret, teams },
  };
  return data;
}

/** The base price a player of this rating asks for, on the ladder of his era (told by its minimum price). */
export function basePrice(rating: number, status: Status, minLakh: number): number {
  const capped = minLakh >= 30 ? [75, 100, 125, 150, 200] : minLakh >= 20 ? [50, 75, 100, 150, 200] : [20, 30, 50, 75, 100, 150, 200];
  const steps = status === 'capped' ? capped : minLakh >= 30 ? [30, 40] : minLakh >= 20 ? [20, 30, 40] : [10, 20, 30];
  const x = Math.max(0, Math.min(0.999, (rating - 57) / (status === 'capped' ? 24 : 20)));
  return steps[Math.floor(x * steps.length)]!;
}

// ---------- AI retentions ----------

/** A player already signed is worth a little more than one there's to be a fight for. */
const SURE = 1.2;
/** In a mini auction a cheap squad leaves room to use its purse: it keeps about 11 players, and up to 10 more as its contracts fill the cap. */
const ROOM_FROM = 11, ROOM_PER = 10;
const IDEAL: Record<Role, number> = { WK: 2, BAT: 6, AR: 6, PACE: 6, SPIN: 3 };

/** What a franchise makes of a player's age: it pays more for years to come, less for a last season. */
const ageTaste = (age: number, per: { youth: number }) => (age >= 33 ? Math.max(0.45, 1 - 0.09 * (age - 32)) : age <= 24 ? 1.12 + 0.06 * per.youth : 1);

/** What a rating costs when the whole league is up for auction under this year's cap: the fair salary behind every retention. */
function fairScale(data: SeasonData): number {
  const all = [...data.pool.map(p => ({ rating: estimateRating(data, p), basePriceLakh: p.basePriceLakh, overseas: p.overseas })),
    ...Object.values(data.retention?.teams ?? {}).flatMap(t => t.players.filter(choosable).map(p => ({ rating: squadRating(data, p), basePriceLakh: data.rules.minPlayerPriceLakh, overseas: p.overseas })))];
  const n = data.teams.length, cap = Math.max(...Object.values(data.retention?.teams ?? {}).map(t => t.capLakh), ...data.teams.map(t => t.purseLakh));
  return marketScale(all, cap * n, n * data.rules.squadMax, n * data.rules.overseasMax, n, true);
}

/**
 * Who an AI franchise keeps: the best value for the price, by rating, age and its own taste (personality.ts), within
 * this era's rules. In a mini auction the price is his contract; in a mega one it's the next slab.
 */
export function aiKeep(c: Career, data: SeasonData, team: TeamId, day: string): PlayerId[] {
  const sq = data.retention?.teams[team];
  if (!sq) return [];
  const mega = data.retention!.rules.kind === 'mega', per = personalityOf(team), scale = fairScale(data);
  const rng = { rngState: seedFrom(`${c.seed}:${c.year}:keep:${team}`) };
  const cands = sq.players.filter(choosable).map(p => {
    const rating = squadRating(data, p), cp = c.players[p.id];
    const like = taste(per, { ...p, basePriceLakh: 0, lot: 0, set: '', country: '' }, rating, 0.5, team) * (cp ? ageTaste(ageOn(cp, day), per) : 1);
    return { p, rating, worth: freeMarketValue(rating, data.rules.minPlayerPriceLakh, scale) * like * (0.88 + 0.24 * next(rng)) };
  });
  const keep: PlayerId[] = [];
  if (mega) {
    // the slabs charge by pick, so it's the whole list that has to be worth it: the best few, for as long as that pays
    cands.sort((a, b) => b.worth - a.worth || (a.p.id < b.p.id ? -1 : 1));
    let best: PlayerId[] = [], gain = 0, worth = 0;
    for (const x of cands) {
      const chk = checkRetention(data, team, [...keep, x.p.id]);
      if (chk.errors.length) continue;
      keep.push(x.p.id);
      worth += x.worth * SURE;
      if (worth - chk.spentLakh > gain) { gain = worth - chk.spentLakh; best = [...keep]; }
    }
    return best;
  }
  let spent = 0;
  // a player no better than those in the pool isn't worth his place: it's the auction that improves a squad
  const league = [...data.pool.map(p => estimateRating(data, p)), ...Object.values(data.retention!.teams).flatMap(t => t.players.filter(choosable).map(p => squadRating(data, p)))].sort((a, b) => b - a);
  const floor = Math.min(66, league[data.teams.length * 16] ?? 0);
  const roles: Record<Role, number> = { WK: 0, BAT: 0, AR: 0, PACE: 0, SPIN: 0 };
  cands.sort((a, b) => (b.worth - b.p.salaryLakh) - (a.worth - a.p.salaryLakh) || (a.p.id < b.p.id ? -1 : 1));
  for (const x of cands) {
    if (x.rating < floor || keep.length >= Math.min(ROOM_FROM + ROOM_PER * (spent / sq.capLakh), data.rules.squadMax - 7) || roles[x.p.role] > IDEAL[x.p.role]) continue;
    if (x.worth * SURE < x.p.salaryLakh || checkRetention(data, team, [...keep, x.p.id]).errors.length) continue;
    keep.push(x.p.id);
    spent += x.p.salaryLakh;
    roles[x.p.role]++;
  }
  return keep;
}

// ---------- the season the auction runs on ----------

const KINDS: [string, Role][] = [['BA', 'BAT'], ['AL', 'AR'], ['WK', 'WK'], ['FA', 'PACE'], ['SP', 'SPIN']];
const SET_SIZE = 9, MARQUEE_SETS = 2, MARQUEE_SIZE = 6;

/** Sets and lot order in the IPL's style: marquee names first in a mega auction, then sets by role, capped before uncapped. */
function orderLots(c: Career, data: SeasonData): PoolPlayer[] {
  const rng = { rngState: seedFrom(`${c.seed}:${c.year}:lots`) };
  const shuffle = <T,>(xs: T[]) => { for (let i = xs.length - 1; i > 0; i--) { const j = Math.floor(next(rng) * (i + 1)); [xs[i], xs[j]] = [xs[j]!, xs[i]!]; } return xs; };
  const min = data.rules.minPlayerPriceLakh;
  const rated = data.pool.map(p => { const r = estimateRating(data, p); return { ...p, r, basePriceLakh: basePrice(r, p.status, min) }; })
    .sort((a, b) => b.r - a.r || (a.id < b.id ? -1 : 1));
  const sets: { code: string; at: number; list: typeof rated }[] = [];
  let rest = rated;
  if (data.type === 'mega') {
    const stars = rated.filter(p => p.status === 'capped' && p.r >= 78).slice(0, MARQUEE_SETS * MARQUEE_SIZE);
    for (let i = 0; i < stars.length; i += MARQUEE_SIZE) sets.push({ code: `M${i / MARQUEE_SIZE + 1}`, at: -10 + i, list: stars.slice(i, i + MARQUEE_SIZE) });
    rest = rated.filter(p => !stars.includes(p));
  }
  KINDS.forEach(([code, role], k) => {
    for (const u of [false, true]) {
      const list = rest.filter(p => p.role === role && (p.status === 'uncapped') === u);
      for (let i = 0; i < list.length; i += SET_SIZE) sets.push({ code: `${u ? 'U' : ''}${code}${i / SET_SIZE + 1}`, at: 10 * (i / SET_SIZE) + (u ? 5 : 0) + k / 10, list: list.slice(i, i + SET_SIZE) });
    }
  });
  sets.sort((a, b) => a.at - b.at);
  let lot = 0;
  return sets.flatMap(s => shuffle(s.list).map(({ r: _, ...p }) => ({ ...p, set: s.code, lot: ++lot })));
}

/** The season after everyone's retentions, ready for the hammer. */
export function auctionSeason(c: Career, real: Real, base = baseSeason(c, real)): SeasonData {
  const after = c.keep && base.retention ? applyRetentions(base, c.keep) : base;
  if (isHistory(c, real)) return after;
  const { retention: _r, realGone: _g, fresh: _f, ...rest } = after;
  return { ...rest, pool: orderLots(c, after) };
}

/** Whether the user has a squad to retain from this year. */
export const hasRound = (c: Career, base: SeasonData): boolean => hasRetentionRound(base) && !!base.retention!.teams[c.teams.find(t => t.club === c.club)!.id];

/** After the auction: every franchise with its squad, and the free agents. For the screens and their player cards; nobody bids on it. */
export function rosterSeason(c: Career, real: Real): SeasonData {
  const rules = rulesOf(real.data, c.year, c.type), all = Object.values(c.players).sort((a, b) => b.rating - a.rating || (a.id < b.id ? -1 : 1));
  return {
    season: careerId(c.year), type: c.type, rules, career: true, results: [],
    teams: c.teams.map(t => ({
      ...teamSeason(t, Math.max(0, capOf(c.year) - all.reduce((a, p) => a + (p.club === t.club ? p.pay : 0), 0))),
      retained: all.filter(p => p.club === t.club).map(p => ({ id: p.id, name: p.name, country: p.country, role: p.role, overseas: p.overseas, ratingEstimate: Math.round(p.rating) })),
    })),
    pool: all.filter(p => !p.club).map((p, i) => ({
      id: p.id, lot: i + 1, set: 'BA1', name: p.name, country: p.country, overseas: p.overseas, role: p.role, status: p.status,
      basePriceLakh: rules.minPlayerPriceLakh, rating: Math.round(p.rating),
    })),
  };
}

// ---------- the simulator's and the cards' view ----------

function statsFor(c: Career, p: CareerPlayer, real: Real, day: string): PlayerStats {
  const age = p.born ? { age: ageOn(p, day) } : {};
  const line = realForm(c, c.year) ? real.model.stats[p.id] : undefined;
  const real0 = c.start === c.year;
  if (line) return { ...line, ...age, teams: exIds(c, p), career: { note: '', seasons: p.seasons, t20: c.year } };
  const [m, r, bf, o, w, bb, rc] = p.rec;
  const ls = p.seasons[p.seasons.length - 1];
  return {
    m, r, bf, o, w, bb, rc, last: c.year - 1, bat: p.bat, bowl: p.bowl, bowlType: p.bt, ...(p.ph ? { ph: p.ph } : {}), ...(p.kp ? { keeper: true } : {}),
    ...age, teams: exIds(c, p),
    ...(ls && ls[0] === c.year - 1 && ls[3] ? { ls: { y: ls[0], m: ls[3], r: ls[4], bf: ls[5], o: ls[6], w: ls[7], rc: ls[8], bb: ls[9] } } : {}),
    career: {
      note: p.gen ? 'A made-up player: rated on his age and your seasons'
        : real0 ? 'No T20 record yet: from base price and status'
          : realForm(c, c.year) ? 'Not in this year’s real data: his last rating, moved by age' : 'Your timeline: his record, then age, form and other cricket in your seasons',
      seasons: p.seasons, ...(p.gen ? { gen: true as const } : {}),
    },
  };
}

/** Every team in two groups of five where the format has groups, with a franchise that wasn't really there in its place. */
function formatFor(format: SeasonFormat, ids: TeamId[]): SeasonFormat {
  if (ids.length !== 10) return { kind: 'roundRobin', description: `${ids.length} teams, home and away: ${2 * (ids.length - 1)} league matches each.` };
  const was = format.kind === 'groups' ? format.groups : [ids.slice(0, 5), ids.slice(5)] as [TeamId[], TeamId[]];
  const extra = ids.filter(t => !was.flat().includes(t));
  const groups = was.map(g => g.map(t => (ids.includes(t) ? t : extra.shift()!))) as [TeamId[], TeamId[]];
  return { kind: 'groups', groups, description: '10 teams in two groups of five: 14 league matches each, 70 in all.' };
}

/** Grounds, format and every player's skills for this year. Scoring is at the level of the last real season before it. */
export function careerModel(c: Career, real: Real): SeasonModel {
  const day = dayOf(c.year, real);
  const venues: Venue[] = real.model.venues.map(v => ({ ...v, shift: c.shift }));
  for (const t of c.teams) if (!venues.some(v => v.home === t.id)) venues.push({ ...(t.ground ?? venues[0]!), home: t.id, shift: c.shift });
  return {
    season: careerId(c.year), impactPlayer: real.model.impactPlayer, format: formatFor(real.model.format, c.teams.map(t => t.id)), venues,
    ...(real.model.neutral ? { neutral: real.model.neutral } : {}), playoffs: real.model.playoffs, notes: [],
    stats: Object.fromEntries(Object.values(c.players).map(p => [p.id, statsFor(c, p, real, day)])),
  };
}

/** The catalog entry for a career season: what the screens show around it. */
export function careerMeta(c: Career, real: Real, data: SeasonData): SeasonMeta {
  return {
    season: careerId(c.year), type: c.type, auctionDate: dayOf(c.year, real), venue: c.year === c.start ? real.meta.venue : `Career season ${c.year - c.start + 1}`,
    teams: data.teams.map(t => ({ id: t.id, name: t.name, colors: t.colors })), pool: data.pool.length, sold: 0,
    purseLakh: data.teams.reduce((a, t) => a + t.purseLakh, 0), retained: data.teams.reduce((a, t) => a + t.retained.length, 0),
    rtm: !!data.rules.rtm, impactPlayer: real.model.impactPlayer, soldOnly: false, blurb: '',
  };
}
