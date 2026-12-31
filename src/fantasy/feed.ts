// The feed: fixtures and every match's Card, from the live API while it is on, then Cricsheet, or an admin's
// hand. Runs inside the Feed Durable Object, and as it is in the tests and the practice season: the clock,
// the storage and both sources are passed in. tick() does whatever is due and says when to call it again.

import { LIMITS, PLANS, affords, believe, due, failed, newDay, pollGap, spend, today, type Call, type CallKind, type Day, type Limit, type Plan, type PlanMatch } from './budget';
import { dataOf, labelOf, parseSchedule, parseScorecard, parseXI, type LiveSource, type Scheduled } from './cricketdata';
import { fromCricsheet, type CricsheetMatch } from './cricsheet';
import type { FinalSource } from './finals';
import { cardPoints } from './points';
import type { Role } from '../engine/types';
import { Register } from './names';
import type { Store } from './store';
import { teamId } from './teams';
import { DAY, HOUR, MIN, istDate, istTime, utcDay } from './time';
import type { Card, CardPlayer, FantasyPlayer, Fixture, NameGap } from './types';

export interface FeedSettings {
  /** CricketData's plan: how many calls a day. */
  limit: Limit;
  /** What a squads or scorecard call costs, when it isn't what the plan says. */
  cost?: number;
  /** CricketData's id for the season. */
  series: string;
}

/**
 * A match's card, and the one it replaced when Cricsheet or an admin corrected it. `fixed` and `changes` are there
 * only when that changed someone's points: the match then says "Points corrected after the match".
 */
export interface Kept { card: Card; was?: Card; fixed?: number; changes?: PointsChange[] }
export interface PointsChange { id: string; was: number; now: number }

export interface CallLog { at: number; kind: CallKind | 'cricsheet'; match?: string; cost: number; ok: boolean; retry?: true; note?: string }
export interface EditLog { at: number; what: string; match?: string; before?: unknown; after?: unknown }

export interface FeedOptions {
  store: Store;
  now: () => number;
  /** The season's players (data/fantasy/players-<year>.json). */
  players: FantasyPlayer[];
  /** Null while the live API is off. */
  live: LiveSource | null;
  final: FinalSource;
  /** Something people see has changed. */
  onChange?: (what: { fixtures?: true; players?: true; match?: string }) => void;
}

const CHECK_IDLE = DAY, CHECK_MATCH = 3 * HOUR, CHECK_RETRY = HOUR;
/** A match is over by now, whatever the sources say; Cricsheet is asked more often from here. */
const OVER_BY = 5 * HOUR;
const LOG_KEEP = 400;

export class FeedCore {
  readonly reg: Register;
  settings: FeedSettings;
  fixtures: Fixture[];
  private s: Store;
  private busy = false;

  constructor(private o: FeedOptions) {
    this.s = o.store;
    this.settings = this.s.get<FeedSettings>('settings') ?? { limit: 100, series: '' };
    this.fixtures = this.s.get<Fixture[]>('fixtures') ?? [];
    this.reg = new Register([...o.players.map(p => ({ ...p })), ...(this.s.get<FantasyPlayer[]>('added') ?? [])], this.s.get('links'), this.s.get<NameGap[]>('gaps'));
    for (const [id, to] of Object.entries(this.s.get<Record<string, string>>('moved') ?? {})) { const p = this.reg.players.find(x => x.id === id); if (p) p.team = to; }
  }

  get plan(): Plan {
    const p = PLANS[this.settings.limit], c = this.settings.cost;
    return c ? { ...p, cost: { ...p.cost, squads: c, scorecard: c } } : p;
  }
  get liveOn(): boolean { return !!this.o.live; }
  fixture(id: string): Fixture | undefined { return this.fixtures.find(f => f.id === id); }
  kept(id: string): Kept | undefined { return this.s.get<Kept>(`card:${id}`); }
  cards(): Record<string, Kept> { return Object.fromEntries(this.s.list<Kept>('card:').map(([k, v]) => [k.slice(5), v])); }

  /** Players signed or moved since the season's file was made. */
  changedPlayers(): FantasyPlayer[] { const base = new Map(this.o.players.map(p => [p.id, p.team])); return this.reg.players.filter(p => base.get(p.id) !== p.team); }

  private day(): Day {
    const d = this.s.get<Day>('day');
    return d && d.day === utcDay(this.o.now()) ? d : newDay(this.o.now());
  }
  private planned(): PlanMatch[] {
    return this.fixtures.filter(f => f.cd && f.home && f.away).map(f => { const c = this.kept(f.id)?.card; return { id: f.id, start: f.start, xi: !!c?.xi, over: !!c && ['done', 'final', 'void'].includes(c.status) }; });
  }

  // ---------- the clock ----------

  /** Do what is due. Returns when to call it next. */
  async tick(): Promise<number> {
    if (this.busy) return this.o.now() + 5000; // a slow answer is still on its way
    this.busy = true;
    try {
      const next = this.o.live ? await this.liveCalls(this.o.live) : Infinity;
      const check = await this.checkFinals();
      if (this.reg.dirty) this.saveRegister();
      return Math.min(next, check);
    } finally { this.busy = false; }
  }

  private async liveCalls(live: LiveSource): Promise<number> {
    const { calls } = due(this.day(), this.plan, this.planned(), this.o.now());
    for (const c of calls) await this.call(live, c);
    return due(this.day(), this.plan, this.planned(), this.o.now()).next;
  }

  private async call(live: LiveSource, c: Call): Promise<void> {
    const d = this.day(), now = this.o.now(), plan = this.plan, fx = c.match ? this.fixture(c.match) : undefined;
    if (!affords(d, plan, c) || (c.kind !== 'schedule' && !fx?.cd) || (c.kind === 'schedule' && !this.settings.series)) {
      if (c.kind === 'schedule') { d.schedule = true; this.s.set('day', d); }
      return;
    }
    // counted and saved before it is made: a crash in between can only make us think we spent more than we did
    spend(d, plan, c, now);
    this.s.set('day', d);
    let ok = true, note = '';
    try {
      const { data, hits } = dataOf(await live.call(c.kind, c.kind === 'schedule' ? this.settings.series : fx!.cd!));
      believe(d, hits);
      if (c.kind === 'schedule') this.mergeSchedule(parseSchedule(data));
      else if (c.kind === 'squads') { const xi = parseXI(data, fx!, this.reg, now); note = xi ? 'XIs in' : 'not announced yet'; if (xi) this.putXI(fx!, xi); }
      else this.putCard(parseScorecard(data, fx!, this.reg, now, this.xiOf(fx!.id)));
    } catch (e) {
      ok = false; note = String((e as Error)?.message ?? e).slice(0, 200);
      failed(d, c, this.o.now());
    }
    this.s.set('day', d);
    this.log({ at: now, kind: c.kind, cost: plan.cost[c.kind], ok, ...(c.match ? { match: c.match } : {}), ...(c.retry ? { retry: true } : {}), ...(note ? { note } : {}) });
  }

  private log(l: CallLog): void {
    const day = utcDay(l.at), k = `calls:${day}`;
    this.s.set(k, [...(this.s.get<CallLog[]>(k) ?? []), l].slice(-LOG_KEEP * 10));
  }

  // ---------- Cricsheet ----------

  private async checkFinals(): Promise<number> {
    const now = this.o.now(), st = this.s.get<{ at: number; stamp: string | null; next: number }>('finals') ?? { at: 0, stamp: null, next: 0 };
    if (now < st.next) return st.next;
    try {
      const got = await this.o.final.recent(st.stamp);
      let n = 0;
      if (got) for (const [cs, m] of got.matches) if (this.putFinal(cs, m)) n++;
      st.stamp = got ? got.stamp : st.stamp;
      this.log({ at: now, kind: 'cricsheet', cost: 0, ok: true, note: got ? `${got.matches.length} IPL matches, ${n} new or changed` : 'nothing new' });
      st.next = now + this.checkGap(now);
    } catch (e) {
      this.log({ at: now, kind: 'cricsheet', cost: 0, ok: false, note: String((e as Error)?.message ?? e).slice(0, 200) });
      st.next = now + CHECK_RETRY;
    }
    st.at = now;
    this.s.set('finals', st);
    return st.next;
  }

  /** Every three hours on a match day or while a match waits for its ball-by-ball, else once a day. */
  private checkGap(now: number): number {
    const waiting = this.fixtures.some(f => f.start < now && now - f.start < 10 * DAY && !['final', 'void'].includes(this.kept(f.id)?.card.status ?? 'upcoming'));
    const near = this.fixtures.some(f => f.start > now && f.start - now < DAY);
    return waiting || near ? CHECK_MATCH : CHECK_IDLE;
  }

  /** One match from Cricsheet. True when it is new or changes the card we had. */
  putFinal(cs: string, m: CricsheetMatch): boolean {
    const sides = m.info.teams.map(t => teamId(t)), date = m.info.dates[0]!;
    const at = istTime(date, '19:30');
    const fx = this.fixtures.find(f => f.cs === cs)
      ?? this.fixtures.filter(f => !f.cs && sides.includes(f.home) && sides.includes(f.away) && Math.abs(f.start - at) < 3 * DAY).sort((a, b) => Math.abs(a.start - at) - Math.abs(b.start - at))[0];
    if (!fx || fx.start > this.o.now()) return false;
    if (fx.cs !== cs) { fx.cs = cs; this.saveFixtures(); }
    const card = fromCricsheet(m, fx.id, (id, name, team) => this.reg.match('cricsheet', id, name, team, this.o.now(), fx.id), this.o.now());
    const had = this.kept(fx.id);
    // an admin who corrected the final card by hand knows better than the file he corrected
    if (had?.card.source === 'manual' && had.was?.source === 'cricsheet') return false;
    if (had && same(had.card, card) && had.card.source === 'cricsheet') return false;
    this.putCard(card);
    return true;
  }

  // ---------- cards ----------

  private xiOf(id: string): CardPlayer[] | undefined { const c = this.kept(id)?.card; return c?.xi ? c.players : undefined; }

  private putXI(fx: Fixture, xi: CardPlayer[]): void {
    const c = this.kept(fx.id)?.card;
    if (c && c.source === 'manual') return;
    this.putCard({ innings: [], result: undefined, ...c, match: fx.id, source: 'live', at: this.o.now(), status: c && c.status !== 'upcoming' ? c.status : 'toss', players: merge(c?.players ?? [], xi), xi: true } as Card);
  }

  /**
   * A newer card. The live API never overwrites Cricsheet or an admin; Cricsheet and an admin replace what
   * there was, and the old card is kept beside the new one when the match had already been played.
   */
  putCard(card: Card): boolean {
    const had = this.kept(card.match);
    if (card.source === 'live' && had && had.card.source !== 'live') return false;
    const over = had && ['done', 'final', 'void'].includes(had.card.status);
    const next: Kept = { ...had, card };
    if (over && card.source !== 'live' && !same(had.card, card)) {
      // measured from the first result people saw, however many corrections it takes
      next.was = had.was ?? had.card;
      const changes = this.compare(next.was, card);
      delete next.fixed; delete next.changes;
      if (changes.length) { next.fixed = this.o.now(); next.changes = changes; }
    }
    this.s.set(`card:${card.match}`, next);
    this.o.onChange?.({ match: card.match });
    return true;
  }

  private compare(was: Card, now: Card): PointsChange[] {
    const a = cardPoints(was, this.role), b = cardPoints(now, this.role);
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].map(id => ({ id, was: a[id] ?? 0, now: b[id] ?? 0 })).filter(x => x.was !== x.now);
  }
  readonly role = (id: string): Role => this.reg.players.find(p => p.id === id)?.role ?? 'BAT';

  // ---------- fixtures ----------

  private mergeSchedule(list: Scheduled[]): void {
    let changed = false;
    for (const x of list) changed = this.mergeFixture(x) || changed;
    if (changed) this.saveFixtures();
  }

  /** Add a fixture or update the one it is: by the source's id, then its number, then the sides and the date. */
  private mergeFixture(x: Scheduled): boolean {
    const now = this.o.now();
    const had = this.fixtures.find(f => x.cd && f.cd === x.cd) ?? this.fixtures.find(f => x.no !== undefined && f.no === x.no)
      ?? this.fixtures.find(f => !f.cd && f.home === x.home && f.away === x.away && Math.abs(f.start - x.start) < 3 * DAY);
    if (!had) {
      const no = x.no ?? Math.max(0, ...this.fixtures.map(f => f.no)) + 1;
      this.fixtures.push({ id: `m${no}`, no, label: x.no ? x.label : `Match ${no}`, start: x.start, home: x.home, away: x.away, venue: x.venue, ...(x.cd ? { cd: x.cd } : {}) });
      return true;
    }
    const before = JSON.stringify(had);
    if (x.cd) had.cd = x.cd;
    // once teams are locked they stay locked, so a match that has started keeps its start and its sides
    if (had.start > now) { had.start = x.start; had.home = x.home ?? had.home; had.away = x.away ?? had.away; }
    if (x.venue) had.venue = x.venue;
    return JSON.stringify(had) !== before;
  }

  private saveFixtures(): void {
    this.fixtures.sort((a, b) => a.start - b.start || a.no - b.no);
    this.s.set('fixtures', this.fixtures);
    this.o.onChange?.({ fixtures: true });
  }
  private saveRegister(): void {
    this.s.set('links', this.reg.links());
    this.s.set('gaps', [...this.reg.gaps.values()]);
    this.reg.dirty = false;
  }

  // ---------- the admin page ----------

  private edited(e: Omit<EditLog, 'at'>): void { const at = this.o.now(); this.s.set(`edit:${String(at).padStart(15, '0')}:${this.s.list('edit:').length}`, { at, ...e } satisfies EditLog); }

  status() {
    const now = this.o.now(), d = this.day(), plan = this.plan, matches = this.planned();
    const gap = this.o.live ? pollGap(d, plan, matches, now) : Infinity;
    return {
      now, live: this.liveOn, settings: this.settings, plan, day: d,
      today: today(matches, now).map(m => m.id), gap: Number.isFinite(gap) ? gap : null,
      finals: this.s.get<{ at: number; next: number }>('finals') ?? null,
      calls: (this.s.get<CallLog[]>(`calls:${utcDay(now)}`) ?? []).slice(-60).reverse(),
      gaps: [...this.reg.gaps.values()], unmapped: this.reg.players.filter(p => !p.cs && !this.hasLink(p.id)).map(p => ({ id: p.id, name: p.name, team: p.team })),
      edits: this.s.list<EditLog>('edit:').map(([, v]) => v).reverse().slice(0, 100),
      fixtures: this.fixtures,
      cards: Object.fromEntries(Object.entries(this.cards()).map(([id, k]) => [id, { status: k.card.status, source: k.card.source, at: k.card.at, xi: !!k.card.xi, players: k.card.players.length, ...(k.fixed ? { fixed: k.fixed } : {}) }])),
    };
  }
  private hasLink(id: string): boolean { return Object.entries(this.reg.links()).some(([k, v]) => v === id && k.startsWith('cricsheet:')); }

  setSettings(x: Partial<FeedSettings>): string | null {
    const before = { ...this.settings };
    if (x.limit !== undefined) { if (!LIMITS.includes(x.limit)) return 'The plan is 100, 2,000 or 10,000 calls a day'; this.settings.limit = x.limit; }
    if (x.cost !== undefined) { if (!Number.isInteger(x.cost) || x.cost < 0 || x.cost > 50) return 'A call costs 1 to 50 (0 for what the plan says)'; if (x.cost) this.settings.cost = x.cost; else delete this.settings.cost; }
    if (x.series !== undefined) { if (!/^[\w-]{0,60}$/.test(x.series)) return 'That isn’t a CricketData series id'; this.settings.series = x.series; }
    this.s.set('settings', this.settings);
    this.edited({ what: 'settings', before, after: { ...this.settings } });
    return null;
  }

  /** Fixtures typed or pasted in, one a line: "2027-03-27 19:30, RCB v SRH, Bengaluru, Match 1". Times are Indian. */
  setFixtures(text: string): { error: string } | { added: number } {
    const list: Scheduled[] = [];
    for (const [i, line] of text.split('\n').entries()) {
      if (!line.trim()) continue;
      const m = /^\s*(\d{4}-\d\d-\d\d)\s+(\d\d:\d\d)\s*,\s*(\S+)\s+v(?:s\.?)?\s+([^,\s]+)\s*(?:,\s*([^,]*))?(?:,\s*(.*))?$/i.exec(line);
      if (!m) return { error: `Line ${i + 1}: expected “2027-03-27 19:30, RCB v SRH, Bengaluru, Match 1”` };
      const open = (s: string) => /^(tbd|tbc|\?)$/i.test(s), side = (s: string) => (open(s) ? null : teamId(s));
      const home = side(m[3]!), away = side(m[4]!), start = istTime(m[1]!, m[2]!);
      if ((!home && !open(m[3]!)) || (!away && !open(m[4]!)) || !Number.isFinite(start) || (home && home === away)) return { error: `Line ${i + 1}: check the sides and the time` };
      list.push({ ...labelOf(m[6] ?? ''), start, home, away, venue: (m[5] ?? '').trim().slice(0, 80) });
    }
    if (!list.length) return { error: 'Nothing to add' };
    const before = this.fixtures.length;
    this.mergeSchedule(list);
    this.edited({ what: 'fixtures', after: text.slice(0, 5000) });
    return { added: this.fixtures.length - before };
  }

  /** Move or fix one fixture that hasn't started. */
  editFixture(id: string, x: { start?: number; home?: string | null; away?: string | null; venue?: string }): string | null {
    const f = this.fixture(id);
    if (!f) return 'No such match';
    if (f.start <= this.o.now()) return 'That match has started: its teams are locked';
    const before = { ...f };
    if (x.start !== undefined) { if (!Number.isFinite(x.start) || x.start <= this.o.now()) return 'The new start has to be in the future'; f.start = x.start; }
    for (const k of ['home', 'away'] as const) if (x[k] !== undefined) { const t = x[k] === null ? null : teamId(x[k]); if (x[k] !== null && !t) return 'Unknown side'; f[k] = t; }
    if (x.venue !== undefined) f.venue = x.venue.slice(0, 80);
    this.saveFixtures();
    this.edited({ what: 'fixture', match: id, before, after: { ...f } });
    return null;
  }

  /** A scorecard entered or corrected by hand. */
  setCard(raw: unknown): string | null {
    const card = checkCard(raw, this.reg.players, this.fixtures);
    if (typeof card === 'string') return card;
    if (this.fixture(card.match)!.start > this.o.now() + HOUR) return 'That match hasn’t started';
    const before = this.kept(card.match)?.card;
    this.putCard({ ...card, source: 'manual', at: this.o.now() });
    this.edited({ what: 'scorecard', match: card.match, before: before ?? null, after: card });
    return null;
  }

  link(source: NameGap['source'], ext: string, id: string): string | null {
    if (!this.reg.link(source, ext, id)) return 'Unknown player';
    this.saveRegister();
    this.edited({ what: 'player match', after: { source, ext, id } });
    this.s.del('finals'); // read the matches he was missing from again
    return null;
  }

  /** Someone signed during the season, or a player who has changed sides. */
  addPlayer(p: FantasyPlayer): string | null {
    if (!/^[a-z0-9-]{2,60}$/.test(p.id) || !p.name.trim() || p.name.length > 40 || !teamId(p.team) || !['BAT', 'WK', 'AR', 'PACE', 'SPIN'].includes(p.role)) return 'Check his id, name, side and role';
    const had = this.reg.players.find(x => x.id === p.id);
    if (had) {
      if (had.team === p.team) return 'He is in that squad already';
      const before = had.team;
      had.team = p.team;
      this.s.set('moved', { ...(this.s.get<Record<string, string>>('moved') ?? {}), [p.id]: p.team });
      this.edited({ what: 'player moved', before: { id: p.id, team: before }, after: { id: p.id, team: p.team } });
    } else {
      const one: FantasyPlayer = { id: p.id, name: p.name.trim(), team: p.team, role: p.role, os: !!p.os, rating: Math.max(30, Math.min(99, Math.round(Number(p.rating) || 60))), joined: p.joined ?? istDate(this.o.now()), ...(p.cs && /^[0-9a-f]{8}$/.test(p.cs) ? { cs: p.cs } : {}) };
      this.reg.add(one);
      this.s.set('added', [...(this.s.get<FantasyPlayer[]>('added') ?? []), one]);
      this.saveRegister();
      this.edited({ what: 'player added', after: one });
    }
    this.o.onChange?.({ players: true });
    return null;
  }

  /** Ask Cricsheet again at the next tick. */
  recheck(): void { this.s.del('finals'); this.edited({ what: 'check Cricsheet now' }); }
}

/** What a card says about the match, whoever wrote it and when. */
const same = (a: Card, b: Card) => facts(a) === facts(b);
const facts = (c: Card) => JSON.stringify([c.status === 'void', c.innings, c.players.map(p => [p.id, p.team, !!p.xi, p.sub ?? '', p.bat ?? 0, p.bowl ?? 0, p.field && Object.values(p.field).some(Boolean) ? [p.field.catches, p.field.stumpings, p.field.direct, p.field.shared] : 0]).sort((x, y) => (x[0]! < y[0]! ? -1 : 1))]);

/** The announced XI over what a scorecard has already said about the same players. */
function merge(had: CardPlayer[], xi: CardPlayer[]): CardPlayer[] {
  const by = new Map(xi.map(p => [p.id, { ...p } as CardPlayer]));
  for (const p of had) { const x = by.get(p.id); if (x) by.set(p.id, { ...p, xi: true }); else if (p.bat || p.bowl || p.field) { const { xi: _, ...rest } = p; by.set(p.id, { ...rest, sub: p.sub ?? 'impact' }); } }
  return [...by.values()];
}

/** A hand-made card with only the fields it should have, or why it can't be used. */
export function checkCard(raw: unknown, players: FantasyPlayer[], fixtures: Fixture[]): Card | string {
  const c = raw as Partial<Card> | null, fx = c && fixtures.find(f => f.id === c.match);
  if (!c || !fx?.home || !fx.away) return 'No such match';
  if (!['toss', 'live', 'done', 'void'].includes(c.status as string)) return 'The status is toss, live, done or void';
  if (!Array.isArray(c.players) || c.players.length > 30 || !Array.isArray(c.innings) || c.innings.length > 2) return 'That isn’t a scorecard';
  const whole = (x: unknown, max: number) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= max;
  const sides = [fx.home, fx.away], out: CardPlayer[] = [], seen = new Set<string>();
  for (const p of c.players) {
    const known = players.find(x => x.id === p?.id);
    if (!known || !sides.includes(p.team)) return `Unknown player: ${String(p?.id).slice(0, 40)}`;
    if (seen.has(p.id)) return `${known.name} is there twice`;
    seen.add(p.id);
    const q: CardPlayer = { id: p.id, team: p.team };
    if (p.xi) q.xi = true; else if (p.sub === 'impact' || p.sub === 'concussion') q.sub = p.sub; else return `${known.name}: in the XI, or came in as a sub?`;
    if (p.bat) { const b = p.bat; if (!whole(b.runs, 400) || !whole(b.balls, 150) || !whole(b.fours, 60) || !whole(b.sixes, 60) || b.fours * 4 + b.sixes * 6 > b.runs) return `${known.name}: check his batting`; q.bat = { runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes, out: !!b.out }; }
    if (p.bowl) { const b = p.bowl; if (!whole(b.balls, 24) || !whole(b.runs, 200) || !whole(b.wickets, 10) || !whole(b.blbw, b.wickets) || !whole(b.maidens, 4)) return `${known.name}: check his bowling`; q.bowl = { balls: b.balls, runs: b.runs, wickets: b.wickets, blbw: b.blbw, maidens: b.maidens }; }
    if (p.field) { const b = p.field; if (![b.catches, b.stumpings, b.direct, b.shared].every(n => whole(n, 10))) return `${known.name}: check his fielding`; q.field = { catches: b.catches, stumpings: b.stumpings, direct: b.direct, shared: b.shared }; }
    out.push(q);
  }
  for (const s of sides) if (out.filter(p => p.team === s && p.xi).length > 11) return `${s} has more than 11 in the XI`;
  const innings = c.innings.map(i => ({ team: i.team, runs: i.runs, wickets: i.wickets, balls: i.balls }));
  if (innings.some(i => !sides.includes(i.team) || !whole(i.runs, 400) || !whole(i.wickets, 10) || !whole(i.balls, 120))) return 'Check the innings';
  const xi = sides.every(s => out.filter(p => p.team === s && p.xi).length === 11);
  return { match: fx.id, status: c.status!, source: 'manual', at: 0, innings, players: out, ...(xi ? { xi: true } : {}), ...(typeof c.result === 'string' && c.result ? { result: c.result.slice(0, 120) } : {}) };
}
