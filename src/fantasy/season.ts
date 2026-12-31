// The season-long game. Fifteen players on a hundred credits; eleven of them count in every match of a gameweek.
// A gameweek is seven days from the day of the first match, and locks when its first match is due to start.
//
// A person's row says which gameweek it was last saved for. Later weeks are worked out from it when they are
// needed (rollTo), so a week where nobody touches his team costs nothing to store.

import { sum, rank, type Line, type Ranked } from './board';
import type { GameCore, Result } from './game';
import { isOver } from './game';
import { POINTS } from './points';
import { GROUPS, GROUP_NAME, countRoles, roleError, roomFor, sideError, type Counts, type Group, type Priced } from './squad';
import { DAY, istDate, istTime } from './time';
import type { Fixture } from './types';
import rules from '../../data/fantasy/season.json';

export const SEASON = rules as typeof rules & { roles: Record<Group, [number, number]> };
export type Boost = 'wild' | 'triple' | 'hit';
export const BOOSTS: Boost[] = ['wild', 'triple', 'hit'];
export const BOOST_NAME: Record<Boost, string> = { wild: 'Wildcard', triple: 'Triple Captain', hit: 'Free Hit' };
const round = (n: number) => Math.round(n * 10) / 10;

/** A gameweek: its number, the matches in it, and when it locks. */
export interface Week { n: number; lock: number; matches: string[] }

/** The team as picked: eleven, a bench of four in order, captain and vice-captain. */
export interface Eleven { p: string[]; b: string[]; c: string; v: string }
export interface Side extends Eleven { bank: number }
export interface SeasonTeam extends Side {
  /** The gameweek it was saved for. */
  gw: number;
  /** The gameweek he joined in. */
  joined: number;
  /** What he had when the last gameweek locked: transfers are counted against it, and a Free Hit goes back to it. */
  base: Side | null;
  /** Transfers taken from the allowance in earlier weeks. */
  used: number;
  boost: Boost | null;
  /** When each booster was played. */
  boosts: Partial<Record<Boost, number>>;
  at: number;
}
export type LockedSide = { u: string } & Eleven & { t?: true; at: number };

export const squadOf = (t: Eleven): string[] => [...t.p, ...t.b];
export const moves = (t: Eleven, base: Eleven | null): number => { if (!base) return 0; const had = new Set(squadOf(base)); return squadOf(t).filter(id => !had.has(id)).length; };
/** What this week's transfers take from the allowance. */
export const cost = (t: Pick<SeasonTeam, 'boost' | 'base'> & Eleven): number => (t.boost === 'wild' || t.boost === 'hit' ? 0 : Math.max(0, moves(t, t.base) - SEASON.freePerWeek));

/** The season's allowance for someone who joins in gameweek `joined`: a week's share less for each week already played. */
export const allowance = (joined: number, weeks: number): number => Math.max(0, SEASON.allowance - Math.round((SEASON.allowance / Math.max(1, weeks)) * (joined - 1)));

export function weeksOf(fixtures: Fixture[]): Week[] {
  if (!fixtures.length) return [];
  const zero = istTime(istDate(Math.min(...fixtures.map(f => f.start))), '00:00'), by = new Map<number, Week>();
  for (const f of fixtures.slice().sort((a, b) => a.start - b.start)) {
    const n = Math.floor((f.start - zero) / (7 * DAY)) + 1, w = by.get(n);
    if (w) w.matches.push(f.id); else by.set(n, { n, lock: f.start, matches: [f.id] });
  }
  return [...by.values()].sort((a, b) => a.n - b.n);
}

/** The same team in a later gameweek, with nobody having touched it since. */
export function rollTo(t: SeasonTeam, gw: number): SeasonTeam {
  if (t.gw >= gw) return t;
  const now: Side = t.boost === 'hit' && t.base ? t.base : { p: t.p, b: t.b, c: t.c, v: t.v, bank: t.bank };
  return { ...t, ...now, base: now, used: t.used + cost(t), boosts: t.boost ? { ...t.boosts, [t.boost]: t.gw } : t.boosts, boost: null, gw };
}

export function squadRoles(ps: { role: Priced['role'] }[]): string | null {
  const n = countRoles(ps);
  for (const g of GROUPS) {
    const [min, max] = SEASON.roles[g];
    if (n[g] < min) return `A squad needs at least ${min} ${GROUP_NAME[g].toLowerCase()}`;
    if (n[g] > max) return `A squad has at most ${max} ${GROUP_NAME[g].toLowerCase()}`;
  }
  return null;
}

/** The eleven and the armbands of any squad, for this game and the auction one. */
export function elevenError(t: Eleven, pool: Map<string, { role: Priced['role'] }>, have?: Counts): string | null {
  if (t.p.length !== 11) return 'Pick eleven to play';
  const bad = roleError(t.p.map(id => pool.get(id)!), have);
  if (bad) return bad;
  if (t.c === t.v || !t.p.includes(t.c) || !t.p.includes(t.v)) return 'Pick a captain and a vice-captain from the eleven';
  return null;
}

/** A sensible eleven from a squad: the best by `worth` that the roles allow. */
export function pickEleven<T extends { id: string; role: Priced['role'] }>(squad: T[], worth: (p: T) => number): Eleven {
  const s = squad.slice().sort((a, b) => worth(b) - worth(a)), xi: T[] = [];
  for (const p of s) if (roomFor(xi, p.role)) xi.push(p);
  for (const p of s) if (xi.length < 11 && !xi.includes(p)) xi.push(p); // a squad short of a role still fields eleven
  xi.sort((a, b) => worth(b) - worth(a));
  return { p: xi.map(p => p.id), b: s.filter(p => !xi.includes(p)).map(p => p.id), c: xi[0]?.id ?? '', v: xi[1]?.id ?? '' };
}

// ---------- scoring a gameweek ----------

/** What each player did in the matches of a gameweek, and whether he can still play in it. */
export interface WeekScores { by: Map<string, number>; played: Set<string>; left: Set<string> }

export interface SideScore { p: number; c: number; xi: string[]; swaps: { out: string; in: string }[]; double: string | null; half: string | null }
/**
 * An eleven's gameweek: every point they scored in it, captain double (or triple), vice-captain half as much
 * again. Someone who played no match in the week, and has none left, is replaced from the bench.
 */
export function scoreSide(t: Eleven & { t?: true }, w: WeekScores, pool: Map<string, { role: Priced['role'] }>, have?: Counts): SideScore {
  const out = (id: string) => !w.played.has(id) && !w.left.has(id);
  const xi = t.p.slice(), swaps: SideScore['swaps'] = [], bench = t.b.filter(id => w.played.has(id) && pool.has(id));
  for (const id of t.p) {
    if (!out(id) || !bench.length) continue;
    const at = xi.indexOf(id), fits = (b: string) => { const next = xi.slice(); next[at] = b; return !roleError(next.flatMap(x => pool.get(x) ?? []), have); };
    const same = (b: string) => countRoles([pool.get(b)!])[groupKey(pool.get(id)?.role)] === 1;
    const by = bench.find(b => same(b) && fits(b)) ?? bench.find(fits);
    if (!by) continue;
    xi[at] = by; bench.splice(bench.indexOf(by), 1); swaps.push({ out: id, in: by });
  }
  const top = t.t ? SEASON.triple : POINTS.captain;
  const double = !out(t.c) ? t.c : !out(t.v) ? t.v : null, half = double === t.c && !out(t.v) ? t.v : null;
  let p = 0, c = 0;
  for (const id of xi) { const raw = w.by.get(id) ?? 0, x = id === double ? top : id === half ? POINTS.vice : 1; p += raw * x; if (id === double) c += raw * x; }
  return { p, c, xi, swaps, double, half };
}
const groupKey = (r: Priced['role'] | undefined): Group => (r === 'PACE' || r === 'SPIN' ? 'BOWL' : r ?? 'BAT');

// ---------- prices ----------

const PRICE = SEASON.price;
/** Where a price starts, from a player's rating. Wider than a match's: fifteen have to fit in the same hundred. */
export const firstPrice = (rating: number): number => round(PRICE.min + (PRICE.max - PRICE.min) * Math.max(0, Math.min(1, (rating - 50) / 43)) ** 2);
/** The points a match a price expects: about 20 from the cheapest, 65 from the dearest. */
const expected = (price: number) => 20 + ((price - PRICE.min) / (PRICE.max - PRICE.min)) * 45;
/** After a gameweek: up to 0.3 either way on his points in it, never more than 1.0 from where he started. */
export function nextPrice(price: number, first: number, points: number[]): number {
  if (!points.length) return price;
  const avg = points.reduce((a, b) => a + b, 0) / points.length;
  const by = Math.max(-PRICE.weekMax, Math.min(PRICE.weekMax, round((avg - expected(price)) / 100)));
  return round(Math.max(PRICE.min, Math.min(first + PRICE.seasonMax, Math.max(first - PRICE.seasonMax, price + by))));
}

// ---------- the game ----------

/** What a person sees of his season. */
export interface MySeason { team: SeasonTeam | null; gw: number | null; lock: number | null; allowance: number; used: number; rank: { rank: number; p: number; n: number } | null; week: { rank: number; p: number; n: number } | null }
export interface SeasonInfo { weeks: (Week & { locked: boolean })[]; /** The one open for changes. */ open: number | null; prices: Record<string, number>; moved: Record<string, number> }

interface Prices { first: Record<string, number>; now: Record<string, number>; /** Change in the last gameweek. */ last: Record<string, number>; done: number[] }

export class SeasonGame {
  constructor(private g: GameCore) {}
  private get s() { return this.g.s; }

  weeks(): Week[] { return weeksOf(this.g.fixtures); }
  private lastWeek(): number { return this.weeks().at(-1)?.n ?? 1; }
  week(n: number): Week | undefined { return this.weeks().find(w => w.n === n); }
  private isLocked(n: number): boolean { return !!this.s.get(`sl:${n}`); }
  /** The gameweek that can still be changed: the first one that hasn't locked. */
  open(): Week | null { const now = this.g.now(); return this.weeks().find(w => w.lock > now && !this.isLocked(w.n)) ?? null; }

  // ---------- prices ----------

  private book(): Prices {
    const p = this.s.get<Prices>('sp') ?? { first: {}, now: {}, last: {}, done: [] };
    let added = false;
    for (const x of this.g.players.values()) if (p.first[x.id] === undefined) { p.first[x.id] = p.now[x.id] = firstPrice(x.rating); added = true; }
    if (added) this.s.set('sp', p);
    return p;
  }
  prices(): Record<string, number> { return this.book().now; }
  pool(): Map<string, Priced> {
    const now = this.g.now(), price = this.prices();
    return new Map([...this.g.players.values()].filter(p => !p.joined || Date.parse(p.joined) <= now).map(p => [p.id, { id: p.id, team: p.team, role: p.role, credits: price[p.id]! }]));
  }
  /** Once every match of a gameweek is over, prices move, once. A later correction doesn't move them again. */
  private move(w: Week): void {
    const p = this.book();
    if (p.done.includes(w.n)) return;
    p.last = {};
    for (const id of Object.keys(p.now)) {
      const pts = w.matches.flatMap(m => { const r = this.g.results.get(m); return r && r.status !== 'void' && r.played.includes(id) ? [r.pts[id] ?? 0] : []; });
      const to = nextPrice(p.now[id]!, p.first[id]!, pts);
      if (to !== p.now[id]) { p.last[id] = round(to - p.now[id]!); p.now[id] = to; }
    }
    p.done.push(w.n);
    this.s.set('sp', p);
  }

  // ---------- teams ----------

  /** His team as it stands for the open gameweek. */
  team(u: string): SeasonTeam | undefined {
    const t = this.s.get<SeasonTeam>(`s:${u}`), w = this.open();
    return t && w ? rollTo(t, w.n) : t;
  }

  private error(t: Eleven, had: SeasonTeam | undefined, boost: Boost | null, w: Week, pool: Map<string, Priced>): string | Side {
    const all = squadOf(t);
    if (all.some(id => !pool.has(id))) return 'Someone in this squad isn’t in the IPL';
    if (new Set(all).size !== all.length) return 'A player is in the squad twice';
    if (all.length !== SEASON.squad || t.p.length !== 11) return `Pick ${SEASON.squad} players`;
    const ps = all.map(id => pool.get(id)!), bad = squadRoles(ps) ?? sideError(ps, SEASON.side) ?? elevenError(t, pool);
    if (bad) return bad;
    if (boost && had?.boosts[boost] !== undefined) return `You have used your ${BOOST_NAME[boost]}`;
    const base = had?.base ?? null;
    if (boost && boost !== 'triple' && !base) return `${BOOST_NAME[boost]} is for later: your first squad can change as often as you like`;
    const from = new Set(base ? squadOf(base) : []), to = new Set(all), price = (id: string) => pool.get(id)?.credits ?? this.prices()[id] ?? 0;
    const bank = round((base ? base.bank : SEASON.budget) + [...from].filter(id => !to.has(id)).reduce((n, id) => n + price(id), 0) - all.filter(id => !from.has(id)).reduce((n, id) => n + price(id), 0));
    if (bank < 0) return `Over budget by ${(-bank).toFixed(1)} credits`;
    const spend = cost({ ...t, boost, base }), left = allowance(had?.joined ?? w.n, this.lastWeek()) - (had?.used ?? 0);
    if (spend > left) return `That takes ${spend} transfers from your season allowance, and you have ${left} left`;
    return { p: t.p, b: t.b, c: t.c, v: t.v, bank };
  }

  save(u: string, t: Eleven, boost: Boost | null): string | null {
    this.g.tick(); // a gameweek that has just locked is copied before anything here changes
    return this.enter(u, t, boost);
  }
  /** The save itself: for many at once, after one tick. */
  enter(u: string, t: Eleven, boost: Boost | null): string | null {
    const w = this.open();
    if (!w) return 'The season is over';
    const had = this.team(u), side = this.error(t, had, boost, w, this.pool());
    if (typeof side === 'string') return side;
    this.s.set(`s:${u}`, { ...side, gw: w.n, joined: had?.joined ?? w.n, base: had?.base ?? null, used: had?.used ?? 0, boost, boosts: had?.boosts ?? {}, at: this.g.now() } satisfies SeasonTeam);
    return null;
  }

  mine(u: string): MySeason {
    const w = this.open(), team = this.team(u) ?? null, last = this.weeks().filter(x => this.isLocked(x.n)).at(-1), n = this.lastWeek();
    return { team, gw: w?.n ?? null, lock: w?.lock ?? null, allowance: allowance(team?.joined ?? w?.n ?? 1, n), used: team ? team.used + (w ? cost(team) : 0) : 0, rank: this.g.rankIn('season', u), week: last ? this.g.rankIn(`w:${last.n}`, u) : null };
  }

  // ---------- the clock ----------

  /** Lock what is due and keep the totals right; returns when the next gameweek locks. */
  tick(): number {
    const now = this.g.now();
    for (const w of this.weeks()) {
      if (now < w.lock) continue;
      this.lock(w);
      if (this.isLocked(w.n)) this.settle(w);
    }
    return this.open()?.lock ?? Infinity;
  }
  private lock(w: Week): void {
    if (this.isLocked(w.n)) return;
    const rows: LockedSide[] = this.s.list<SeasonTeam>('s:').filter(([, t]) => t.gw <= w.n && t.at < w.lock).map(([k, t]) => { const x = rollTo(t, w.n); return { u: k.slice(2), p: x.p, b: x.b, c: x.c, v: x.v, at: x.at, ...(x.boost === 'triple' ? { t: true as const } : {}) }; });
    this.g.putChunks(`sf:${w.n}`, rows);
    this.s.set(`sl:${w.n}`, { at: this.g.now(), n: rows.length });
  }

  scores(w: Week): WeekScores {
    const by = new Map<string, number>(), played = new Set<string>(), left = new Set<string>(), sides = new Set<string | null>();
    for (const m of w.matches) {
      const r: Result | undefined = this.g.results.get(m), f = this.g.fixture(m)!;
      if (!r || !isOver(r.status)) { sides.add(f.home); sides.add(f.away); if (!f.home || !f.away) sides.add('?'); }
      if (r && r.status !== 'void') for (const id of r.played) { played.add(id); by.set(id, (by.get(id) ?? 0) + (r.pts[id] ?? 0)); }
    }
    for (const p of this.g.players.values()) if (sides.has(p.team) || sides.has('?')) left.add(p.id);
    return { by, played, left };
  }
  /** Changes whenever a score in this gameweek does. */
  key(w: Week): string { return w.matches.map(m => { const r = this.g.results.get(m); return r ? `${r.status}${r.status === 'void' ? '' : r.at}.${r.fixed ?? ''}` : ''; }).join('|'); }

  lockedSides(n: number): LockedSide[] { return this.g.getChunks<LockedSide>(`sf:${n}`); }
  /** A gameweek's table, live while it is played. */
  weekTable(n: number): Ranked[] {
    const w = this.week(n);
    if (!w || !this.isLocked(n)) return [];
    return this.g.table(`w:${n}`, this.key(w), () => { const sc = this.scores(w); return rank(this.lockedSides(n).map((t): Line => { const x = scoreSide(t, sc, this.g.players); return { u: t.u, p: x.p, c: x.c, at: t.at }; })); });
  }
  private settle(w: Week): void {
    // only finished matches are kept in the total; one being played is added when the table is read
    const done = this.s.get<Record<string, string>>('ssettled') ?? {}, over = w.matches.every(m => isOver(this.g.results.get(m)?.status)), key = this.key(w);
    if (!over || done[w.n] === key) return;
    this.g.replaceIn('tot:season', `sr:${w.n}`, this.weekTable(w.n).map(({ rank: _, ...l }) => l));
    done[w.n] = key;
    this.s.set('ssettled', done);
    this.move(w);
  }
  table(): Ranked[] {
    const done = this.s.get<Record<string, string>>('ssettled') ?? {}, live = this.weeks().filter(w => this.isLocked(w.n) && done[w.n] === undefined);
    return this.g.table('tot:season', `${JSON.stringify(done)}#${live.map(w => this.key(w)).join('#')}`, () => rank(sum([this.g.getChunks<Line>('tot:season'), ...live.map(w => this.weekTable(w.n))])));
  }

  // ---------- what anyone can read ----------

  info(): SeasonInfo {
    const b = this.book();
    return { weeks: this.weeks().map(w => ({ ...w, locked: this.isLocked(w.n) })), open: this.open()?.n ?? null, prices: b.now, moved: b.last };
  }
  /** Every player's points in each match of a gameweek. */
  weekPoints(n: number): { matches: Record<string, Record<string, number>>; left: string[] } {
    const w = this.week(n);
    if (!w) return { matches: {}, left: [] };
    return { matches: Object.fromEntries(w.matches.flatMap(m => { const r = this.g.results.get(m); return r && r.status !== 'void' && r.played.length ? [[m, Object.fromEntries(r.played.map(id => [id, r.pts[id] ?? 0]))]] : []; })), left: [...this.scores(w).left] };
  }
  lockedTeam(n: number, u: string): LockedSide | null { return this.isLocked(n) ? this.lockedSides(n).find(t => t.u === u) ?? null : null; }
}
