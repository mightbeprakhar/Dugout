// The game: everyone's teams, the locks, and the tables. Runs inside the Fantasy Durable Object; the feed tells
// it about fixtures and scores (sync), people's saves come in through save…(), and tick() does what the clock
// asks for. All times are the server's.

import type { Role } from '../engine/types';
import type { Me } from './accounts';
import { rank, sum, type Line, type Ranked } from './board';
import { FORM_MATCHES, creditsFor } from './credits';
import { POINTS, cardPoints } from './points';
import { SeasonGame } from './season';
import { AuctionGame } from './auction';
import { Leagues } from './leagues';
import { armband, matchTeamError, withBench, type MatchTeam, type Priced } from './squad';
import type { Store } from './store';
import { HOUR } from './time';
import type { Card, FantasyPlayer, Fixture, Mode } from './types';

/** A match opens for teams this long before it starts, once both sides are known. */
export const OPENS = 48 * HOUR;
/** Rows of a table or of locked teams kept together: 200 people cost one row read, not 200. */
const CHUNK = 200;

/** What a match has come to, for scoring teams: who took part and what each scored. */
export interface Result {
  status: Card['status'];
  at: number;
  /** Everyone who has taken part: in an XI or in as a sub. Empty until the XIs are out. */
  played: string[];
  pts: Record<string, number>;
  /** Corrected after the match, at. */
  fixed?: number;
}

export interface SyncMsg {
  fixtures?: Fixture[];
  /** Everyone signed or moved since the season's file. */
  players?: FantasyPlayer[];
  cards?: { card: Card; fixed?: number }[];
}

/** A locked team: who, then the team. */
export type Locked = { u: string } & MatchTeam;
export interface Scored { p: number; c: number; xi: string[]; swaps: { out: string; in: string }[]; double: string | null; half: string | null; by: Record<string, number> }

const OVER: Card['status'][] = ['done', 'final', 'void'];
export const isOver = (s: Card['status'] | undefined): boolean => !!s && OVER.includes(s);

/** What a match team has scored: the bench in for anyone who didn't play, captain double, vice-captain half as much again. */
export function scoreTeam(t: Omit<MatchTeam, 'at'>, r: Result | undefined, pool: Map<string, Priced>): Scored {
  const played = new Set(r?.played ?? []);
  // no XIs yet: nobody is out of the team
  const { xi, swaps } = played.size ? withBench(t, played, pool) : { xi: t.p, swaps: [] };
  const { double, half } = played.size ? armband(t, played) : { double: t.c, half: t.v };
  const by: Record<string, number> = {};
  let p = 0, c = 0;
  for (const id of xi) {
    const raw = r?.pts[id] ?? 0, x = id === double ? POINTS.captain : id === half ? POINTS.vice : 1;
    by[id] = raw * x;
    p += raw * x;
    if (id === double) c += raw * x;
  }
  return { p, c, xi, swaps, double, half, by };
}

/** The top of a table is public; anyone further down sees their own place too. */
const TOP = 100;
export interface PublicTable { n: number; rows: (Ranked & { name: string })[] }

/** Credits, side and form. */
export interface PublicPool { players: Record<string, { c: number; t: string; f?: number }> }

export interface GameOptions { store: Store; now: () => number; mode: Mode; players: FantasyPlayer[] }

export class GameCore {
  readonly s: Store;
  readonly now: () => number;
  players: Map<string, FantasyPlayer>;
  fixtures: Fixture[];
  results: Map<string, Result>;
  readonly season: SeasonGame;
  readonly leagues: Leagues;
  readonly auction: AuctionGame;
  private tables = new Map<string, { key: string; rows: Ranked[] }>();

  constructor(readonly o: GameOptions) {
    this.s = o.store;
    this.now = o.now;
    this.fixtures = this.s.get<Fixture[]>('fx') ?? [];
    this.players = this.roster(this.s.get<FantasyPlayer[]>('pl') ?? []);
    this.results = new Map(this.s.list<Result>('res:').map(([k, v]) => [k.slice(4), v]));
    this.season = new SeasonGame(this);
    this.leagues = new Leagues(this);
    this.auction = new AuctionGame(this);
  }
  private roster(changed: FantasyPlayer[]) { return new Map([...this.o.players, ...changed].map(p => [p.id, p])); }

  fixture(id: string): Fixture | undefined { return this.fixtures.find(f => f.id === id); }
  role(id: string): Role { return this.players.get(id)?.role ?? 'BAT'; }

  // ---------- from the feed ----------

  sync(m: SyncMsg): void {
    if (m.fixtures) { this.fixtures = m.fixtures; this.s.set('fx', m.fixtures); this.auction.retime(); }
    if (m.players) { this.players = this.roster(m.players); this.s.set('pl', m.players); }
    for (const { card, fixed } of m.cards ?? []) {
      const r: Result = { status: card.status, at: card.at, played: card.xi || card.innings.length ? card.players.filter(p => p.xi || p.sub).map(p => p.id) : [], pts: cardPoints(card, id => this.role(id)), ...(fixed ? { fixed } : {}) };
      this.results.set(card.match, r);
      this.s.set(`res:${card.match}`, r);
    }
    this.tick();
  }

  // ---------- the clock ----------

  /** Do what is due; returns when something is next. */
  tick(): number {
    const now = this.now();
    let next = Infinity;
    for (const f of this.fixtures) {
      if (now >= f.start) this.lock(f.id);
      else if (f.home && f.away) {
        if (now >= f.start - OPENS) { this.open(f); next = Math.min(next, f.start); } else next = Math.min(next, f.start - OPENS);
      }
    }
    for (const [id, r] of this.results) if (isOver(r.status)) this.settle(id, r);
    return Math.min(next, this.season.tick(), this.auction.tick());
  }

  // ---------- match contests ----------

  /** Each player's points in his last matches this season, oldest first. */
  form(id: string, before = Infinity): number[] {
    return this.fixtures.filter(f => f.start < before).flatMap(f => { const r = this.results.get(f.id); return r && isOver(r.status) && r.played.includes(id) ? [r.pts[id] ?? 0] : []; });
  }

  /** The match opens: prices are worked out now and don't move again. */
  private open(f: Fixture): void {
    const had = this.s.get<{ sides: string; credits: Record<string, number> }>(`cr:${f.id}`), sides = `${f.home}-${f.away}`;
    const date = f.start;
    const squad = [...this.players.values()].filter(p => (p.team === f.home || p.team === f.away) && (!p.joined || Date.parse(p.joined) <= date));
    if (had?.sides === sides && squad.every(p => had.credits[p.id] !== undefined)) return;
    const credits = { ...(had?.sides === sides ? had.credits : {}) };
    for (const p of squad) credits[p.id] ??= creditsFor(p.rating, this.form(p.id));
    this.s.set(`cr:${f.id}`, { sides, credits });
    this.pools.delete(f.id);
  }

  private pools = new Map<string, Map<string, Priced>>();
  /** Who can be picked for a match, and for how much. Null until it opens. */
  pool(match: string): Map<string, Priced> | null {
    const hit = this.pools.get(match);
    if (hit) return hit;
    const cr = this.s.get<{ sides: string; credits: Record<string, number> }>(`cr:${match}`), f = this.fixture(match);
    if (!cr || !f) return null;
    const m = new Map<string, Priced>(), sides = cr.sides.split('-');
    // the side he is on for this match: a player who moves later was still theirs here
    for (const [id, credits] of Object.entries(cr.credits)) { const p = this.players.get(id); if (p) m.set(id, { id, team: sides.includes(p.team) ? p.team : sides[0]!, role: p.role, credits }); }
    this.pools.set(match, m);
    return m;
  }

  /** The same for browsers, with each player's average over his last matches. */
  publicPool(match: string): PublicPool {
    const f = this.fixture(match), out: PublicPool = { players: {} };
    for (const [id, p] of this.pool(match) ?? []) { const form = this.form(id, f?.start).slice(-FORM_MATCHES); out.players[id] = { c: p.credits, t: p.team, ...(form.length ? { f: Math.round(form.reduce((a, b) => a + b, 0) / form.length) } : {}) }; }
    return out;
  }

  /** Whether teams can still be saved: open, and not one millisecond past the scheduled start. */
  editable(match: string): string | null {
    const f = this.fixture(match), now = this.now();
    if (!f) return 'No such match';
    if (now >= f.start || this.s.get(`lk:${match}`)) return 'Teams are locked: the match has started';
    if (!f.home || !f.away || now < f.start - OPENS) return 'This match isn’t open yet';
    return null;
  }

  saveMatchTeam(u: string, match: string, t: Omit<MatchTeam, 'at'>): string | null {
    const no = this.editable(match);
    if (no) return no;
    this.tick(); // the match may have opened this second
    return this.enter(u, match, t);
  }
  /** The save itself, checked again: for many at once, after one tick. */
  enter(u: string, match: string, t: Omit<MatchTeam, 'at'>): string | null {
    const no = this.editable(match);
    if (no) return no;
    const pool = this.pool(match);
    if (!pool) return 'This match isn’t open yet';
    const bad = matchTeamError(t, pool);
    if (bad) return bad;
    this.s.set(`t:${match}:${u}`, { p: t.p, b: t.b, c: t.c, v: t.v, at: this.now() } satisfies MatchTeam);
    return null;
  }

  matchTeam(u: string, match: string): MatchTeam | undefined { return this.s.get<MatchTeam>(`t:${match}:${u}`); }

  /** At the start, every team is copied into a few big rows. Scoring reads only those, so nothing saved later could count. */
  private lock(match: string): void {
    if (this.s.get(`lk:${match}`)) return;
    const pre = `t:${match}:`, f = this.fixture(match)!;
    const teams = this.s.list<MatchTeam>(pre).map(([k, t]) => ({ u: k.slice(pre.length), ...t })).filter(t => t.at < f.start);
    this.putChunks(`tf:${match}`, teams);
    this.s.set(`lk:${match}`, { at: this.now(), n: teams.length });
  }
  locked(match: string): Locked[] { return this.getChunks<Locked>(`tf:${match}`); }

  /** Everyone in a match contest, ranked. Empty until it locks. */
  matchTable(match: string): Ranked[] {
    const r = this.results.get(match), lk = this.s.get<{ n: number }>(`lk:${match}`), pool = this.pool(match);
    if (!lk || !pool) return [];
    return this.table(`m:${match}`, `${r?.status}:${r?.at}:${r?.fixed}`, () => rank(this.locked(match).map(t => { const x = scoreTeam(t, r, pool); return { u: t.u, p: x.p, c: x.c, at: t.at }; })));
  }

  // ---------- season tables ----------

  /**
   * A match is over: its points go into the season table. Corrected later, the old ones come out first. The
   * whole table is a few big rows, so this costs the same however long the season has been.
   */
  private settle(match: string, r: Result): void {
    const done = this.s.get<Record<string, string>>('settled') ?? {}, key = `${r.status === 'void' ? 'void' : r.at}:${r.fixed ?? 0}`;
    if (done[match] === key || !this.s.get(`lk:${match}`)) return;
    const now = r.status === 'void' ? [] : this.matchTable(match).map(({ rank: _, ...l }) => l);
    this.replaceIn('tot:match', `mr:${match}`, now);
    done[match] = key;
    this.s.set('settled', done);
  }

  /** Swap one part of a running total for a newer version of it. */
  replaceIn(total: string, part: string, now: Line[]): void {
    const was = this.getChunks<Line>(part);
    if (JSON.stringify(was) === JSON.stringify(now)) return;
    const minus = was.map(l => ({ ...l, p: -l.p, c: -l.c }));
    const all = sum([this.getChunks<Line>(total), minus, now]);
    this.putChunks(part, now);
    this.putChunks(total, all);
    this.tables.delete(total);
  }

  /** Per-match contests over the season: everything settled, and the matches being played now. */
  matchSeasonTable(): Ranked[] {
    const live = this.fixtures.filter(f => { const r = this.results.get(f.id); return r && r.status === 'live' && this.s.get(`lk:${f.id}`); });
    const key = `${JSON.stringify(this.s.get('settled') ?? {})}|${live.map(f => this.results.get(f.id)!.at).join()}`;
    return this.table('tot:match', key, () => rank(sum([this.getChunks<Line>('tot:match'), ...live.map(f => this.matchTable(f.id))])));
  }

  /** A table worked out once per state of the scores. */
  table(name: string, key: string, make: () => Ranked[]): Ranked[] {
    const hit = this.tables.get(name);
    if (hit?.key === key) return hit.rows;
    const rows = make();
    if (this.tables.size > 60) this.tables.clear();
    this.tables.set(name, { key, rows });
    return rows;
  }

  // ---------- what people see ----------

  /** Remember a name for the tables: only a changed one costs a write. */
  meet(me: Me): void { if (this.s.get<string>(`nm:${me.id}`) !== me.name) { this.s.set(`nm:${me.id}`, me.name); this.names.clear(); } }
  private names = new Map<string, string>();
  name(u: string): string { let n = this.names.get(u); if (n === undefined) this.names.set(u, (n = this.s.get<string>(`nm:${u}`) ?? 'Player')); return n; }

  /** A table by its public name: "match", "season", "auction", "m:m12" for one match, "w:3" for one gameweek. */
  tableOf(t: string): Ranked[] | null {
    if (t === 'match') return this.matchSeasonTable();
    if (t === 'season') return this.season.table();
    if (t === 'auction') return this.auction.everyone();
    if (/^m:m\d{1,3}$/.test(t)) return this.matchTable(t.slice(2));
    if (/^w:\d{1,2}$/.test(t)) return this.season.weekTable(Number(t.slice(2)));
    return null;
  }
  publicTable(t: string): PublicTable | null {
    const rows = this.tableOf(t);
    return rows && { n: rows.length, rows: rows.slice(0, TOP).map(r => ({ ...r, name: this.name(r.u) })) };
  }
  rankIn(t: string, u: string): { rank: number; p: number; n: number } | null {
    const rows = this.tableOf(t), r = rows?.find(x => x.u === u);
    return r ? { rank: r.rank, p: r.p, n: rows!.length } : null;
  }
  /** Someone's team for a match, once nobody can copy it. */
  lockedTeam(match: string, u: string): MatchTeam | null { return this.s.get(`lk:${match}`) ? this.locked(match).find(t => t.u === u) ?? null : null; }

  // ---------- two accounts made one ----------

  /**
   * Everything of `from` becomes `to`'s, wherever `to` has nothing of its own: a team for a match, the
   * season-long squad, a place in a league. Where both have one, `to` keeps his and the other goes. The tables
   * change with it. Doing it twice changes nothing.
   */
  move(from: string, to: string): void {
    if (from === to) return;
    this.tick();
    for (const f of this.fixtures) this.moveKey(`t:${f.id}:${from}`, `t:${f.id}:${to}`);
    this.moveRows(this.fixtures.map(f => [`tf:${f.id}`, `mr:${f.id}`]), 'tot:match', from, to);
    const own = this.s.get(`s:${to}`) !== undefined, weeks = this.season.weeks();
    this.moveKey(`s:${from}`, `s:${to}`);
    // a season-long squad is one thing: with two, the other's gameweeks don't count either
    this.moveRows(weeks.map(w => [`sf:${w.n}`, `sr:${w.n}`]), 'tot:season', from, own ? null : to);
    for (const code of this.leagues.codes(from)) this.auction.move(code, from, to);
    this.leagues.move(from, to);
    this.tables.clear();
  }
  private moveKey(from: string, to: string): void {
    const v = this.s.get(from);
    if (v === undefined) return;
    if (this.s.get(to) === undefined) this.s.set(to, v);
    this.s.del(from);
  }
  /** In each pair, the locked teams and then their points; then the total of all the points. */
  private moveRows(parts: [teams: string, points: string][], total: string, from: string, to: string | null): void {
    let any = false;
    const mine: Line[] = [];
    for (const [teams, points] of parts) {
      const has = to !== null && this.getChunks<{ u: string }>(teams).some(r => r.u === to), give = has ? null : to;
      for (const name of [teams, points]) if (this.mapChunks<{ u: string }>(name, r => (r.u !== from ? r : give ? { ...r, u: give } : null))) any = true;
      if (to) mine.push(...this.getChunks<Line>(points).filter(l => l.u === to));
    }
    if (!any) return;
    const rest = this.getChunks<Line>(total).filter(l => l.u !== from && (!to || l.u !== to));
    this.putChunks(total, [...rest, ...(to ? sum([mine]) : [])]);
  }
  /** Change or drop single rows of a big one, writing only the chunks they are in. */
  private mapChunks<T>(name: string, f: (x: T) => T | null): boolean {
    let any = false;
    for (let i = 0, n = this.s.get<number>(`${name}#n`) ?? 0; i < n; i++) {
      const was = this.s.get<T[]>(`${name}#${i}`) ?? [], now = was.flatMap(x => f(x) ?? []);
      if (now.length === was.length && now.every((x, j) => x === was[j])) continue;
      this.s.set(`${name}#${i}`, now);
      any = true;
    }
    return any;
  }

  // ---------- big rows ----------

  putChunks(name: string, rows: unknown[]): void {
    const n = Math.ceil(rows.length / CHUNK), was = this.s.get<number>(`${name}#n`) ?? 0;
    for (let i = 0; i < n; i++) this.s.set(`${name}#${i}`, rows.slice(i * CHUNK, (i + 1) * CHUNK));
    for (let i = n; i < was; i++) this.s.del(`${name}#${i}`);
    if (n !== was) this.s.set(`${name}#n`, n);
  }
  getChunks<T>(name: string): T[] {
    const out: T[] = [], n = this.s.get<number>(`${name}#n`) ?? 0;
    for (let i = 0; i < n; i++) out.push(...(this.s.get<T[]>(`${name}#${i}`) ?? []));
    return out;
  }
}
