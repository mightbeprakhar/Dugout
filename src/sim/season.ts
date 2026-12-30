// Monte Carlo season: plays the whole league and playoffs many times and counts what happens.
//
// Each run: fixtures in the season's format, sides picked from fit players within the overseas limit
// (with an Impact Player from 2023), injuries that rule players out for a few matches, overseas
// players who arrive late or leave early, weather, and the playoffs. Seeded, so the same squads and
// seed give the same odds on every device in a room.

import { next, seedFrom } from '../engine/rng';
import type { Role, SquadEntry, TeamId } from '../engine/types';
import { describe, makeStats, playMatch, type MatchResult, type Rng, type Side, type Stats } from './match';
import { profileFor, type SeasonModel, type SimInput, type SimPlayer, type Venue } from './model';

export interface TeamOdds {
  id: TeamId;
  title: number; // probabilities 0-1
  final: number;
  playoffs: number;
  top2: number;
  avgPoints: number;
  avgNrr: number;
  positions: number[]; // probability of finishing 1st … 10th
}

export interface PlayerLine {
  id: string;
  name: string;
  team: TeamId;
  role: SimPlayer['role'];
  matches: number; // per season
  runs: number;
  strikeRate: number;
  wickets: number;
  economy: number;
  orangeCap: number; // chance of topping the run charts
  purpleCap: number;
  impact: number; // runs + 25 per wicket, per season
}

export interface TableRow { id: TeamId; played: number; won: number; lost: number; nr: number; points: number; nrr: number }

export interface SampleSeason {
  table: TableRow[];
  playoffs: { stage: string; line: string; winner: TeamId }[];
  champion: TeamId;
}

export interface SeasonSummary {
  season: number;
  runs: number;
  teams: TeamOdds[];
  players: PlayerLine[];
  sample: SampleSeason | null;
  avgFirstInnings: number;
  avgFirstInningsWkts: number;
  notes: string[];
}

interface Fixture { home: TeamId; away: TeamId; venue: Venue }

/**
 * League fixtures in the season's format, in a fixed, evenly spread order:
 * - groups (2022 on): two groups of five, 14 games each;
 * - roundRobin (8 or 9 teams): everyone home and away, 14 or 16 games each.
 */
export function makeFixtures(model: SeasonModel, teamIds: TeamId[]): Fixture[] {
  const list: { home: TeamId; away: TeamId }[] = [];
  const twice = (x: TeamId, y: TeamId) => { list.push({ home: x, away: y }, { home: y, away: x }); };
  if (model.format.kind === 'roundRobin') {
    for (let i = 0; i < teamIds.length; i++) for (let j = i + 1; j < teamIds.length; j++) twice(teamIds[i]!, teamIds[j]!);
  } else {
    const [A, B] = model.format.groups;
    for (const g of [A, B]) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) twice(g[i]!, g[j]!);
    for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) {
      if (i === j) twice(A[i]!, B[j]!);
      else list.push((j - i + A.length) % A.length <= 2 ? { home: A[i]!, away: B[j]! } : { home: B[j]!, away: A[i]! }); // two home, two away each
    }
    if (!teamIds.every(t => A.includes(t) || B.includes(t))) throw new Error('Every team must be in a group');
  }
  const neutral = model.neutral?.map(id => model.venues.find(v => v.id === id)!) ?? [];
  let rot = 0;
  const venueOf = (t: TeamId) => neutral.length ? neutral[rot++ % neutral.length]! : model.venues.find(v => v.home === t)!;
  // Spread out: deterministic shuffle, then fill match days where nobody plays twice.
  const rng: Rng = { rngState: seedFrom(`fixtures:${model.season}`) };
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(next(rng) * (i + 1)); [list[i], list[j]] = [list[j]!, list[i]!]; }
  const out: Fixture[] = [];
  const pool = list.slice();
  while (pool.length) {
    const busy = new Set<TeamId>();
    for (let i = 0; i < pool.length && busy.size < Math.min(8, teamIds.length - teamIds.length % 2);) {
      const f = pool[i]!;
      if (busy.has(f.home) || busy.has(f.away)) { i++; continue; }
      busy.add(f.home); busy.add(f.away);
      out.push({ ...f, venue: venueOf(f.home) });
      pool.splice(i, 1);
    }
  }
  return out;
}

const value = (p: SimPlayer) => Math.max(p.bat, p.bowl) + 0.3 * Math.min(p.bat, p.bowl);
const isBowler = (p: SimPlayer) => p.bowl >= 0.3;

/** Pick the side: a keeper, at least five (six with an Impact Player) proper bowlers, at most four overseas. */
export function pickSide(team: TeamId, available: SimPlayer[], impact: boolean, overseasMax = 4): Side {
  const size = impact ? 12 : 11;
  const bowlersWanted = impact ? 6 : 5;
  const sorted = available.slice().sort((a, b) => value(b) - value(a));
  const chosen: SimPlayer[] = [];
  let os = 0, bowlers = 0;
  const add = (p: SimPlayer) => { chosen.push(p); if (p.overseas) os++; if (isBowler(p)) bowlers++; };
  const keeper = sorted.filter(p => p.keeper).sort((a, b) => b.bat - a.bat)[0];
  if (keeper) add(keeper);
  for (const p of sorted) {
    if (chosen.length >= size) break;
    if (chosen.includes(p) || (p.overseas && os >= overseasMax)) continue;
    if (size - chosen.length <= bowlersWanted - bowlers && !isBowler(p)) continue;
    add(p);
  }
  for (const p of sorted) { // short of bowlers or players: fill with whoever fits
    if (chosen.length >= size) break;
    if (!chosen.includes(p) && !(p.overseas && os >= overseasMax)) add(p);
  }
  for (const p of sorted) { if (chosen.length >= Math.min(11, available.length)) break; if (!chosen.includes(p)) add(p); }
  const batting = chosen.slice().sort((a, b) => b.bat - a.bat).slice(0, 11);
  const bowlersList = chosen.filter(p => p.bowl > 0).sort((a, b) => b.bowl - a.bowl);
  if (!bowlersList.length) bowlersList.push(...chosen);
  return { team, batting, bowlers: bowlersList };
}

interface TeamCtx { id: TeamId; players: SimPlayer[]; venue: Venue }

/** A side needs eleven and an Impact Player. Squads short of that (a franchise that passed on every lot in a draft) are topped up with these roles in turn. */
export const SIDE_SIZE = 12;
const STAND_ROLES: Role[] = ['WK', 'PACE', 'BAT', 'SPIN', 'PACE', 'AR', 'BAT', 'PACE', 'SPIN', 'BAT', 'AR', 'PACE'];

/** Replacement-level players for a short squad: the weakest profile for each role, never in the leaderboards. */
export function standIns(team: TeamId, squad: SquadEntry[]): SquadEntry[] {
  const out: SquadEntry[] = [];
  const has = new Set(squad.map(p => p.role));
  // a keeper and the bowlers first if he has none
  const order = [...STAND_ROLES].sort((a, b) => Number(has.has(a)) - Number(has.has(b)));
  for (let i = 0; squad.length + out.length < SIDE_SIZE; i++) {
    out.push({ playerId: `stand-in:${team}:${i}`, name: 'Replacement', role: order[i % order.length]!, overseas: false, rating: 45, priceLakh: null });
  }
  return out;
}

/** Runs seasons in chunks and keeps the tallies, so a worker can report progress as it goes. */
export class SeasonSim {
  private rng: Rng;
  private teams: TeamCtx[];
  private players: SimPlayer[];
  private fixtures: Fixture[];
  private n = 0;
  private stats: Stats; // this run
  // tallies
  private title: Map<TeamId, number>;
  private final: Map<TeamId, number>;
  private playoffs: Map<TeamId, number>;
  private top2: Map<TeamId, number>;
  private points: Map<TeamId, number>;
  private nrr: Map<TeamId, number>;
  private pos: Map<TeamId, number[]>;
  private tot: { runs: Float64Array; balls: Float64Array; wkts: Float64Array; conceded: Float64Array; bowled: Float64Array; matches: Float64Array; orange: Float64Array; purple: Float64Array };
  private firstInnings = { sum: 0, wk: 0, n: 0 };
  private sample: SampleSeason | null = null;
  /** Career mode: called after every match, in the order they're played. Changes nothing in the sim. */
  onMatch?: (r: MatchResult, stage: string | null) => void;

  constructor(private input: SimInput, private model: SeasonModel, seed: number | string) {
    this.rng = { rngState: seedFrom(seed) };
    this.players = [];
    this.teams = input.teams.map(t => {
      const fill = standIns(t.id, t.squad);
      const players = [...t.squad, ...fill].map(e => {
        const p = profileFor(e, t.id, model.stats[e.playerId]);
        if (fill.includes(e)) p.stand = true;
        p.idx = this.players.length; this.players.push(p); return p;
      });
      return { id: t.id, players, venue: model.venues.find(v => v.home === t.id) ?? model.venues[0]! };
    });
    this.fixtures = makeFixtures(model, this.teams.map(t => t.id));
    const n = this.players.length;
    this.stats = makeStats(n);
    this.tot = { runs: new Float64Array(n), balls: new Float64Array(n), wkts: new Float64Array(n), conceded: new Float64Array(n), bowled: new Float64Array(n), matches: new Float64Array(n), orange: new Float64Array(n), purple: new Float64Array(n) };
    const zero = () => new Map(this.teams.map(t => [t.id, 0]));
    this.title = zero(); this.final = zero(); this.playoffs = zero(); this.top2 = zero(); this.points = zero(); this.nrr = zero();
    this.pos = new Map(this.teams.map(t => [t.id, new Array(this.teams.length).fill(0)]));
  }

  get done() { return this.n; }

  run(count: number): void {
    for (let i = 0; i < count; i++) this.one();
  }

  private one(): void {
    const rng = this.rng;
    const s = this.stats;
    for (const a of Object.values(s)) (a as Float64Array).fill(0);
    const nP = this.players.length;
    const outUntil = new Int16Array(nP); // unavailable until the team's match number reaches this
    const arrives = new Int16Array(nP); // first team match he can play
    const leaves = new Int16Array(nP).fill(99); // he's gone from this team match on
    const matches = new Float64Array(nP);
    for (const p of this.players) {
      if (!p.overseas) continue;
      const r = next(rng);
      if (r < 0.06) arrives[p.idx] = 2;
      else if (r < 0.16) leaves[p.idx] = 11; // national duty: misses the last three league games and the playoffs
    }
    const played = new Map(this.teams.map(t => [t.id, 0]));
    const row = new Map<TeamId, TableRow & { rf: number; bf: number; ra: number; bb: number }>(
      this.teams.map(t => [t.id, { id: t.id, played: 0, won: 0, lost: 0, nr: 0, points: 0, nrr: 0, rf: 0, bf: 0, ra: 0, bb: 0 }]),
    );
    const ctx = new Map(this.teams.map(t => [t.id, t]));

    const side = (t: TeamCtx): Side => {
      const k = played.get(t.id)!;
      const avail = t.players.filter(p => outUntil[p.idx]! <= k && arrives[p.idx]! <= k && leaves[p.idx]! > k);
      return pickSide(t.id, avail.length >= 11 ? avail : t.players, this.model.impactPlayer, this.input.overseasXI ?? 4);
    };
    const afterMatch = (sd: Side, team: TeamId) => {
      const k = played.get(team)!;
      const seen = new Set<SimPlayer>([...sd.batting, ...sd.bowlers.filter(b => b.bowl >= 0.3)]);
      for (const p of seen) {
        matches[p.idx]!++;
        const r = next(rng);
        if (r < 0.0015) outUntil[p.idx] = 99; // out for the season
        else if (r < 0.013) outUntil[p.idx] = k + 2 + Math.floor(next(rng) * 3);
      }
      played.set(team, k + 1);
    };
    const play = (h: TeamCtx, a: TeamCtx, v: Venue, knockout: boolean): MatchResult => {
      const hs = side(h), as = side(a);
      let r = playMatch(rng, hs, as, v, s, { knockout });
      if (knockout && r.winner === null) r = playMatch(rng, hs, as, v, s, { knockout }); // reserve day
      afterMatch(hs, h.id); afterMatch(as, a.id);
      if (r.inn1.balls && r.overs === 20) { this.firstInnings.sum += r.inn1.runs; this.firstInnings.wk += r.inn1.wkts; this.firstInnings.n++; }
      return r;
    };

    for (const f of this.fixtures) {
      const r = play(ctx.get(f.home)!, ctx.get(f.away)!, f.venue, false);
      this.onMatch?.(r, null);
      const a = row.get(r.first)!, b = row.get(r.second)!;
      a.played++; b.played++;
      if (r.winner === null) { a.nr++; b.nr++; a.points++; b.points++; continue; }
      const w = row.get(r.winner)!, l = r.winner === r.first ? b : a;
      w.won++; w.points += 2; l.lost++;
      // net run rate: all out counts as the full quota of overs
      const i2 = r.inn2!;
      const fb = r.inn1.wkts >= 10 ? r.inn1.quota : r.inn1.balls;
      const sb = i2.wkts >= 10 ? i2.quota : i2.balls;
      const firstBalls = r.method === 'dls' ? sb : fb;
      a.rf += r.nrrFirstRuns; a.bf += firstBalls; b.ra += r.nrrFirstRuns; b.bb += firstBalls;
      b.rf += i2.runs; b.bf += sb; a.ra += i2.runs; a.bb += sb;
    }
    const table = [...row.values()];
    for (const t of table) t.nrr = (t.bf ? (t.rf / t.bf) * 6 : 0) - (t.bb ? (t.ra / t.bb) * 6 : 0);
    const tiebreak = new Map(table.map(t => [t.id, next(rng)]));
    table.sort((x, y) => y.points - x.points || y.nrr - x.nrr || tiebreak.get(x.id)! - tiebreak.get(y.id)!);

    // playoffs: the higher seed goes through if a knockout is washed out twice
    const venue = (id: string) => this.model.venues.find(v => v.id === id)!;
    const P = this.model.playoffs;
    const seed = (i: number) => ctx.get(table[i]!.id)!;
    const ko = (x: TeamCtx, y: TeamCtx, v: string) => { const r = play(x, y, venue(v), true); return { r, w: r.winner === null ? x.id : r.winner } as const; };
    let stages: { stage: string; r: ReturnType<typeof ko>['r']; w: TeamId }[];
    let fin: ReturnType<typeof ko>, finalists: [TeamId, TeamId];
    if ('semi1' in P) { // 2008-2010: 1st v 4th and 2nd v 3rd, winners meet in the final
      const s1 = ko(seed(0), seed(3), P.semi1);
      const s2 = ko(seed(1), seed(2), P.semi2);
      fin = ko(ctx.get(s1.w)!, ctx.get(s2.w)!, P.final);
      finalists = [s1.w, s2.w];
      stages = [{ stage: 'Semi-final 1', ...s1 }, { stage: 'Semi-final 2', ...s2 }];
    } else {
      const q1 = ko(seed(0), seed(1), P.q1);
      const el = ko(seed(2), seed(3), P.eliminator);
      const q1Loser = q1.w === seed(0).id ? seed(1) : seed(0);
      const q2 = ko(q1Loser, ctx.get(el.w)!, P.q2);
      fin = ko(ctx.get(q1.w)!, ctx.get(q2.w)!, P.final);
      finalists = [q1.w, q2.w];
      stages = [{ stage: 'Qualifier 1', ...q1 }, { stage: 'Eliminator', ...el }, { stage: 'Qualifier 2', ...q2 }];
    }
    stages.push({ stage: 'Final', ...fin });
    if (this.onMatch) for (const x of stages) this.onMatch(x.r, x.stage);
    const champ = fin.w;
    const runnerUp = fin.w === finalists[0] ? finalists[1] : finalists[0];

    // tallies
    table.forEach((t, i) => {
      this.pos.get(t.id)![i]!++;
      this.points.set(t.id, this.points.get(t.id)! + t.points);
      this.nrr.set(t.id, this.nrr.get(t.id)! + t.nrr);
      if (i < 4) this.playoffs.set(t.id, this.playoffs.get(t.id)! + 1);
      if (i < 2) this.top2.set(t.id, this.top2.get(t.id)! + 1);
    });
    this.title.set(champ, this.title.get(champ)! + 1);
    this.final.set(champ, this.final.get(champ)! + 1);
    this.final.set(runnerUp, this.final.get(runnerUp)! + 1);
    let topRuns = -1, topRunsIdx = 0, topWk = -1, topWkIdx = 0;
    for (let i = 0; i < nP; i++) {
      this.tot.runs[i]! += s.runs[i]!; this.tot.balls[i]! += s.balls[i]!; this.tot.wkts[i]! += s.wkts[i]!;
      this.tot.conceded[i]! += s.conceded[i]!; this.tot.bowled[i]! += s.bowled[i]!; this.tot.matches[i]! += matches[i]!;
      if (s.runs[i]! > topRuns) { topRuns = s.runs[i]!; topRunsIdx = i; }
      if (s.wkts[i]! > topWk || (s.wkts[i] === topWk && s.conceded[i]! < s.conceded[topWkIdx]!)) { topWk = s.wkts[i]!; topWkIdx = i; }
    }
    this.last = s;
    this.tot.orange[topRunsIdx]!++;
    this.tot.purple[topWkIdx]!++;

    if (!this.sample) {
      this.sample = {
        table: table.map(t => ({ id: t.id, played: t.played, won: t.won, lost: t.lost, nr: t.nr, points: t.points, nrr: Math.round(t.nrr * 1000) / 1000 })),
        playoffs: stages.map(s => ({ stage: s.stage, line: describe(s.r), winner: s.w })),
        champion: champ,
      };
    }
    this.n++;
  }

  private last: Stats | null = null;
  /** Every player's figures in the latest season played: [matches (all seasons so far), runs, balls, outs, wickets, conceded, bowled]. */
  figures(): Record<string, [number, number, number, number, number, number, number]> {
    const s = this.last, out: Record<string, [number, number, number, number, number, number, number]> = {};
    if (s) for (const p of this.players) if (!p.stand) out[p.id] = [this.tot.matches[p.idx]!, s.runs[p.idx]!, s.balls[p.idx]!, s.outs[p.idx]!, s.wkts[p.idx]!, s.conceded[p.idx]!, s.bowled[p.idx]!];
    return out;
  }

  summary(topPlayers = Infinity): SeasonSummary {
    const n = Math.max(1, this.n);
    const teams: TeamOdds[] = this.teams.map(t => ({
      id: t.id,
      title: this.title.get(t.id)! / n,
      final: this.final.get(t.id)! / n,
      playoffs: this.playoffs.get(t.id)! / n,
      top2: this.top2.get(t.id)! / n,
      avgPoints: this.points.get(t.id)! / n,
      avgNrr: this.nrr.get(t.id)! / n,
      positions: this.pos.get(t.id)!.map(c => c / n),
    })).sort((a, b) => b.title - a.title || b.avgPoints - a.avgPoints);
    const T = this.tot;
    const players: PlayerLine[] = this.players.filter(p => !p.stand).map(p => {
      const i = p.idx;
      return {
        id: p.id, name: p.name, team: p.team, role: p.role,
        matches: T.matches[i]! / n,
        runs: T.runs[i]! / n,
        strikeRate: T.balls[i]! ? (100 * T.runs[i]!) / T.balls[i]! : 0,
        wickets: T.wkts[i]! / n,
        economy: T.bowled[i]! ? (6 * T.conceded[i]!) / T.bowled[i]! : 0,
        orangeCap: T.orange[i]! / n,
        purpleCap: T.purple[i]! / n,
        impact: (T.runs[i]! + 25 * T.wkts[i]!) / n,
      };
    }).sort((a, b) => b.impact - a.impact).slice(0, topPlayers);
    return {
      season: this.model.season,
      runs: this.n,
      teams,
      players,
      sample: this.sample,
      avgFirstInnings: this.firstInnings.n ? this.firstInnings.sum / this.firstInnings.n : 0,
      avgFirstInningsWkts: this.firstInnings.n ? this.firstInnings.wk / this.firstInnings.n : 0,
      notes: this.model.notes,
    };
  }
}

/** Convenience for scripts and tests: run everything at once. */
export function simulateSeasons(input: SimInput, model: SeasonModel, seed: number | string, runs: number): SeasonSummary {
  const sim = new SeasonSim(input, model, seed);
  sim.run(runs);
  return sim.summary();
}
