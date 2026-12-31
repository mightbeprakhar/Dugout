// Career mode, step by step: start → [retention → auction → season → review → next year] → …
// Each step takes the career and the year's real data and moves the career on. Pure and seeded: the same career,
// choices and seed always play out the same way.

import { createAuction, overseasCount, simulateUntil } from '../engine/auction';
import { freeMarketValue } from '../engine/rating';
import { aiRetention, checkRetention, hasRetentionRound, realKeep } from '../engine/retention';
import { next, seedFrom } from '../engine/rng';
import type { AuctionState, PlayerId, Retentions, SeasonData, SquadEntry, TeamId } from '../engine/types';
import { careerId } from '../data/draft';
import { describe, type MatchResult } from '../sim/match';
import { SeasonSim } from '../sim/season';
import { agedRating, ageMove, ageOn, ceilingOf, elsewhere, formMove, moveRating, performances, retireChance, round1, strength, yearMove, youngsters } from './people';
import { LAST_REAL, auctionType, clubOf, fillTo, leagueFor, teamOf } from './rules';
import { aiKeep, auctionSeason, baseSeason, careerModel, dayOf, hasRound, isHistory, peopleOf, realForm, skillsOf, type Newcomer, type Real } from './season';
import type { Career, CareerPlayer, CareerSeason, Club, Cycle, Departure, FormMode, Leader, MatchLine, Signing, YearRecord } from './types';

/** Dates of birth by player id (data/players/born.json). */
export type Born = Record<PlayerId, { born: string } | undefined>;

export interface NewCareer { start: number; team: TeamId; form: FormMode; cycle: Cycle; realism: number; owner?: string; seed: string; id?: string }

/** Scoring for a career that starts in 2008, with no IPL season before it to go by. */
const FIRST_SHIFT = -0.12;
const shiftOf = (real: Real | null): number => real?.model.venues[0]?.shift ?? FIRST_SHIFT;

const enter = (p: Newcomer, year: number, born: Born, day: string): CareerPlayer => {
  const b = born[p.id]?.born, s = p.stats;
  return {
    id: p.id, name: p.name, country: p.country, overseas: p.overseas, role: p.role, status: p.status,
    // no date of birth: a capped player is usually about 27 when he comes in, an uncapped one 23
    ...(b ? { born: b } : { guess: Number(day.slice(0, 4)) - (p.status === 'capped' ? 27 : 23) }),
    rating: p.rating, ...skillsOf(p),
    rec: s ? [s.m, s.r, s.bf, s.o, s.w, s.bb, s.rc] : [0, 0, 0, 0, 0, 0, 0],
    club: null, pay: 0, idle: 0, since: year, ex: [...new Set((s?.teams ?? []).map(clubOf))], seasons: [],
  };
};

/** Start a career. `before` is the real season before the first one (null for 2008), for its scoring level only. */
export function newCareer(o: NewCareer, real: Real, before: Real | null, born: Born): Career {
  const type = auctionType(o.cycle, o.start, real.data.type), day = dayOf(o.start, real);
  const c: Career = {
    v: 1, id: o.id ?? o.seed, seed: o.seed, owner: o.owner?.trim().slice(0, 20) || 'You', start: o.start, club: clubOf(o.team), form: o.form, cycle: o.cycle, realism: o.realism,
    year: o.start, stage: 'auction', type, teams: leagueFor(real.data, real.model.venues, [], clubOf(o.team)), players: {}, gone: [], shift: shiftOf(before), scale: 2,
    history: [], heroes: {}, buys: [],
  };
  for (const p of peopleOf(real).values()) c.players[p.id] = enter(p, o.start, born, day);
  open(c, real);
  return c;
}

/** The first step of a year: the user's retentions if there's a squad to retain, else the AI's and straight to the auction. */
function open(c: Career, real: Real): void {
  const base = baseSeason(c, real);
  if (hasRound(c, base)) { c.stage = 'retention'; return; }
  if (hasRetentionRound(base)) c.keep = keepFor(c, real, base, null);
  c.stage = 'auction';
}

// ---------- retention ----------

/** The user's starting point in the retention round: what the franchise's own scouts would keep (or really kept, in the real first season). */
export function suggestion(c: Career, real: Real, base: SeasonData): PlayerId[] {
  const id = teamOf(c).id;
  return isHistory(c, real) ? realKeep(base, id) : aiKeep(c, base, id, dayOf(c.year, real));
}

/** Everyone's retentions: the user's as given, the AI's by its own logic (or history, in a realistic first season). */
function keepFor(c: Career, real: Real, base: SeasonData, mine: PlayerId[] | null): Retentions {
  const out: Retentions = {}, me = teamOf(c).id;
  const history = isHistory(c, real) && c.realism >= 0.5;
  for (const id of Object.keys(base.retention?.teams ?? {})) {
    if (id === me && mine) out[id] = mine;
    else out[id] = history ? aiRetention(base, id, 1, () => 0) : aiKeep(c, base, id, dayOf(c.year, real));
  }
  return out;
}

/** Lock in the user's retentions. Returns what's wrong with them, or null. */
export function retain(c: Career, real: Real, mine: PlayerId[]): string | null {
  if (c.stage !== 'retention') return 'The retention round is over';
  const base = baseSeason(c, real), chk = checkRetention(base, teamOf(c).id, mine);
  if (chk.errors.length) return chk.errors[0]!;
  c.keep = keepFor(c, real, base, chk.keep);
  c.stage = 'reveal';
  return null;
}

// ---------- auction ----------

export const auctionSeed = (c: Career): string => `${c.seed}:${c.year}:auction`;
/** How closely the AI follows history: the slider in the real first season, not at all after it. */
export const auctionRealism = (c: Career, real: Real): number => (isHistory(c, real) ? c.realism : 0);

/** Run a whole auction at once, with `bidder` (default nobody: the AI) for the user. Used by tests and scripts. */
export function runAuction(c: Career, real: Real, humans: TeamId[] = []): AuctionState {
  const data = auctionSeason(c, real);
  const s = createAuction(data, { realism: auctionRealism(c, real), humans }, auctionSeed(c));
  simulateUntil(data, s, () => false);
  return s;
}

/** The hammer's down: contracts, late signings at base price for squads that are short, and who went unsold. */
export function finishAuction(c: Career, real: Real, s: AuctionState): void {
  const base = baseSeason(c, real), data = auctionSeason(c, real, base), min = data.rules.minPlayerPriceLakh;
  const signed = new Map<PlayerId, { club: Club; pay: number }>();
  const tops = data.teams.map(t => Math.max(0, ...s.teams[t.id]!.squad.map(p => p.priceLakh ?? 0))).sort((a, b) => a - b);
  c.late = [];
  c.bought = [];
  const squads = data.teams.map(t => ({ t, club: clubOf(t.id), st: s.teams[t.id]!, squad: [...s.teams[t.id]!.squad] }));
  // what each kept player costs: his contract, his slab, or for the first season's real picks what they cost then
  for (const { t, club, squad } of squads) {
    const kept = squad.filter(p => p.priceLakh === null);
    const sq = base.retention?.teams[t.id];
    const keep = c.keep?.[t.id];
    const chk = sq && keep ? checkRetention(base, t.id, keep) : null;
    const dearest = Math.max(0, ...squad.map(p => p.priceLakh ?? 0)) || tops[Math.floor(tops.length / 2)]!;
    const spent = Math.max(0, real.data.type === 'mega' && c.year === c.start ? capForNew(real) - t.purseLakh : 0);
    for (const p of kept) {
      const i = chk ? chk.keep.indexOf(p.playerId) : -1;
      const pay = i >= 0 ? chk!.costs[i]! || sq!.players.find(x => x.id === p.playerId)!.salaryLakh
        : c.year === 2008 ? (p.rating >= 70 ? Math.round((dearest * 1.15) / 5) * 5 : min) // an icon earned 15% more than his team's top buy
          : Math.round(spent / Math.max(1, kept.length) / 5) * 5;
      signed.set(p.playerId, { club, pay: Math.max(min, pay) });
    }
    for (const p of squad) if (p.priceLakh !== null) {
      signed.set(p.playerId, { club, pay: p.priceLakh });
      if (club === c.club) c.bought.push({ id: p.playerId, priceLakh: p.priceLakh });
    }
  }
  // short squads sign the best of the unsold at their base price, the shortest squad first
  const purse = new Map(squads.map(x => [x.club, x.st.purseLakh]));
  const left = data.pool.filter(p => !signed.has(p.id)).sort((a, b) => c.players[b.id]!.rating - c.players[a.id]!.rating || a.basePriceLakh - b.basePriceLakh);
  for (const target = fillTo(data.rules); ;) {
    const x = squads.filter(q => q.squad.length < target).sort((a, b) => a.squad.length - b.squad.length)
      .map(q => ({ q, p: left.find(p => !signed.has(p.id) && (!p.overseas || overseasCount({ ...q.st, squad: q.squad }) < data.rules.overseasMax) && p.basePriceLakh <= purse.get(q.club)! - (target - q.squad.length - 1) * min) }))
      .find(y => y.p);
    if (!x?.p) break;
    const p = x.p;
    signed.set(p.id, { club: x.q.club, pay: p.basePriceLakh });
    purse.set(x.q.club, purse.get(x.q.club)! - p.basePriceLakh);
    x.q.squad.push({ playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: Math.round(c.players[p.id]!.rating), priceLakh: p.basePriceLakh });
    c.late.push({ club: x.q.club, id: p.id, priceLakh: p.basePriceLakh });
  }
  // nobody left to sign (the early seasons' data has little but the players who were sold): made-up locals at the minimum
  const short = squads.flatMap(x => Array.from({ length: Math.max(0, Math.min(fillTo(data.rules) - x.squad.length, Math.floor(purse.get(x.club)! / min))) }, () => x.club));
  youngsters(c, short.length, dayOf(c.year, real), true).forEach((p, i) => {
    c.players[p.id] = p;
    signed.set(p.id, { club: short[i]!, pay: min });
    c.late!.push({ club: short[i]!, id: p.id, priceLakh: min });
  });
  for (const p of Object.values(c.players)) {
    const deal = signed.get(p.id);
    if (deal) {
      if (p.club !== deal.club && !p.ex.includes(deal.club)) p.ex.push(deal.club);
      p.club = deal.club; p.pay = deal.pay; p.idle = 0;
    } else { p.club = null; p.pay = 0; p.idle++; }
  }
  for (const b of c.bought) c.buys.push({ year: c.year, id: b.id, name: c.players[b.id]!.name, priceLakh: b.priceLakh });
  // the level later years are held to: the last one with real ratings
  const all = Object.values(c.players), mean = squadMean(c), str = strength(all, c.teams.length);
  if (!c.level || realForm(c, c.year)) c.level = { mean, top: str.top };
  else c.level.short = { ...c.level.short, [kindOf(c)]: round1((mean - str.all + 2 * shortOf(c)) / 3) };
  c.buys = c.buys.sort((a, b) => b.priceLakh - a.priceLakh || a.year - b.year).slice(0, 10);
  c.stage = 'done';
}

/** The average rating of everyone in a squad. */
export function squadMean(c: Career): number {
  const xs = Object.values(c.players).filter(p => p.club).map(p => p.rating);
  return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
}

/** What a real new franchise had to spend before its first picks. */
const capForNew = (real: Real): number => real.data.retention?.rules.capLakh ?? Math.max(...real.data.teams.map(t => t.purseLakh));

// ---------- season ----------

export function squadOf(c: Career, club: Club): SquadEntry[] {
  const paid = new Map([...(c.bought ?? []), ...(c.late ?? [])].map(b => [b.id, b.priceLakh]));
  return Object.values(c.players).filter(p => p.club === club).sort((a, b) => b.rating - a.rating || (a.id < b.id ? -1 : 1))
    .map(p => ({ playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: Math.round(p.rating), priceLakh: paid.get(p.id) ?? null }));
}

/** Seasons simulated to see where each squad should finish: the board's expectation. */
export const EXPECT_RUNS = 60;

/** Play the season, once, ball by ball: this is the one that counts. */
export function playSeason(c: Career, real: Real, runs = EXPECT_RUNS): void {
  if (c.stage !== 'done') throw new Error('The auction comes first');
  const model = careerModel(c, real);
  const input = { season: careerId(c.year), teams: c.teams.map(t => ({ id: t.id, squad: squadOf(c, t.club) })), overseasXI: real.data.rules.overseasInXIMax };
  const odds = new SeasonSim(input, model, `${c.seed}:${c.year}:expected`);
  odds.run(runs);
  const expected = odds.summary(0).teams.slice().sort((a, b) => b.avgPoints - a.avgPoints || (a.id < b.id ? -1 : 1)).map(t => t.id);

  const sim = new SeasonSim(input, model, `${c.seed}:${c.year}:season`);
  const matches: MatchLine[] = [], playoffs: MatchLine[] = [];
  sim.onMatch = (r: MatchResult, stage) => (stage ? playoffs : matches).push({ home: r.home, away: r.away, winner: r.winner, line: describe(r), ...(stage ? { stage } : {}) });
  sim.run(1);
  const s = sim.summary().sample!, figures = sim.figures(), final = playoffs[playoffs.length - 1]!;
  const top = (k: 1 | 4) => Object.keys(figures).sort((a, b) => figures[b]![k] - figures[a]![k] || (k === 1 ? figures[a]![2] - figures[b]![2] : figures[a]![5] - figures[b]![5]) || (a < b ? -1 : 1))[0]!;
  // a final washed out twice goes to the higher seed: the sample's stage winner says who that was
  const po = playoffs.map((m, i) => ({ ...m, winner: s.playoffs[i]!.winner }));
  c.season = {
    table: s.table, matches, playoffs: po, champion: s.champion, runnerUp: s.champion === final.home ? final.away : final.home,
    orange: top(1), purple: top(4), figures, expected,
  } satisfies CareerSeason;
  // the season goes on everyone's record
  const price = new Map([...(c.bought ?? []), ...(c.late ?? [])].map(b => [b.id, b.priceLakh]));
  for (const [id, f] of Object.entries(figures)) {
    const p = c.players[id]!;
    p.seasons.push([c.year, c.teams.find(t => t.club === p.club)!.id, price.get(id) ?? null, ...f, Math.round(p.rating)]);
    if (!realForm(c, c.year + 1)) p.rec = [p.rec[0] + f[0], p.rec[1] + f[1], p.rec[2] + f[2], p.rec[3] + f[3], p.rec[4] + f[4], p.rec[5] + f[6], p.rec[6] + f[5]];
  }
  for (const e of squadOf(c, c.club)) {
    const was = c.heroes[e.playerId];
    if (!was || e.rating > was.rating) c.heroes[e.playerId] = { name: e.name, role: e.role, overseas: e.overseas, rating: e.rating, year: c.year };
  }
  c.stage = 'season';
}

// ---------- review ----------

const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'}`;

/** The board's one line: how it went against how the squad looked. */
export function verdict(finish: YearRecord['finish'], pos: number, expected: number): string {
  const d = expected - pos, exp = `this squad looked like ${ordinal(expected)}`;
  if (finish === 'Champions') return expected <= 2 ? 'Champions, as the board hoped. Now do it again.' : `Champions, when ${exp}. The board couldn’t ask for more.`;
  if (finish === 'Runners-up') return expected <= 1 ? 'Beaten in the final with the best squad on paper: so close, and the board knows it.' : `One win from the trophy, when ${exp}. The board is delighted.`;
  const where = finish === 'Playoffs' ? `${ordinal(pos)} in the league and out in the playoffs` : ordinal(pos);
  if (d >= 3) return `${where}, when ${exp}. The board is very pleased.`;
  if (d >= 1) return `${where}, a little better than expected. The board is happy.`;
  if (finish === 'Playoffs' && expected <= 2) return `${where}. With this squad the board wanted the final.`;
  if (d === 0) return `${where}, about what the board expected.`;
  if (d >= -2) return `${where}, a little short: ${exp}. The board wants more next year.`;
  return `${where}, when ${exp}. The board is not amused.`;
}

/** Moves everyone by the same number of points (and what he can still grow to with him), plus `extra` for some. */
function shiftAll(players: CareerPlayer[], by: number, extra: (p: CareerPlayer) => number = () => 0): void {
  for (const p of players) {
    const d = Math.max(-LEVEL_CAP, Math.min(LEVEL_CAP, by)) + extra(p);
    moveRating(p, p.rating + d);
    if (p.ceiling) p.ceiling = round1(p.ceiling + d);
  }
}
/** Most the whole league can be moved at a time to hold its level. */
const LEVEL_CAP = 2;
/**
 * How far squads fall short of the best the league could field, by kind of auction, until this career has its own
 * number: in a mega auction everyone picks afresh, and each year of contracts after it keeps some weaker players in.
 */
const SHORT = { mega: -0.1, first: -0.2, later: -1.2 };
const kindOf = (c: Career): keyof typeof SHORT => (c.type === 'mega' ? 'mega' : c.year > c.start + 1 && c.history[c.history.length - 1]?.type === 'mega' ? 'first' : 'later');
const shortOf = (c: Career): number => c.level?.short?.[kindOf(c)] ?? SHORT[kindOf(c)];

/** Look back on the season: verdict, signings, retirements, and (own form) what the season did to everyone's rating. */
export function review(c: Career, real: Real): void {
  const s = c.season;
  if (c.stage !== 'season' || !s) throw new Error('The season comes first');
  const me = teamOf(c).id, pos = s.table.findIndex(r => r.id === me) + 1, expected = s.expected.indexOf(me) + 1;
  const finish: YearRecord['finish'] = s.champion === me ? 'Champions' : s.runnerUp === me ? 'Runners-up' : pos <= 4 ? 'Playoffs' : 'League stage';
  const active = Object.values(c.players);
  const worth = performances(active.filter(p => p.club), s.figures);

  // what this auction paid for a player of each rating: the yardstick for value against price
  const paid = active.filter(p => p.club && p.pay > real.data.rules.minPlayerPriceLakh * 2 && p.seasons[p.seasons.length - 1]?.[2] !== null)
    .map(p => p.pay / freeMarketValue(p.rating, 0)).sort((a, b) => a - b);
  const level = paid.length ? paid[Math.floor(paid.length / 2)]! : 1;
  const signings: Signing[] = (c.bought ?? []).map(b => {
    const p = c.players[b.id]!, played = Math.min(1, (s.figures[b.id]?.[0] ?? 0) / 10);
    const value = freeMarketValue(worth.get(b.id) ?? p.rating, 0, level) * (0.3 + 0.7 * played);
    return { id: b.id, name: p.name, priceLakh: b.priceLakh, worthLakh: Math.max(real.data.rules.minPlayerPriceLakh, Math.round(value / 5) * 5) };
  });
  const gain = (x: Signing) => x.worthLakh - x.priceLakh;
  const leader = (id: PlayerId, k: 1 | 4): Leader => ({ id, name: c.players[id]!.name, team: c.teams.find(t => t.club === c.players[id]!.club)!.id, value: s.figures[id]![k] });
  const orange = leader(s.orange, 1), purple = leader(s.purple, 4);
  const mine = active.filter(p => p.club === c.club);
  const line = (id: PlayerId) => { const f = s.figures[id]!; return [f[1] >= 50 || !f[4] ? `${f[1]} runs${f[2] ? ` · SR ${Math.round((100 * f[1]) / f[2])}` : ''}` : '', f[4] ? `${f[4]} wkts · econ ${((6 * f[5]) / Math.max(1, f[6])).toFixed(2)}` : ''].filter(Boolean).join(' · '); };
  const record: YearRecord = {
    year: c.year, type: c.type, team: me, champion: s.champion, runnerUp: s.runnerUp, pos, of: c.teams.length, points: s.table[pos - 1]!.points, finish, expected,
    verdict: verdict(finish, pos, expected), orange, purple,
    trophies: [...(finish === 'Champions' ? [`IPL ${c.year}`] : []), ...(orange.team === me ? [`Orange cap · ${orange.name}`] : []), ...(purple.team === me ? [`Purple cap · ${purple.name}`] : [])],
    best: signings.filter(x => gain(x) > 0).sort((a, b) => gain(b) - gain(a)).slice(0, 3),
    worst: signings.filter(x => gain(x) < 0).sort((a, b) => gain(a) - gain(b)).slice(0, 3),
    top: mine.filter(p => (s.figures[p.id]?.[0] ?? 0) > 0).sort((a, b) => { const v = (p: CareerPlayer) => s.figures[p.id]![1] + 25 * s.figures[p.id]![4]; return v(b) - v(a) || (a.id < b.id ? -1 : 1); }).slice(0, 5).map(p => ({ id: p.id, name: p.name, line: line(p.id) })),
    retired: [], moves: [],
  };

  // a year older, and in our own form a season wiser
  const day = `${c.year}-12-16`, rng = { rngState: seedFrom(`${c.seed}:${c.year}:retire`) };
  const own = !realForm(c, c.year + 1);
  const was = new Map(active.map(p => [p.id, p.rating])), full = strength(active, c.teams.length).all;
  const away = { rngState: seedFrom(`${c.seed}:${c.year}:elsewhere`) };
  if (own) for (const p of active) {
    const age = ageOn(p, day), m = s.figures[p.id]?.[0] ?? 0;
    if (age < 27) p.ceiling ??= round1(ceilingOf(c.seed, p.id, p.rating, age));
    moveRating(p, p.rating + yearMove(ageMove(p.rating, age, p.ceiling, m) + formMove(p.rating, worth.get(p.id), m) + (p.ceiling ? 0 : elsewhere(p.rating, away))));
    if (age >= 26) delete p.ceiling;
  }
  // the league as a whole neither improves nor declines: what the year added on average comes off everyone alike
  if (own) shiftAll(active, full - strength(active, c.teams.length).all);
  for (const p of active) {
    const age = ageOn(p, day), before = was.get(p.id)!;
    if (next(rng) < retireChance(age, !p.club)) {
      record.retired.push({ id: p.id, name: p.name, age: p.born ? age : null, rating: Math.round(before), team: c.teams.find(t => t.club === p.club)?.id ?? null, ...(p.gen ? { gen: true as const } : {}) });
      if (!p.gen) c.gone.push(p.id);
      delete c.players[p.id];
    }
  }
  if (own) {
    const stay = Object.values(c.players);
    for (const p of stay) {
      if (p.status !== 'capped' && p.rating >= 74 && next(rng) < 0.5) p.status = 'capped'; // his country has noticed
      const before = Math.round(was.get(p.id)!);
      if (p.club === c.club && Math.round(p.rating) !== before) record.moves.push({ id: p.id, name: p.name, from: before, to: Math.round(p.rating) });
    }
  }
  record.moves.sort((a, b) => (b.to - b.from) - (a.to - a.from));
  record.retired.sort((a, b) => Number(b.team === me) - Number(a.team === me) || Number(!!b.team) - Number(!!a.team) || b.rating - a.rating);
  c.history.push(record);
  c.stage = 'review';
}

// ---------- next year ----------

/** Players the league needs for every squad to have a choice; fewer real ones than this and we make up the rest. */
const PER_TEAM = 24;
/** Newcomers each year once the real ones run out, however many old uncapped players are still about. */
const YOUTH_MIN = 60;

const stale = (p: CareerPlayer) => !p.club && (p.idle >= 3 || (p.idle >= 2 && p.rating < 64) || (p.idle >= 1 && !!p.gen && p.rating < 58));

/** A real record read for the player's age (people.ts agedRating), skills with it. */
function older(p: CareerPlayer, from: Newcomer, day: string): CareerPlayer {
  if (p.born) moveRating(p, agedRating(p.rating, ageOn(p, day), from.stats));
  return p;
}

/** On to the next auction: teams come and go, real debutants arrive, and ratings follow the real record if the career does. */
export function nextYear(c: Career, last: Real, real: Real, born: Born): void {
  if (c.stage !== 'review') throw new Error('Finish the season first');
  c.shift = c.year <= LAST_REAL ? shiftOf(last) : c.shift;
  c.year++;
  const day = dayOf(c.year, real), hasData = c.year <= LAST_REAL;
  c.type = auctionType(c.cycle, c.year, hasData ? real.data.type : undefined);
  c.teams = leagueFor(real.data, real.model.venues, c.teams, c.club);
  delete c.keep; delete c.late; delete c.bought; delete c.season;

  for (const p of Object.values(c.players)) {
    if (p.club && !c.teams.some(t => t.club === p.club)) { p.club = null; p.pay = 0; } // his franchise folded
    if (stale(p)) { if (!p.gen) c.gone.push(p.id); delete c.players[p.id]; }
  }
  if (hasData) {
    const gone = new Set(c.gone), follow = realForm(c, c.year);
    const now = peopleOf(real);
    for (const p of now.values()) {
      if (gone.has(p.id)) continue;
      const was = c.players[p.id];
      if (!was) { c.players[p.id] = older(enter(p, c.year, born, day), p, day); continue; }
      if (!follow) continue;
      const fresh = older(enter(p, c.year, born, day), p, day);
      for (const k of ['ph', 'kp'] as const) delete was[k];
      // a cap doesn't wear off (some early squads list capped men as uncapped), until the 2025 rule for the long retired
      const status = was.status === 'capped' && c.year < 2025 ? was.status : p.status;
      Object.assign(was, { status, role: p.role, rating: fresh.rating, ...skillsOf(p), bat: fresh.bat, bowl: fresh.bowl, rec: fresh.rec });
    }
    if (follow) for (const p of Object.values(c.players)) if (!now.has(p.id)) moveRating(p, p.rating + yearMove(ageMove(p.rating, ageOn(p, day))));
  }
  const all = Object.values(c.players);
  const need = hasData ? c.teams.length * PER_TEAM - all.length
    : Math.max(YOUTH_MIN, real.data.pool.filter(p => p.status === 'uncapped').length - all.filter(p => !p.club && p.status !== 'capped').length);
  if (need > 0) for (const p of youngsters(c, need, day)) c.players[p.id] = p;
  // retirements, newcomers and the kind of auction change how good the squads will be: a rating means what it did when the ratings were last real
  if (c.level && !realForm(c, c.year)) {
    const every = Object.values(c.players);
    const now = strength(every, c.teams.length), all = c.level.mean - (now.all + shortOf(c));
    // the best stay as far ahead as they were: players in their prime step up when the top thins out, up to 88 or so
    const lift = Math.max(0, Math.min(LEVEL_CAP, 0.6 * (c.level.top - (now.top + all))));
    shiftAll(every, all, p => (ageOn(p, day) < 32 ? lift * Math.max(0, Math.min(1, (p.rating - now.all) / (now.top - now.all), (96 - p.rating) / 8)) : 0));
  }
  for (const p of Object.values(c.players)) p.rating = round1(p.rating);
  open(c, real);
}
