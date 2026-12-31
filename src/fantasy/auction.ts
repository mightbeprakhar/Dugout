// Fantasy auction leagues. Four to ten friends buy squads of real IPL players in a Dugout auction room, then
// pick eleven of them for every gameweek. Between gameweeks they trade with each other and claim players nobody
// owns. Points are the same table as everywhere else.
//
// Whoever a club owns when a gameweek locks is who plays for it: a trade or a pickup later in the week counts
// from the next one.

import { CLUBS, LEAGUE_DEFAULTS, LEAGUE_OVERSEAS, LEAGUE_SQUAD_MIN, MAX_OWNERS, MIN_OWNERS, leagueSeason, type LeagueRules } from '../data/league';
import { byAward, rank, sum, type Line, type Ranked } from './board';
import { isOver, type GameCore } from './game';
import type { League } from './leagues';
import { GROUPS, LIMITS_XI, countRoles, groupOf } from './squad';
import { elevenError, pickEleven, scoreSide, squadOf, type Eleven, type LockedSide, type Week } from './season';
import { DAY, istDate, istTime } from './time';
import type { FantasyPlayer } from './types';
import { leagueRules } from '../data/leagueAuction';

/** Claims on unowned players are settled at this time every day, before the first match. */
export const WAIVER_TIME = '11:00';
/** How long the host has to stop a trade both owners have agreed. */
export const VETO = DAY;
export const TRADE_MAX = 3, CLAIMS_MAX = 10;
const OPEN_TRADES = 10, KEEP_LOG = 60, KEEP_TRADES = 40;
/** Clubs a practice league is filled up to, so one person can try it. */
const PRACTICE_CLUBS = 6;

export type Stage = 'lobby' | 'auction' | 'season';
export interface Owned { id: string; /** What he cost at the auction; none for a pickup. */ lakh?: number; via?: 'trade' | 'claim' }
export type TradeState = 'offered' | 'agreed' | 'done' | 'declined' | 'withdrawn' | 'vetoed' | 'off';
export interface Trade { id: number; from: string; to: string; give: string[]; get: string[]; at: number; state: TradeState; /** Agreed: when it goes through unless the host stops it. */ due?: number; why?: string }
export interface Claim { id: number; u: string; add: string; drop: string | null; at: number }
export interface LogLine { at: number; what: string }

export interface AuctionLeague {
  code: string;
  stage: Stage;
  rules: { squad: number; purseLakh: number };
  /** Each owner's club in the room, and the ticket that proves the seat is theirs. */
  clubs: Record<string, string>;
  tickets: Record<string, string>;
  room?: string;
  squads: Record<string, Owned[]>;
  /** The auction ended: gameweeks that lock after this count. */
  since: number;
  /** Who gets the first pick of the unowned players; whoever gets one goes to the back. */
  order: string[];
  trades: Trade[];
  claims: Claim[];
  nextId: number;
  /** When claims were last settled. */
  settled: number;
  log: LogLine[];
}
export type SavedEleven = Eleven & { at: number };

/** What the room is told: its rules, and who may sit where. */
export interface RoomSetup { room: string; season: number; league: LeagueRules & { code: string; mode: 'live' | 'practice' }; owners: { ticket: string; name: string; club: string; host?: true }[] }
export interface RoomResult { room: string; squads: Record<string, { id: string; lakh: number }[]> }

export interface Award { what: string; u: string; name: string; note: string }
export interface AuctionView {
  stage: Stage;
  rules: AuctionLeague['rules'];
  clubs: Record<string, string>;
  squads: Record<string, Owned[]>;
  since: number;
  order: string[];
  trades: Trade[];
  claims: Claim[];
  /** When claims are settled next. */
  waiver: number;
  log: LogLine[];
  weeks: { n: number; lock: number; locked: boolean; over: boolean }[];
  open: number | null;
  mine: Eleven | null;
  table: (Ranked & { name: string })[];
  names: Record<string, string>;
  won: Record<number, string[]>;
  awards: Award[];
}

const random = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
const shuffled = <T>(xs: T[]): T[] => xs.map(x => ({ x, k: crypto.getRandomValues(new Uint32Array(1))[0]! })).sort((a, b) => a.k - b.k).map(y => y.x);
const isBot = (u: string) => u.startsWith('bot:');

/** The next time claims are settled, after `at`. */
export function nextWaiver(at: number): number { const t = istTime(istDate(at), WAIVER_TIME); return t > at ? t : t + DAY; }

export class AuctionGame {
  constructor(private g: GameCore) {}
  private get s() { return this.g.s; }
  get(code: string): AuctionLeague | undefined { return this.s.get<AuctionLeague>(`al:${code}`); }

  /** When each league next needs the clock: one row, so a quiet league costs nothing. */
  private dues(): Record<string, number> { return this.s.get<Record<string, number>>('adue') ?? {}; }
  private put(a: AuctionLeague): void {
    if (a.log.length > KEEP_LOG) a.log = a.log.slice(-KEEP_LOG);
    const over = a.trades.filter(t => t.state !== 'offered' && t.state !== 'agreed');
    if (over.length > KEEP_TRADES) { const cut = new Set(over.slice(0, over.length - KEEP_TRADES)); a.trades = a.trades.filter(t => !cut.has(t)); }
    this.s.set(`al:${a.code}`, a);
    const due = this.dues(), at = this.dueOf(a);
    if ((due[a.code] ?? Infinity) !== at) { if (at === Infinity) delete due[a.code]; else due[a.code] = at; this.s.set('adue', due); }
  }
  private dueOf(a: AuctionLeague): number {
    if (a.stage !== 'season') return Infinity;
    const lock = this.weeks(a).find(w => !this.isLocked(a.code, w.n))?.lock ?? Infinity;
    return Math.min(lock, a.claims.length ? nextWaiver(a.settled) : Infinity, ...a.trades.filter(t => t.state === 'agreed').map(t => t.due!));
  }
  /** Fixtures have changed: gameweeks may lock at other times. */
  retime(): void {
    const due: Record<string, number> = {};
    for (const [, a] of this.s.list<AuctionLeague>('al:')) { const at = this.dueOf(a); if (at !== Infinity) due[a.code] = at; }
    if (JSON.stringify(due) !== JSON.stringify(this.dues())) this.s.set('adue', due);
  }

  // ---------- before the auction ----------

  start(l: League, rules: { squad?: number; purseLakh?: number }): void {
    const { squad, purseLakh } = leagueRules({ ...LEAGUE_DEFAULTS, ...rules });
    this.put({ code: l.code, stage: 'lobby', rules: { squad, purseLakh }, clubs: {}, tickets: {}, squads: {}, since: 0, order: [], trades: [], claims: [], nextId: 1, settled: 0, log: [] });
  }
  setRules(u: string, l: League, rules: { squad?: number; purseLakh?: number }): string | null {
    const a = this.get(l.code);
    if (!a || a.stage !== 'lobby') return 'The rules are fixed once the auction has been opened';
    if (l.host !== u) return 'Only the host can change the rules';
    const { squad, purseLakh } = leagueRules({ ...a.rules, ...rules });
    a.rules = { squad, purseLakh };
    this.put(a);
    return null;
  }
  close(code: string): void { this.s.del(`al:${code}`); const d = this.dues(); if (code in d) { delete d[code]; this.s.set('adue', d); } }

  /** The host opens the auction room (or a new one, if the first went wrong). Clubs are fixed from here. */
  open(u: string, l: League): RoomSetup | string {
    const a = this.get(l.code);
    if (!a) return 'This isn’t an auction league';
    if (l.host !== u) return 'Only the host can open the auction';
    if (a.stage === 'season') return 'This league’s auction is over';
    if (this.g.season.weeks().length && !this.g.season.open()) return 'The season is over';
    if (this.g.o.mode === 'practice') for (let i = 1; l.members.length < PRACTICE_CLUBS; i++) {
      const id = `bot:${l.code}:${i}`;
      if (l.members.includes(id)) continue;
      l.members.push(id);
      this.g.meet({ id, name: `Computer ${i}` });
    }
    if (l.members.length < MIN_OWNERS) return `An auction needs at least ${MIN_OWNERS} owners: share the code`;
    if (l.members.length > MAX_OWNERS) return `An auction has at most ${MAX_OWNERS} clubs`;
    this.g.leagues.put(l);
    a.stage = 'auction';
    a.room = [...crypto.getRandomValues(new Uint8Array(8))].map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[b % 24]).join('');
    a.clubs = Object.fromEntries(l.members.map((m, i) => [m, CLUBS[i]!.id]));
    a.tickets = Object.fromEntries(l.members.filter(m => !isBot(m)).map(m => [m, `t-${random(24)}`]));
    this.put(a);
    return {
      room: a.room, season: leagueSeason(this.g.o.mode === 'practice' ? 2026 : 2027),
      league: { code: l.code, mode: this.g.o.mode, clubs: Object.values(a.clubs), ...a.rules },
      owners: l.members.filter(m => !isBot(m)).map(m => ({ ticket: a.tickets[m]!, name: this.g.name(m), club: a.clubs[m]!, ...(m === l.host ? { host: true as const } : {}) })),
    };
  }
  /** An owner's way into the room, on whichever device he is signed in. */
  seat(u: string, code: string): { room: string; ticket: string } | null {
    const a = this.get(code);
    return a?.stage === 'auction' && a.room && a.tickets[u] ? { room: a.room, ticket: a.tickets[u] } : null;
  }

  /** The room has finished: its squads are the league's. */
  auctioned(code: string, r: RoomResult): string | null {
    const a = this.get(code);
    if (!a || a.stage !== 'auction' || a.room !== r.room) return 'Not this league’s room';
    const taken = new Set<string>();
    for (const [u, club] of Object.entries(a.clubs)) a.squads[u] = (r.squads[club] ?? []).filter(p => this.g.players.has(p.id) && !taken.has(p.id) && taken.add(p.id)).map(p => ({ id: p.id, lakh: p.lakh }));
    for (const u of Object.keys(a.clubs)) this.topUp(a, u);
    a.stage = 'season';
    a.since = a.settled = this.g.now();
    a.order = shuffled(Object.keys(a.clubs));
    a.tickets = {};
    this.note(a, 'The auction is done');
    this.put(a);
    return null;
  }

  /**
   * Someone who passed on nearly everything still needs a team: the squad is made up to the minimum with the
   * lowest-rated of the unsold, whoever can field an eleven first.
   */
  private topUp(a: AuctionLeague, u: string): void {
    const mine = a.squads[u]!, had = mine.length, free = this.free(a).filter(p => !p.joined).sort((x, y) => x.rating - y.rating || (x.id < y.id ? -1 : 1));
    while (mine.length < LEAGUE_SQUAD_MIN) {
      const ps = mine.map(p => this.g.players.get(p.id)!), n = countRoles(ps), short = GROUPS.find(g => n[g] < LIMITS_XI[g][0]), full = ps.filter(p => p.os).length >= LEAGUE_OVERSEAS;
      const i = free.findIndex(p => (!short || groupOf(p.role) === short) && !(p.os && full));
      if (i < 0) break;
      mine.push({ id: free.splice(i, 1)[0]!.id, via: 'claim' });
    }
    if (mine.length > had) this.note(a, `${this.g.name(u)} left the auction with ${had} ${had === 1 ? 'player' : 'players'}, so ${mine.length - had} unsold ${mine.length - had === 1 ? 'one was' : 'ones were'} added`);
  }

  // ---------- squads and elevens ----------

  private note(a: AuctionLeague, what: string): void { a.log.push({ at: this.g.now(), what }); }
  private names(ids: string[]): string { return ids.map(id => this.g.players.get(id)?.name ?? id).join(', '); }
  private ownerOf(a: AuctionLeague, id: string): string | undefined { return Object.keys(a.squads).find(u => a.squads[u]!.some(p => p.id === id)); }
  /** The gameweeks this league plays: those that lock after its auction. */
  weeks(a: AuctionLeague): Week[] { return a.stage === 'season' ? this.g.season.weeks().filter(w => w.lock > a.since) : []; }
  private isLocked(code: string, n: number): boolean { return !!this.s.get(`af:${code}:${n}`); }

  /** The eleven a club would play now: as it was picked, mended where the squad has changed since. */
  eleven(a: AuctionLeague, u: string): SavedEleven {
    const squad = (a.squads[u] ?? []).flatMap(p => this.g.players.get(p.id) ?? []), ids = new Set(squad.map(p => p.id));
    const had = this.s.get<SavedEleven>(`ae:${a.code}:${u}`), p = had?.p.filter(id => ids.has(id)) ?? [];
    const rest = (xi: string[]) => { const b = (had?.b ?? []).filter(id => ids.has(id) && !xi.includes(id)); return [...b, ...squad.filter(x => !xi.includes(x.id) && !b.includes(x.id)).sort((x, y) => y.rating - x.rating).map(x => x.id)]; };
    if (had && p.length === 11) return { p, b: rest(p), c: had.c, v: had.v, at: had.at };
    const e = pickEleven(squad, x => x.rating + (p.includes(x.id) ? 1000 : 0)), c = had && e.p.includes(had.c) ? had.c : e.p.find(id => id !== had?.v) ?? '', v = had && e.p.includes(had.v) ? had.v : e.p.find(id => id !== c) ?? '';
    return { p: e.p, b: rest(e.p), c, v, at: had?.at ?? this.g.now() };
  }
  saveEleven(u: string, code: string, t: Eleven): string | null {
    this.g.tick(); // a gameweek that has just locked is copied before anything here changes
    const a = this.get(code);
    if (!a || a.stage !== 'season' || !a.squads[u]) return 'You have no club in this league';
    if (!this.weeks(a).some(w => w.lock > this.g.now())) return 'The season is over';
    const own = new Set(a.squads[u].map(p => p.id)), all = squadOf(t);
    if (all.length !== own.size || new Set(all).size !== all.length || all.some(id => !own.has(id))) return 'Your squad has changed. Load it again';
    const have = countRoles(all.map(id => this.g.players.get(id)!)), bad = elevenError(t, this.g.players, have);
    if (bad) return bad;
    this.s.set(`ae:${code}:${u}`, { p: t.p, b: t.b, c: t.c, v: t.v, at: this.g.now() } satisfies SavedEleven);
    return null;
  }

  /** Why a squad isn't allowed after a move, or null. */
  private squadError(a: AuctionLeague, ids: string[], whose: string): string | null {
    if (ids.length > a.rules.squad) return `${whose} squad would have more than ${a.rules.squad} players`;
    if (ids.filter(id => this.g.players.get(id)?.os).length > LEAGUE_OVERSEAS) return `${whose} squad would have more than ${LEAGUE_OVERSEAS} overseas players`;
    return null;
  }

  // ---------- trades ----------

  offer(u: string, code: string, to: string, give: string[], get: string[]): string | null {
    const a = this.get(code);
    if (!a || a.stage !== 'season' || !a.squads[u]) return 'You have no club in this league';
    if (to === u || !a.squads[to]) return 'Pick an owner to trade with';
    if (!give.length || give.length !== get.length || give.length > TRADE_MAX || new Set([...give, ...get]).size !== give.length * 2) return `Trade one to ${TRADE_MAX} players for the same number`;
    if (a.trades.filter(t => t.from === u && t.state === 'offered').length >= OPEN_TRADES) return 'You have too many offers open. Withdraw one';
    const t: Trade = { id: a.nextId++, from: u, to, give, get, at: this.g.now(), state: 'offered' }, bad = this.tradeError(a, t);
    if (bad) return bad;
    a.trades.push(t);
    // a computer club never trades
    if (isBot(to)) { t.state = 'declined'; }
    this.put(a);
    return null;
  }
  private tradeError(a: AuctionLeague, t: Trade): string | null {
    const mine = a.squads[t.from]!.map(p => p.id), his = a.squads[t.to]!.map(p => p.id);
    const gone = t.give.find(id => !mine.includes(id)) ?? t.get.find(id => !his.includes(id));
    if (gone) return `${this.names([gone])} has moved on since`;
    const held = a.trades.find(x => x !== t && x.state === 'agreed' && [...x.give, ...x.get].some(id => t.give.includes(id) || t.get.includes(id)));
    if (held) return 'Someone in this trade is in another one that has been agreed';
    const swap = (own: string[], out: string[], into: string[]) => [...own.filter(id => !out.includes(id)), ...into];
    return this.squadError(a, swap(mine, t.give, t.get), `${this.g.name(t.from)}’s`) ?? this.squadError(a, swap(his, t.get, t.give), `${this.g.name(t.to)}’s`);
  }
  /** Answer a trade: the other owner accepts or declines, the first one withdraws, the host stops it or lets it through early. */
  trade(u: string, l: League, id: number, answer: 'accept' | 'decline' | 'withdraw' | 'veto' | 'approve'): string | null {
    this.g.tick(); // the 24 hours may have run out
    const a = this.get(l.code), t = a?.trades.find(x => x.id === id);
    if (!a || !t) return 'That trade is gone';
    const part = t.from === u || t.to === u;
    if (answer === 'accept' || answer === 'decline') {
      if (t.to !== u) return 'That offer isn’t to you';
      if (t.state !== 'offered') return 'That offer is closed';
      if (answer === 'decline') t.state = 'declined';
      else {
        const bad = this.tradeError(a, t);
        if (bad) return bad;
        t.state = 'agreed';
        t.due = this.g.now() + VETO;
        this.note(a, `${this.g.name(t.from)} and ${this.g.name(t.to)} agreed a trade: ${this.names(t.give)} for ${this.names(t.get)}`);
      }
    } else if (answer === 'withdraw') {
      if (t.from !== u) return 'That isn’t your offer';
      if (t.state !== 'offered') return 'It has been answered already';
      t.state = 'withdrawn';
    } else {
      if (l.host !== u) return 'Only the host can do that';
      if (t.state !== 'agreed') return 'Only an agreed trade can be stopped or let through';
      if (answer === 'approve') { if (part) return 'You are part of this trade, so it has to wait the 24 hours'; this.carry(a, t); }
      else { t.state = 'vetoed'; this.note(a, `The host stopped the trade between ${this.g.name(t.from)} and ${this.g.name(t.to)}`); }
    }
    this.put(a);
    return null;
  }
  private carry(a: AuctionLeague, t: Trade): void {
    const bad = this.tradeError(a, t);
    if (bad) { t.state = 'off'; t.why = bad; this.note(a, `A trade fell through: ${bad}`); return; }
    const from = a.squads[t.from]!, to = a.squads[t.to]!, moved = (xs: Owned[], ids: string[]) => xs.filter(p => ids.includes(p.id)).map(p => ({ ...p, via: 'trade' as const }));
    const give = moved(from, t.give), get = moved(to, t.get);
    a.squads[t.from] = [...from.filter(p => !t.give.includes(p.id)), ...get];
    a.squads[t.to] = [...to.filter(p => !t.get.includes(p.id)), ...give];
    t.state = 'done';
    this.note(a, `${this.g.name(t.from)} got ${this.names(t.get)}, ${this.g.name(t.to)} got ${this.names(t.give)}`);
  }

  // ---------- unowned players ----------

  claim(u: string, code: string, add: string, drop: string | null): string | null {
    const a = this.get(code);
    if (!a || a.stage !== 'season' || !a.squads[u]) return 'You have no club in this league';
    if (a.claims.filter(c => c.u === u).length >= CLAIMS_MAX) return `At most ${CLAIMS_MAX} claims at a time`;
    if (a.claims.some(c => c.u === u && c.add === add && c.drop === drop)) return 'You have made that claim already';
    const c: Claim = { id: a.nextId++, u, add, drop, at: this.g.now() }, bad = this.claimError(a, c);
    if (bad) return bad;
    if (!a.claims.length) a.settled = this.g.now(); // the next settling is the first after this
    a.claims.push(c);
    this.put(a);
    return null;
  }
  unclaim(u: string, code: string, id: number): string | null {
    const a = this.get(code);
    if (!a?.claims.some(c => c.id === id && c.u === u)) return 'That claim is gone';
    a.claims = a.claims.filter(c => c.id !== id);
    this.put(a);
    return null;
  }
  private claimError(a: AuctionLeague, c: Claim): string | null {
    const p = this.g.players.get(c.add);
    if (!p || (p.joined && Date.parse(p.joined) > this.g.now())) return 'He isn’t in an IPL squad';
    if (this.ownerOf(a, c.add)) return `${p.name} has an owner`;
    const own = a.squads[c.u]!.map(x => x.id);
    if (c.drop !== null) {
      if (!own.includes(c.drop)) return 'You don’t own the player you would let go';
      if (a.trades.some(t => t.state === 'agreed' && [...t.give, ...t.get].includes(c.drop!))) return `${this.names([c.drop])} is in an agreed trade`;
    } else if (own.length >= a.rules.squad) return 'Your squad is full: pick someone to let go';
    return this.squadError(a, [...own.filter(id => id !== c.drop), c.add], 'Your');
  }
  /** Settle the claims: whoever is first in the order gets his first claim that still stands, and goes to the back. */
  private settleClaims(a: AuctionLeague): void {
    const lost = new Set<number>();
    for (;;) {
      const u = a.order.find(x => a.claims.some(c => c.u === x && !lost.has(c.id) && (this.claimError(a, c) ? (lost.add(c.id), false) : true)));
      if (!u) break;
      const c = a.claims.find(x => x.u === u && !lost.has(x.id))!;
      a.squads[u] = [...a.squads[u]!.filter(p => p.id !== c.drop), { id: c.add, via: 'claim' }];
      a.claims = a.claims.filter(x => x !== c);
      a.order = [...a.order.filter(x => x !== u), u];
      this.note(a, `${this.g.name(u)} picked up ${this.names([c.add])}${c.drop ? ` and let ${this.names([c.drop])} go` : ''}`);
    }
    a.claims = [];
    a.settled = this.g.now();
  }

  // ---------- the clock ----------

  tick(): number {
    const now = this.g.now(), due = this.dues();
    for (const [code, at] of Object.entries(due)) if (at <= now) this.work(code);
    return Math.min(Infinity, ...Object.values(this.dues()));
  }
  /** Everything due in one league, in the order it was due. */
  private work(code: string): void {
    const a = this.get(code), now = this.g.now();
    if (!a) return this.close(code);
    for (let i = 0; i < 100; i++) {
      const w = this.weeks(a).find(x => !this.isLocked(code, x.n)), t = a.trades.filter(x => x.state === 'agreed').sort((x, y) => x.due! - y.due!)[0], c = a.claims.length ? nextWaiver(a.settled) : Infinity;
      const at = Math.min(w?.lock ?? Infinity, t?.due ?? Infinity, c);
      if (at > now) break;
      if (w && w.lock === at) this.lock(a, w);
      else if (t && t.due === at) this.carry(a, t);
      else this.settleClaims(a);
    }
    this.put(a);
  }
  private lock(a: AuctionLeague, w: Week): void {
    this.s.set(`af:${a.code}:${w.n}`, Object.keys(a.squads).map((u): LockedSide => { const { p, b, c, v, at } = this.eleven(a, u); return { u, p, b, c, v, at }; }));
  }

  // ---------- tables ----------

  sides(code: string, n: number): LockedSide[] { return this.s.get<LockedSide[]>(`af:${code}:${n}`) ?? []; }
  private weekOver(w: Week): boolean { return w.matches.every(m => isOver(this.g.results.get(m)?.status)); }
  weekTable(code: string, w: Week): Ranked[] {
    return this.g.table(`a:${code}:${w.n}`, this.g.season.key(w), () => {
      const sc = this.g.season.scores(w);
      return rank(this.sides(code, w.n).map((t): Line => { const x = scoreSide(t, sc, this.g.players, countRoles(squadOf(t).map(id => this.g.players.get(id)!))); return { u: t.u, p: x.p, c: x.c, at: t.at }; }));
    });
  }
  table(code: string): Ranked[] {
    const a = this.get(code);
    if (!a) return [];
    const none = Object.keys(a.squads).map((u): Line => ({ u, p: 0, c: 0, at: Infinity }));
    return rank(sum([none, ...this.weeks(a).filter(w => this.isLocked(code, w.n)).map(w => this.weekTable(code, w))]));
  }

  /** The public table: everyone with a club in any auction league, by their best one. Computer clubs aren't people. */
  everyone(): Ranked[] {
    const key = `${[...this.g.results].map(([m, r]) => `${m}${r.at}${r.fixed ?? ''}`).join()}|${JSON.stringify(this.dues())}`;
    return this.g.table('auction', key, () => {
      const best = new Map<string, Line>();
      for (const [, a] of this.s.list<AuctionLeague>('al:')) if (a.stage === 'season') for (const { rank: _, ...l } of this.table(a.code)) {
        const was = best.get(l.u);
        if (!isBot(l.u) && l.at !== Infinity && (!was || byAward(l, was) < 0)) best.set(l.u, l);
      }
      return rank([...best.values()]);
    });
  }

  /** What each finished gameweek and the season have been won with. */
  private awards(a: AuctionLeague, table: Ranked[]): { won: Record<number, string[]>; awards: Award[] } {
    const weeks = this.weeks(a), done = weeks.filter(w => this.isLocked(a.code, w.n) && this.weekOver(w)), won: Record<number, string[]> = {}, wins = new Map<string, number>();
    let best: { n: number; l: Line } | null = null;
    for (const w of done) {
      const top = this.weekTable(a.code, w)[0];
      if (!top || top.p <= 0) continue;
      won[w.n] = [top.u];
      wins.set(top.u, (wins.get(top.u) ?? 0) + 1);
      if (!best || byAward(top, best.l) < 0) best = { n: w.n, l: top };
    }
    if (!weeks.length || done.length !== weeks.length || !table.length) return { won, awards: [] };
    const by = (l: Line, what: string, note: string): Award => ({ what, u: l.u, name: this.g.name(l.u), note }), num = (n: number) => String(Math.round(n * 10) / 10);
    const most = table.slice().sort((x, y) => (wins.get(y.u) ?? 0) - (wins.get(x.u) ?? 0) || byAward(x, y))[0]!, cap = table.slice().sort((x, y) => y.c - x.c || byAward(x, y))[0]!;
    return { won, awards: [
      by(table[0]!, 'Champion', `${num(table[0]!.p)} points`),
      ...(table[1] ? [by(table[1], 'Runner-up', `${num(table[1].p)} points`)] : []),
      by(most, 'Most gameweeks won', `${wins.get(most.u) ?? 0} of ${done.length}`),
      ...(best ? [by(best.l, 'Best gameweek', `${num(best.l.p)} points in gameweek ${best.n}`)] : []),
      by(cap, 'Best captain picks', `${num(cap.c)} points from captains`),
    ] };
  }

  view(u: string, l: League): AuctionView | null {
    const a = this.get(l.code);
    if (!a) return null;
    const table = this.table(l.code), weeks = this.weeks(a).map(w => ({ n: w.n, lock: w.lock, locked: this.isLocked(l.code, w.n), over: this.weekOver(w) }));
    return {
      stage: a.stage, rules: a.rules, clubs: a.clubs, squads: a.squads, since: a.since, order: a.order,
      // an offer is between the two of them until it's agreed; claims are nobody else's business
      trades: a.trades.filter(t => t.from === u || t.to === u || t.due !== undefined), claims: a.claims.filter(c => c.u === u), waiver: nextWaiver(this.g.now()), log: a.log,
      weeks, open: weeks.find(w => !w.locked)?.n ?? null, mine: a.squads[u] ? (({ at: _, ...e }) => e)(this.eleven(a, u)) : null,
      table: table.map(r => ({ ...r, name: this.g.name(r.u) })), names: Object.fromEntries(l.members.map(m => [m, this.g.name(m)])), ...this.awards(a, table),
    };
  }
  /** Players nobody in the league owns. */
  free(a: AuctionLeague): FantasyPlayer[] { const own = new Set(Object.values(a.squads).flatMap(s => s.map(p => p.id))); return [...this.g.players.values()].filter(p => !own.has(p.id)); }

  /** One account becomes another: a device's club brought into an account. */
  move(code: string, from: string, to: string): void {
    const a = this.get(code);
    if (!a || a.squads[to] || a.clubs[to]) return; // he has a club here already: this one stays as it is
    const key = <T>(o: Record<string, T>) => { if (from in o && !(to in o)) { o[to] = o[from]!; delete o[from]; } }, who = (u: string) => (u === from ? to : u);
    key(a.clubs); key(a.tickets); key(a.squads);
    a.order = a.order.map(who);
    for (const t of a.trades) { t.from = who(t.from); t.to = who(t.to); }
    for (const c of a.claims) c.u = who(c.u);
    const e = this.s.get(`ae:${code}:${from}`);
    if (e) { this.s.set(`ae:${code}:${to}`, e); this.s.del(`ae:${code}:${from}`); }
    for (const [k, rows] of this.s.list<LockedSide[]>(`af:${code}:`)) this.s.set(k, rows.map(r => ({ ...r, u: who(r.u) })));
    this.put(a);
  }
}
