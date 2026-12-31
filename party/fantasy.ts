// Dugout Fantasy on Cloudflare. The Feed Durable Object runs src/fantasy/feed.ts: it alone talks to the score
// sources, on its own alarm, and pushes what changed to the browsers on its (hibernating) WebSockets. A cron
// trigger wakes it if an alarm was ever lost.
//
//   GET  /fantasy/<mode>/live     the socket
//   GET  /fantasy/<mode>/state    the same state, cached for a few seconds
//   GET  /fantasy/<mode>/card?m=  one match's scorecard, cached
//   GET  /fantasy/<mode>/read     tables, prices and locked teams, cached (src/fantasy/api.ts)
//   POST /fantasy/<mode>/api      what a signed-in person does (src/fantasy/api.ts)
//   POST /fantasy/<mode>/admin    the admin page, with the FANTASY_ADMIN_KEY secret
//
// The Fantasy Durable Object runs src/fantasy/game.ts: accounts, teams, locks and tables. The Feed tells it
// about fixtures and scores.

import { DurableObject } from 'cloudflare:workers';
import { getServerByName } from 'partyserver';
import { timingSafeEqual } from 'node:crypto';
import players2027 from '../data/fantasy/players-2027.json';
import { Accounts, Limiter, type Me } from '../src/fantasy/accounts';
import { answer, read, type Answer } from '../src/fantasy/api';
import { GameCore, type SyncMsg } from '../src/fantasy/game';
import players2026 from '../data/fantasy/players-2026.json';
import replay2026 from '../data/fantasy/replay-2026.json';
import { REAL, gameNow, realAt, type ClockState } from '../src/fantasy/clock';
import { cricketData } from '../src/fantasy/cricketdata';
import { FeedCore } from '../src/fantasy/feed';
import { Google } from '../src/fantasy/google';
import { cricsheet } from '../src/fantasy/finals';
import { idle, isOverDue, playBots, practiceOpen, practiceClock, restartAt } from '../src/fantasy/practice';
import { Replay } from '../src/fantasy/replay';
import type { FantasyPlayer, Mode, NameGap } from '../src/fantasy/types';
import { lineOf, type FeedMsg, type FeedState } from '../src/fantasy/wire';
import type { RoomResult, RoomSetup } from '../src/fantasy/auction';
import type { AuctionRoom } from './server';
import { SqlStore } from './store';

export interface FantasyEnv {
  Feed: DurableObjectNamespace<Feed>;
  Fantasy: DurableObjectNamespace<Fantasy>;
  /** A fantasy league's auction runs in an ordinary room. */
  AuctionRoom: DurableObjectNamespace<AuctionRoom>;
  /** wrangler.jsonc. Anything but "on" keeps the live API off, whatever the secrets say (docs/fantasy-feed.md). */
  CRICKETDATA?: string;
  /** wrangler.jsonc. The day the practice season (IPL 2026 again, on a fast clock) closes, or "off". */
  PRACTICE?: string;
  /** Worker secrets: npx wrangler secret put <name>. */
  CRICKETDATA_KEY?: string;
  FANTASY_ADMIN_KEY?: string;
  /** The OAuth client's id, the same as the site's NEXT_PUBLIC_GOOGLE_CLIENT_ID. Without it there is no Google sign-in. */
  GOOGLE_CLIENT_ID?: string;
}

/** The practice season makes way for the real one: they share one free allowance. No date: it stays open. */
const modes = (env: FantasyEnv): Mode[] => (practiceOpen(env.PRACTICE, Date.now()) ? ['live', 'practice'] : ['live']);
const SOON = 1000;
const playersOf = (m: Mode) => (m === 'practice' ? players2026 : players2027) as FantasyPlayer[];
/** An object doesn't always know its own name when an alarm wakes it, so it writes it down. */
function modeOf(ctx: DurableObjectState, store: SqlStore): Mode {
  const kept = store.get<Mode>('mode'), named = ctx.id.name as Mode | undefined;
  if (named && named !== kept) store.set('mode', named);
  return named ?? kept ?? 'live';
}

export class Feed extends DurableObject<FantasyEnv> {
  core: FeedCore;
  store: SqlStore;
  mode: Mode;
  clock: ClockState;
  /** The practice season: IPL 2026's matches, and how many times it has been round. */
  replay: Replay | null = null;
  round: number;
  private visit = 0;

  constructor(ctx: DurableObjectState, env: FantasyEnv) {
    super(ctx, env);
    this.store = new SqlStore(ctx.storage.sql);
    this.mode = modeOf(ctx, this.store);
    this.clock = this.store.get<ClockState>('clock') ?? (this.mode === 'practice' ? { ...practiceClock(Date.now()), paused: true } : REAL);
    this.round = this.store.get<number>('round') ?? 1;
    this.core = this.make();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); // answered without waking up
  }

  private make(): FeedCore {
    const env = this.env, base = { store: this.store, now: () => this.now(), players: playersOf(this.mode), onChange: (w: { match?: string }) => this.changed(w) };
    if (this.mode === 'practice') {
      this.replay = new Replay(replay2026, base.players, base.now, `practice ${this.round}`);
      const core = new FeedCore({ ...base, live: this.replay.live(), final: this.replay.final() });
      // the smallest plan, so the budget has something to do
      if (core.settings.series !== 'practice') core.setSettings({ limit: 100, cost: 1, series: 'practice' });
      return core;
    }
    // both the switch and the key: a key alone never starts the live API
    const on = env.CRICKETDATA === 'on' && !!env.CRICKETDATA_KEY;
    return new FeedCore({ ...base, live: on ? cricketData(env.CRICKETDATA_KEY!, (...a) => fetch(...a)) : null, final: cricsheet((...a) => fetch(...a)) });
  }

  now(): number { return gameNow(this.clock, Date.now()); }

  // ---------- the practice season's clock ----------

  /** Someone is here: the clock runs. */
  private async here(): Promise<void> {
    if (this.mode !== 'practice') return;
    this.visit = Date.now();
    await this.setClock(idle(this.clock, this.visit, this.visit));
  }
  private async setClock(c: ClockState): Promise<void> {
    if (c === this.clock) return;
    this.clock = c;
    this.store.set('clock', c);
    this.store.set('unsent', { ...this.store.get<object>('unsent'), all: true, cards: this.store.get<{ cards: string[] }>('unsent')?.cards ?? [] });
    this.toAll({ t: 'clock', clock: c });
    this.ctx.waitUntil(this.tellGame());
    if (!c.paused) await this.wake();
  }
  /** When a page was last open and in view: they ping while they are, and that is answered without waking this up. */
  private lastSeen(): number {
    return Math.max(this.visit, ...this.ctx.getWebSockets().map(ws => this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? (ws.deserializeAttachment() as number | null) ?? 0));
  }
  /** From the first match again. Teams, leagues and tables go; people keep their names. */
  private restart(): void {
    this.round++;
    this.store.clear(['mode']);
    this.store.set('round', this.round);
    this.clock = practiceClock(Date.now());
    this.store.set('clock', this.clock);
    this.core = this.make();
    this.store.set('unsent', { all: true, cards: [] });
    this.toAll({ t: 'state', state: this.state(), cards: [] });
  }

  private changed(w: { match?: string }): void {
    const due = this.store.get<{ all?: true; cards: string[] }>('unsent') ?? { cards: [] };
    if (w.match) due.cards = [...new Set([...due.cards, w.match])]; else due.all = true;
    this.store.set('unsent', due);
    this.ctx.waitUntil(this.tellGame());
    if (w.match) { const k = this.core.kept(w.match)!; this.toAll({ t: 'match', id: w.match, line: lineOf(k), card: k.card, ...(k.changes ? { changes: k.changes } : {}) }); }
    else this.toAll({ t: 'state', state: this.state(), cards: this.running() });
  }
  /** Pass fixtures and scores on to the game. What it hasn't confirmed is sent again at the next alarm. */
  private async tellGame(): Promise<void> {
    const due = this.store.get<{ all?: true; cards: string[] }>('unsent');
    if (!due) return;
    try {
      await gameOf(this.env, this.mode).sync({
        ...(due.all ? { fixtures: this.core.fixtures, players: this.core.changedPlayers() } : {}),
        cards: due.cards.map(id => { const k = this.core.kept(id)!; return { card: k.card, ...(k.fixed ? { fixed: k.fixed } : {}) }; }),
      }, this.clock, this.round);
      // more may have changed meanwhile: then all of it goes again, which does no harm
      if (JSON.stringify(this.store.get('unsent')) === JSON.stringify(due)) this.store.del('unsent');
    } catch (e) { console.error('fantasy sync', e); }
  }
  private toAll(m: FeedMsg): void {
    const json = JSON.stringify(m);
    for (const ws of this.ctx.getWebSockets()) try { ws.send(json); } catch { /* closing */ }
  }

  state(): FeedState {
    return {
      mode: this.mode, clock: this.clock, sent: Date.now(), live: this.core.liveOn, fixtures: this.core.fixtures,
      matches: Object.fromEntries(Object.entries(this.core.cards()).map(([id, k]) => [id, lineOf(k)])),
      players: this.core.changedPlayers(),
      ...(this.replay ? { round: this.round, again: restartAt(this.replay.matches) } : {}),
    };
  }
  /** The cards of matches being played: whoever joins now needs them at once. */
  private running() { return Object.values(this.core.cards()).map(k => k.card).filter(c => c.status === 'toss' || c.status === 'live' || (c.status === 'done' && this.now() - c.at < 3 * 3600_000)); }

  card(id: string) { const k = this.core.kept(id); return k ? { line: lineOf(k), card: k.card, ...(k.changes ? { changes: k.changes } : {}) } : null; }

  // ---------- the clock ----------

  async alarm(): Promise<void> {
    if (this.replay) {
      await this.setClock(idle(this.clock, this.lastSeen(), Date.now()));
      if (this.clock.paused) return this.tellGame(); // whoever comes next starts it again
      if (isOverDue(this.clock, this.replay.matches, Date.now())) this.restart();
    }
    let next = this.now() + 60_000;
    await this.tellGame();
    try { next = await this.core.tick(); } catch (e) { console.error('feed', e); }
    await this.ctx.storage.setAlarm(Math.max(Date.now() + SOON, realAt(this.clock, next)));
  }
  /** The cron trigger: make sure an alarm is set, and that it isn't one that was missed. */
  async poke(): Promise<void> {
    if (this.clock.paused) return;
    const at = await this.ctx.storage.getAlarm();
    if (at === null || at < Date.now() - 60_000) await this.ctx.storage.setAlarm(Date.now() + SOON);
  }
  private wake(): Promise<void> { return this.ctx.storage.setAlarm(Date.now() + SOON); }

  // ---------- sockets ----------

  async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(Date.now());
    await this.here();
    server.send(JSON.stringify({ t: 'state', state: this.state(), cards: this.running() } satisfies FeedMsg));
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws: WebSocket): void { try { ws.close(1008, 'Nothing to say here'); } catch { /* closed */ } }
  webSocketClose(ws: WebSocket): void { try { ws.close(); } catch { /* closed */ } }

  /** For whoever can't open a socket. */
  async visitState(): Promise<FeedState> { await this.here(); return this.state(); }

  // ---------- the admin page ----------

  async admin(x: Record<string, unknown>): Promise<unknown> {
    const c = this.core, no = (e: string | null) => (e ? { error: e } : { ok: true });
    const after = async (e: string | null) => { if (!e) await this.wake(); return no(e); };
    switch (x.op) {
      case 'status': return { ...c.status(), mode: this.mode, clock: this.clock, key: !!this.env.CRICKETDATA_KEY, sockets: this.ctx.getWebSockets().length };
      case 'card': return c.kept(String(x.match)) ?? { card: null };
      case 'settings': return after(c.setSettings(x as object));
      case 'fixtures': { const r = c.setFixtures(String(x.text ?? '').slice(0, 20_000)); if ('added' in r) await this.wake(); return r; }
      case 'fixture': return after(c.editFixture(String(x.match), x as object));
      case 'setCard': return no(c.setCard(x.card));
      case 'link': return after(c.link(x.source as NameGap['source'], String(x.ext), String(x.id)));
      case 'player': return no(c.addPlayer(x.player as FantasyPlayer));
      case 'recheck': c.recheck(); return after(null);
      case 'restart': if (!this.replay) return { error: 'Only the practice season starts over' }; this.restart(); return after(null);
      default: return { error: 'Unknown action' };
    }
  }
}

export class Fantasy extends DurableObject<FantasyEnv> {
  core: GameCore;
  store: SqlStore;
  mode: Mode;
  clock: ClockState;
  /** Accounts belong to the real season; the practice season borrows them. */
  accounts: Accounts | null;
  limit = new Limiter();
  google: Google | null;
  private known = new Map<string, { me: Me; until: number }>();

  constructor(ctx: DurableObjectState, env: FantasyEnv) {
    super(ctx, env);
    this.store = new SqlStore(ctx.storage.sql);
    this.mode = modeOf(ctx, this.store);
    this.clock = this.store.get<ClockState>('clock') ?? REAL;
    this.core = this.make();
    this.accounts = this.mode === 'live' ? new Accounts(this.store, () => Date.now()) : null;
    this.google = env.GOOGLE_CLIENT_ID ? new Google(env.GOOGLE_CLIENT_ID.trim(), u => fetch(u, { signal: AbortSignal.timeout(8000) })) : null;
  }

  private make(): GameCore { return new GameCore({ store: this.store, now: () => gameNow(this.clock, Date.now()), mode: this.mode, players: playersOf(this.mode) }); }

  async sync(m: SyncMsg, clock: ClockState, round: number): Promise<void> {
    if (this.mode === 'practice' && (this.store.get<number>('round') ?? round) !== round) {
      // the practice season has started over, and so does everything here
      this.store.clear(['mode']);
      this.clock = clock;
      this.core = this.make();
    }
    if (this.mode === 'practice' && this.store.get<number>('round') !== round) this.store.set('round', round);
    if (JSON.stringify(clock) !== JSON.stringify(this.clock)) { this.clock = clock; this.store.set('clock', clock); }
    this.core.sync(m);
    await this.arm();
  }
  async alarm(): Promise<void> { await this.arm(); }
  /** Do what is due now, and wake up for what is next. */
  private async arm(): Promise<void> {
    const next = this.core.tick();
    if (this.mode === 'practice' && this.core.fixtures.length) playBots(this.core, `round ${this.store.get<number>('round')}`);
    if (this.clock.paused) return; // the Feed says when it runs again
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(Math.max(Date.now() + SOON, realAt(this.clock, next)));
  }

  /** Whose token this is. The practice season asks the real one, and remembers for a few minutes. */
  async who(token: string): Promise<Me | null> {
    if (this.accounts) { const u = this.accounts.byToken(token); return u && { id: u.id, name: u.name }; }
    const hit = this.known.get(token), now = Date.now();
    if (hit && hit.until > now) return hit.me;
    const me = await gameOf(this.env, 'live').who(token);
    if (this.known.size > 5000) this.known.clear();
    if (me) this.known.set(token, { me, until: now + 300_000 });
    return me;
  }

  async ask(body: Record<string, unknown>, token: string, ip: string): Promise<Answer> {
    const r = await answer({
      game: this.core, accounts: this.accounts, who: t => this.who(t), limit: this.limit, openRoom: x => this.openRoom(x),
      ...(this.google ? { google: (c: unknown) => this.google!.sub(c) } : {}),
      moveElsewhere: (from, to) => this.moveElsewhere(from, to),
    }, body, token, ip);
    // an agreed trade or a claim gives the clock something new to do
    if (String(body.op).startsWith('auction')) await this.arm();
    return r;
  }
  /** The other seasons first: if one fails nothing has changed here, and doing it again there does no harm. */
  private async moveElsewhere(from: string, to: Me): Promise<string | null> {
    try { for (const m of modes(this.env)) if (m !== this.mode) await gameOf(this.env, m).moved(from, to); return null; }
    catch (e) { console.error('move', e); return 'That didn’t work. Try again'; }
  }
  moved(from: string, to: Me): void { this.known.clear(); this.core.meet(to); this.core.move(from, to.id); }
  /** A name the admin changed, for the tables. */
  named(me: Me): void { this.known.clear(); this.core.meet(me); }

  /** The admin's list of reported names, and his answers. Every answer is kept. */
  async people(x: Record<string, unknown>): Promise<unknown> {
    const a = this.accounts!, id = String(x.u ?? ''), log = this.store.get<{ at: number; u: string; was: string; to: string | null }[]>('named') ?? [];
    if (x.op === 'reports') return { reports: a.reports().slice(0, 200), log };
    const was = a.user(id)?.name ?? '', r = a.settle(id, x.op === 'reportRename' ? String(x.name ?? '') : null);
    if (r && 'error' in r) return r;
    this.store.set('named', [{ at: Date.now(), u: id, was, to: r?.me.name ?? null }, ...log].slice(0, 200));
    if (r) { this.named(r.me); for (const m of modes(this.env)) if (m !== this.mode) await gameOf(this.env, m).named(r.me); }
    return { ok: true };
  }
  private async openRoom(r: RoomSetup): Promise<string | null> {
    try { return await (await getServerByName(this.env.AuctionRoom, r.room.toLowerCase())).league(r); }
    catch (e) { console.error('league room', e); return 'The auction room didn’t open. Try again'; }
  }
  /** From the room: the auction is over. */
  async auctioned(code: string, r: RoomResult): Promise<string | null> { const no = this.core.auction.auctioned(code, r); await this.arm(); return no; }
  read(q: string): unknown { return read(this.core, new URLSearchParams(q)); }
}

// ---------- the Worker ----------

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, authorization, x-admin-key', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '86400' };
const json = (x: unknown, status = 200, cache = 'no-store') => new Response(JSON.stringify(x), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': cache } });

/**
 * One answer for everyone for `seconds`: this Worker's memory, then Cloudflare's cache for the data centre,
 * then the Durable Object. A crowd costs it one read every few seconds.
 */
const memory = new Map<string, { until: number; body: string }>();
async function cached(request: Request, ctx: ExecutionContext, seconds: number, make: () => Promise<unknown>): Promise<Response> {
  const url = new URL(request.url), key = `${url.pathname}?${['k', 't', 'm', 'u'].map(p => `${p}=${encodeURIComponent((url.searchParams.get(p) ?? '').slice(0, 80))}`).join('&')}`, now = Date.now(), hit = memory.get(key);
  const head = `public, max-age=${seconds}`;
  const send = (body: string) => new Response(body, { headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': head } });
  if (hit && hit.until > now) return send(hit.body);
  const at = new Request(`${url.origin}${key}`), edge = await caches.default.match(at);
  if (edge) { const body = await edge.text(); keep(key, body, now + seconds * 500); return send(body); }
  const body = JSON.stringify(await make());
  keep(key, body, now + seconds * 1000);
  ctx.waitUntil(caches.default.put(at, send(body)));
  return send(body);
}
function keep(key: string, body: string, until: number): void { if (memory.size > 200) memory.clear(); memory.set(key, { until, body }); }

/** Wrong admin keys per address: five, then a wait. Per Worker instance, on top of a key nobody can guess. */
const wrong = new Map<string, { n: number; until: number }>();
function isAdmin(request: Request, env: FantasyEnv): boolean {
  const ip = request.headers.get('cf-connecting-ip') ?? '', w = wrong.get(ip), now = Date.now();
  if (w && w.until > now && w.n >= 5) return false;
  const got = Buffer.from(request.headers.get('x-admin-key') ?? ''), want = Buffer.from(env.FANTASY_ADMIN_KEY ?? '');
  if (want.length >= 12 && got.length === want.length && timingSafeEqual(got, want)) return true;
  if (wrong.size > 1000) wrong.clear();
  wrong.set(ip, { n: w && w.until > now ? w.n + 1 : 1, until: now + 600_000 });
  return false;
}

const feedOf = (env: FantasyEnv, mode: Mode) => env.Feed.get(env.Feed.idFromName(mode));
export const gameOf = (env: FantasyEnv, mode: Mode) => env.Fantasy.get(env.Fantasy.idFromName(mode));

/** Everything under /fantasy/. */
export async function fantasy(request: Request, env: FantasyEnv, ctx: ExecutionContext): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url), [, , m, what] = url.pathname.split('/'), mode = modes(env).find(x => x === m);
  if (!mode) return json({ error: 'Not found' }, 404);
  const feed = feedOf(env, mode);
  if (request.method === 'GET') {
    if (what === 'live') return request.headers.get('upgrade') === 'websocket' ? feed.fetch(request) : json({ error: 'Expected a WebSocket' }, 426);
    if (what === 'state') return cached(request, ctx, 10, () => feed.visitState());
    if (what === 'card') { const id = url.searchParams.get('m') ?? ''; return /^m\d{1,3}$/.test(id) ? cached(request, ctx, 15, () => feed.card(id)) : json({ error: 'Not found' }, 404); }
  }
  if (request.method === 'GET' && what === 'read') return cached(request, ctx, url.searchParams.get('k') === 'pool' ? 60 : 20, () => gameOf(env, mode).read(url.search.slice(1, 300)) as Promise<unknown>);
  if (request.method === 'POST' && what === 'api') {
    const body = await request.text();
    if (body.length > 8000) return json({ error: 'Too big' }, 413);
    let x: Record<string, unknown>;
    try { x = JSON.parse(body) as Record<string, unknown>; } catch { return json({ error: 'Not JSON' }, 400); }
    if (!x || typeof x !== 'object') return json({ error: 'Not JSON' }, 400);
    const token = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '').slice(0, 100);
    return json(await gameOf(env, mode).ask(x, token, request.headers.get('cf-connecting-ip') ?? 'local'));
  }
  if (request.method === 'POST' && what === 'admin') {
    if (!isAdmin(request, env)) return json({ error: env.FANTASY_ADMIN_KEY ? 'Wrong key' : 'Set the FANTASY_ADMIN_KEY secret on the Worker first' }, 403);
    const body = await request.text();
    if (body.length > 60_000) return json({ error: 'Too big' }, 413);
    try {
      const x = JSON.parse(body) as Record<string, unknown>;
      return json(await (['reports', 'reportDone', 'reportRename'].includes(String(x.op)) ? gameOf(env, 'live').people(x) : feed.admin(x)));
    } catch (e) { return json({ error: e instanceof SyntaxError ? 'Not JSON' : 'That didn’t work' }, 400); }
  }
  return json({ error: 'Not found' }, 404);
}

export const fantasyCron = (env: FantasyEnv): Promise<unknown> => Promise.all(modes(env).map(m => feedOf(env, m).poke()));
