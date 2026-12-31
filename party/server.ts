// Online room server: PartyServer Durable Objects on Cloudflare.
// AuctionRoom, one per room code, runs the RoomCore: the engine, the hammer clock and the AI. Clients only
// send intents. They connect to wss://<worker host>/parties/auction-room/<code> (see useOnlineRoom.ts).
// RoomDirectory, a single instance, keeps the Live rooms list that GET /rooms serves.
// Dugout Fantasy's Durable Objects and its /fantasy/ routes are in fantasy.ts.

import '../src/data/all'; // every season, registered up front
import { createHash } from 'node:crypto';
import { Server, getServerByName, routePartykitRequest, type Connection, type WSMessage } from 'partyserver';
import { RoomCore, type Snapshot } from '../src/room/core';
import { Directory, REPORT_EVERY_MS, type StoredListing } from '../src/room/directory';
import type { RoomListing, ServerMsg } from '../src/room/protocol';
import { SECRET, parseClientMsg } from '../src/room/validate';
import type { RoomSetup } from '../src/fantasy/auction';
import { fantasy, fantasyCron, gameOf, type FantasyEnv } from './fantasy';

export { Fantasy, Feed } from './fantasy';

const SAVE_EVERY_MS = 1500;
const MAX_MSGS_PER_SEC = 20;
const MAX_MSG_CHARS = 30_000; // 300 starred players
/** Clients ping every 20 s or so. One that has pinged before and goes silent this long is gone, whatever its socket says. */
const SILENT_MS = 75_000;
const TICK_MS = 10_000;
/** The list changes with every lot: tell the directory at most this often. */
const REPORT_GAP_MS = 2000;

export interface Env extends FantasyEnv {
  RoomDirectory: DurableObjectNamespace<RoomDirectory>;
}

interface Peer { member: string | null; pings: boolean; heard: number; at: number; n: number }

export class AuctionRoom extends Server<Env> {
  // Not hibernating: the hammer clock and AI timers live in memory while a room is open.
  static options = { hibernate: false };

  core!: RoomCore;
  /** Keyed by the socket itself: a client that reconnects reuses its connection id, and the old socket may close later. */
  peers = new Map<Connection, Peer>();
  saveTimer: ReturnType<typeof setTimeout> | null = null;
  tick: ReturnType<typeof setInterval> | null = null;
  reported = { json: 'null', at: 0 };
  reportTimer: ReturnType<typeof setTimeout> | null = null;
  /** A league's squads have reached the league. */
  handed = false;
  handing = false;

  async onStart() {
    this.core = new RoomCore({
      id: this.name,
      onChange: (_c, changed) => this.broadcastView(changed),
      onChat: one => { this.toAll({ t: 'chat', one }); this.save(); },
      onReact: r => this.toAll({ t: 'react', ...r }),
      onRemoved: id => this.shut(id),
    });
    const snap = await this.ctx.storage.get<Snapshot>('snap');
    if (snap?.v === 1) this.core.restore(snap.derivedIds ? snap : this.withDerivedIds(snap));
    this.handed = !!(await this.ctx.storage.get('handed'));
  }

  /** From the fantasy server: this room is a league's auction (src/fantasy/auction.ts). An owner's ticket is his secret here. */
  async league(r: RoomSetup): Promise<string | null> {
    const no = this.core.leagueAuction({ season: r.season, league: r.league, owners: r.owners.map(o => ({ id: this.memberId(o.ticket), name: o.name, club: o.club, host: !!o.host })) });
    if (!no) await this.ctx.storage.put('snap', this.core.snapshot());
    return no;
  }
  /** The auction is over: give the league its squads. Tried again on every tick and every visit until it has them. */
  private async hand(): Promise<void> {
    const squads = this.core.leagueSquads(), l = this.core.settings.league;
    if (!squads || !l || this.handed || this.handing) return;
    this.handing = true;
    try {
      const no = await gameOf(this.env, l.mode).auctioned(l.code, { room: this.name.toUpperCase(), squads });
      if (no) console.warn('league auction', no); // a room the league has given up on: nothing more to do
      this.handed = true;
      await this.ctx.storage.put('handed', true);
    } catch (e) { console.error('league auction', e); }
    this.handing = false;
  }

  /**
   * A member's id in this room. The device's secret holds the seat, so it is never sent to anyone: what the
   * room shows is a hash of it, different in every room.
   */
  private memberId(secret: string): string {
    return createHash('sha256').update(`${this.name}:${secret}`).digest('hex').slice(0, 20);
  }

  /** A room saved before ids were derived: its member ids are the devices' secrets. */
  private withDerivedIds(snap: Snapshot): Snapshot {
    const map = <T>(o: Record<string, T> | undefined) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [this.memberId(k), v]));
    return { ...snap, derivedIds: true, hostId: snap.hostId && this.memberId(snap.hostId), members: snap.members.map(m => ({ ...m, id: this.memberId(m.id) })), votes: map(snap.votes), stars: map(snap.stars) };
  }

  onConnect(conn: Connection) {
    // Nothing is sent until they say who they are: a removed person can't watch either.
    const now = Date.now();
    this.peers.set(conn, { member: null, pings: false, heard: now, at: now, n: 0 });
    this.tick ??= setInterval(() => this.onTick(), TICK_MS);
  }

  onMessage(conn: Connection, raw: WSMessage) {
    const peer = this.peers.get(conn);
    if (!peer || typeof raw !== 'string' || raw.length > MAX_MSG_CHARS) return;
    const now = Date.now();
    peer.heard = now;
    if (now - peer.at > 1000) { peer.at = now; peer.n = 0; }
    if (++peer.n > MAX_MSGS_PER_SEC) return;

    let json: unknown;
    try { json = JSON.parse(raw); } catch { return; }
    const msg = parseClientMsg(json);
    if (!msg) return this.send(conn, { t: 'error', message: 'The room didn’t understand that. Try reloading the page' });

    if (msg.t === 'ping') { peer.pings = true; return this.send(conn, { t: 'pong', at: msg.at }); }
    if (msg.t === 'hello') {
      if (!SECRET.test(msg.id)) return;
      const id = this.memberId(msg.id);
      if (peer.member && peer.member !== id) return; // one person per connection
      const no = this.core.connect(id, msg.name, msg.watch);
      if (no) return this.refuse(conn, no);
      peer.member = id;
      this.send(conn, { t: 'you', id });
      this.send(conn, { t: 'chat', all: this.core.chat });
      this.send(conn, { t: 'view', view: this.core.view(true, id) });
      return;
    }
    if (!peer.member) return this.send(conn, { t: 'error', message: 'Join the room first' });
    const err = this.core.handle(peer.member, msg);
    if (err) this.send(conn, { t: 'error', message: err });
  }

  onClose(conn: Connection) { this.gone(conn); }
  onError(conn: Connection) { this.gone(conn); }

  /** at: when we last heard from them, if the connection died without telling us. */
  private gone(conn: Connection, at?: number) {
    const peer = this.peers.get(conn);
    if (!peer) return;
    this.peers.delete(conn);
    if (peer.member && ![...this.peers.values()].some(p => p.member === peer.member)) this.core.disconnect(peer.member, at);
    if (!this.peers.size && this.tick) { clearInterval(this.tick); this.tick = null; }
    this.report(); // an empty room leaves the Live rooms list at once
  }

  private onTick() {
    const now = Date.now();
    for (const [conn, p] of [...this.peers]) {
      if (!p.pings || now - p.heard < SILENT_MS) continue;
      this.gone(conn, p.heard);
      try { conn.close(4001, 'No answer'); } catch { /* already closed */ }
    }
    this.report();
    void this.hand();
  }

  private refuse(conn: Connection, reason: 'removed' | 'full') {
    this.send(conn, { t: 'refused', reason, message: reason === 'removed' ? 'The host removed you from this room.' : 'This room is full.' });
    this.peers.delete(conn);
    try { conn.close(4003, reason); } catch { /* already closed */ }
  }

  /** The host removed this member: every tab of theirs goes. */
  private shut(id: string) {
    for (const [conn, p] of [...this.peers]) if (p.member === id) this.refuse(conn, 'removed');
  }

  private send(conn: Connection, msg: ServerMsg) { this.raw(conn, JSON.stringify(msg)); }
  private raw(conn: Connection, json: string) { try { conn.send(json); } catch { /* closing: onClose follows */ } }
  private toAll(msg: ServerMsg) {
    const json = JSON.stringify(msg);
    for (const [conn, p] of this.peers) if (p.member) this.raw(conn, json);
  }

  /** Each member gets their own view in the retention round: drafts are private to their franchise until the reveal. */
  private broadcastView(auctionChanged: boolean) {
    if (this.core.stage !== 'retention') this.toAll({ t: 'view', view: this.core.view(auctionChanged) });
    else for (const [conn, p] of this.peers) if (p.member) this.send(conn, { t: 'view', view: this.core.view(auctionChanged, p.member) });
    this.report();
    this.save();
    void this.hand();
  }

  private save() {
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = null;
      void this.ctx.storage.put('snap', this.core.snapshot());
    }, SAVE_EVERY_MS);
  }

  /** Tell the directory what the Live rooms list should show, when that changes and every REPORT_EVERY_MS. */
  private report() {
    if (this.reportTimer) return;
    const listing = this.core.listing();
    const json = JSON.stringify(listing), age = Date.now() - this.reported.at;
    if (json === this.reported.json && (!listing || age < REPORT_EVERY_MS)) return;
    if (listing && age < REPORT_GAP_MS) {
      this.reportTimer = setTimeout(() => { this.reportTimer = null; this.report(); }, REPORT_GAP_MS - age);
      return;
    }
    this.reported = { json, at: Date.now() };
    void directory(this.env).then(d => d.report(this.name, listing)).catch(e => {
      console.error('room directory', e);
      this.reported.json = ''; // try again on the next change or tick
    });
  }
}

/** The Live rooms list. One instance; only the rooms call report(), and only GET /rooms reads it. */
export class RoomDirectory extends Server<Env> {
  dir!: Directory;

  async onStart() {
    // Kept in storage too: an idle Durable Object loses its memory between two reports.
    this.dir = new Directory((await this.ctx.storage.list<StoredListing>({ prefix: 'room:' })).values());
  }

  async report(name: string, listing: RoomListing | null): Promise<void> {
    const code = name.toUpperCase(), now = Date.now();
    this.dir.report(code, listing, now);
    if (listing) await this.ctx.storage.put(`room:${code}`, { listing: { ...listing, code }, at: now } satisfies StoredListing);
    else await this.ctx.storage.delete(`room:${code}`);
    await this.sweep(now);
  }

  async rooms(): Promise<RoomListing[]> {
    const now = Date.now();
    await this.sweep(now);
    return this.dir.list(now);
  }

  private async sweep(now: number) {
    const gone = this.dir.expire(now);
    if (gone.length) await this.ctx.storage.delete(gone.slice(0, 128).map(c => `room:${c}`));
  }

  // Not a room: no sockets, no requests from outside (they aren't routed here either).
  onConnect(conn: Connection) { conn.close(4004, 'Not a room'); }
}

const directory = (env: Env) => getServerByName<Env, RoomDirectory>(env.RoomDirectory, 'main');

/** Home pages poll the list: one look at the directory every couple of seconds serves them all. */
const LIST_CACHE_MS = 2000;
let list: { at: number; body: string } | null = null;

const CORS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith('/fantasy/')) return fantasy(request, env, ctx);
    if (pathname === '/rooms') {
      if (request.method !== 'GET') return new Response(null, { status: 405, headers: CORS });
      if (!list || Date.now() - list.at > LIST_CACHE_MS) {
        list = { at: Date.now(), body: JSON.stringify({ rooms: await (await directory(env)).rooms() }) };
      }
      return new Response(list.body, { headers: CORS });
    }
    // Only rooms are open to the outside; the directory isn't.
    return (await routePartykitRequest(request, { AuctionRoom: env.AuctionRoom })) ?? new Response('Not found', { status: 404 });
  },
  async scheduled(_: ScheduledController, env: Env): Promise<void> { await fantasyCron(env); },
};
