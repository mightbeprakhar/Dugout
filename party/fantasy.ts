// Dugout Fantasy on Cloudflare. The Feed Durable Object runs src/fantasy/feed.ts: it alone talks to the score
// sources, on its own alarm, and pushes what changed to the browsers on its (hibernating) WebSockets. A cron
// trigger wakes it if an alarm was ever lost.
//
//   GET  /fantasy/<mode>/live     the socket
//   GET  /fantasy/<mode>/state    the same state, cached for a few seconds
//   GET  /fantasy/<mode>/card?m=  one match's scorecard, cached
//   POST /fantasy/<mode>/admin    the admin page, with the FANTASY_ADMIN_KEY secret

import { DurableObject } from 'cloudflare:workers';
import { timingSafeEqual } from 'node:crypto';
import players2027 from '../data/fantasy/players-2027.json';
import { REAL, gameNow, realAt, type ClockState } from '../src/fantasy/clock';
import { cricketData } from '../src/fantasy/cricketdata';
import { FeedCore } from '../src/fantasy/feed';
import { cricsheet } from '../src/fantasy/finals';
import type { FantasyPlayer, Mode, NameGap } from '../src/fantasy/types';
import { lineOf, type FeedMsg, type FeedState } from '../src/fantasy/wire';
import { SqlStore } from './store';

export interface FantasyEnv {
  Feed: DurableObjectNamespace<Feed>;
  /** wrangler.jsonc. Anything but "on" keeps the live API off, whatever the secrets say (docs/fantasy-feed.md). */
  CRICKETDATA?: string;
  /** Worker secrets: npx wrangler secret put <name>. */
  CRICKETDATA_KEY?: string;
  FANTASY_ADMIN_KEY?: string;
}

const MODES: Mode[] = ['live'];
const SOON = 1000;

export class Feed extends DurableObject<FantasyEnv> {
  core: FeedCore;
  store: SqlStore;
  mode: Mode;
  clock: ClockState;

  constructor(ctx: DurableObjectState, env: FantasyEnv) {
    super(ctx, env);
    this.store = new SqlStore(ctx.storage.sql);
    this.mode = (ctx.id.name as Mode | undefined) ?? this.store.get<Mode>('mode') ?? 'live';
    this.clock = this.store.get<ClockState>('clock') ?? REAL;
    // both the switch and the key: a key alone never starts the live API
    const on = env.CRICKETDATA === 'on' && !!env.CRICKETDATA_KEY;
    this.core = new FeedCore({
      store: this.store, now: () => this.now(), players: players2027 as FantasyPlayer[],
      live: on ? cricketData(env.CRICKETDATA_KEY!, (...a) => fetch(...a)) : null,
      final: cricsheet((...a) => fetch(...a)),
      onChange: w => this.changed(w),
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); // answered without waking up
  }

  now(): number { return gameNow(this.clock, Date.now()); }

  private changed(w: { match?: string }): void {
    if (w.match) { const k = this.core.kept(w.match)!; this.toAll({ t: 'match', id: w.match, line: lineOf(k), card: k.card, ...(k.changes ? { changes: k.changes } : {}) }); }
    else this.toAll({ t: 'state', state: this.state(), cards: this.running() });
  }
  private toAll(m: FeedMsg): void {
    const json = JSON.stringify(m);
    for (const ws of this.ctx.getWebSockets()) try { ws.send(json); } catch { /* closing */ }
  }

  state(): FeedState {
    return {
      mode: this.mode, clock: this.clock, live: this.core.liveOn, fixtures: this.core.fixtures,
      matches: Object.fromEntries(Object.entries(this.core.cards()).map(([id, k]) => [id, lineOf(k)])),
      players: this.core.changedPlayers(),
    };
  }
  /** The cards of matches being played: whoever joins now needs them at once. */
  private running() { return Object.values(this.core.cards()).map(k => k.card).filter(c => c.status === 'toss' || c.status === 'live' || (c.status === 'done' && this.now() - c.at < 3 * 3600_000)); }

  card(id: string) { const k = this.core.kept(id); return k ? { line: lineOf(k), card: k.card, ...(k.changes ? { changes: k.changes } : {}) } : null; }

  // ---------- the clock ----------

  async alarm(): Promise<void> {
    let next = this.now() + 60_000;
    try { next = await this.core.tick(); } catch (e) { console.error('feed', e); }
    await this.ctx.storage.setAlarm(Math.max(Date.now() + SOON, realAt(this.clock, next)));
  }
  /** The cron trigger: make sure an alarm is set, and that it isn't one that was missed. */
  async poke(): Promise<void> {
    const at = await this.ctx.storage.getAlarm();
    if (at === null || at < Date.now() - 60_000) await this.ctx.storage.setAlarm(Date.now() + SOON);
  }
  private wake(): Promise<void> { return this.ctx.storage.setAlarm(Date.now() + SOON); }

  // ---------- sockets ----------

  async fetch(): Promise<Response> {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.send(JSON.stringify({ t: 'state', state: this.state(), cards: this.running() } satisfies FeedMsg));
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws: WebSocket): void { try { ws.close(1008, 'Nothing to say here'); } catch { /* closed */ } }
  webSocketClose(ws: WebSocket): void { try { ws.close(); } catch { /* closed */ } }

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
      default: return { error: 'Unknown action' };
    }
  }
}

// ---------- the Worker ----------

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type, x-admin-key', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '86400' };
const json = (x: unknown, status = 200, cache = 'no-store') => new Response(JSON.stringify(x), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': cache } });

/**
 * One answer for everyone for `seconds`: this Worker's memory, then Cloudflare's cache for the data centre,
 * then the Durable Object. A crowd costs it one read every few seconds.
 */
const memory = new Map<string, { until: number; body: string }>();
async function cached(request: Request, ctx: ExecutionContext, seconds: number, make: () => Promise<unknown>): Promise<Response> {
  const url = new URL(request.url), key = `${url.pathname}?${url.searchParams.get('m') ?? ''}`, now = Date.now(), hit = memory.get(key);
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

/** Everything under /fantasy/. */
export async function fantasy(request: Request, env: FantasyEnv, ctx: ExecutionContext): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url), [, , m, what] = url.pathname.split('/'), mode = MODES.find(x => x === m);
  if (!mode) return json({ error: 'Not found' }, 404);
  const feed = feedOf(env, mode);
  if (request.method === 'GET') {
    if (what === 'live') return request.headers.get('upgrade') === 'websocket' ? feed.fetch(request) : json({ error: 'Expected a WebSocket' }, 426);
    if (what === 'state') return cached(request, ctx, 10, () => feed.state());
    if (what === 'card') { const id = url.searchParams.get('m') ?? ''; return /^m\d{1,3}$/.test(id) ? cached(request, ctx, 15, () => feed.card(id)) : json({ error: 'Not found' }, 404); }
  }
  if (request.method === 'POST' && what === 'admin') {
    if (!isAdmin(request, env)) return json({ error: env.FANTASY_ADMIN_KEY ? 'Wrong key' : 'Set the FANTASY_ADMIN_KEY secret on the Worker first' }, 403);
    const body = await request.text();
    if (body.length > 60_000) return json({ error: 'Too big' }, 413);
    try { return json(await feed.admin(JSON.parse(body) as Record<string, unknown>)); } catch (e) { return json({ error: e instanceof SyntaxError ? 'Not JSON' : 'That didn’t work' }, 400); }
  }
  return json({ error: 'Not found' }, 404);
}

export const fantasyCron = (env: FantasyEnv): Promise<unknown> => Promise.all(MODES.map(m => feedOf(env, m).poke()));
