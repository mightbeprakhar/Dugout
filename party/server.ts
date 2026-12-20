// Online room server: a PartyServer Durable Object on Cloudflare, one instance per room code.
// It runs the RoomCore: the engine, the hammer clock and the AI. Clients only send intents.
// Clients connect to wss://<worker host>/parties/auction-room/<code> (see useOnlineRoom.ts).

import '../src/data/all'; // every season, registered up front
import { Server, routePartykitRequest, type Connection, type WSMessage } from 'partyserver';
import { RoomCore, type Snapshot } from '../src/room/core';
import type { ClientMsg, ServerMsg } from '../src/room/protocol';

const SAVE_EVERY_MS = 1500;
const MAX_MSGS_PER_SEC = 20;

export interface Env {
  AuctionRoom: DurableObjectNamespace<AuctionRoom>;
}

export class AuctionRoom extends Server<Env> {
  // Not hibernating: the hammer clock and AI timers live in memory while a room is open.
  static options = { hibernate: false };

  core!: RoomCore;
  members = new Map<string, string>(); // connection id -> member id
  rate = new Map<string, { at: number; n: number }>();
  saveTimer: ReturnType<typeof setTimeout> | null = null;

  async onStart() {
    this.core = new RoomCore({ id: this.name, onChange: (_c, changed) => this.broadcastView(changed) });
    const snap = await this.ctx.storage.get<Snapshot>('snap');
    if (snap?.v === 1) this.core.restore(snap);
  }

  onConnect(conn: Connection) {
    this.send(conn, { t: 'view', view: this.core.view(true, this.members.get(conn.id)) });
  }

  onMessage(conn: Connection, raw: WSMessage) {
    if (typeof raw !== 'string' || raw.length > 2000) return;
    const now = Date.now();
    const r = this.rate.get(conn.id) ?? { at: now, n: 0 };
    if (now - r.at > 1000) { r.at = now; r.n = 0; }
    if (++r.n > MAX_MSGS_PER_SEC) return;
    this.rate.set(conn.id, r);

    let msg: ClientMsg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;

    if (msg.t === 'ping') return this.send(conn, { t: 'pong', at: msg.at });
    if (msg.t === 'hello') {
      if (typeof msg.id !== 'string' || !/^[\w-]{6,64}$/.test(msg.id)) return;
      this.members.set(conn.id, msg.id);
      this.core.connect(msg.id, String(msg.name ?? ''));
      // connect() broadcasts: this connection now gets its member's own view (and retention draft).
      return;
    }
    const member = this.members.get(conn.id);
    if (!member) return this.send(conn, { t: 'error', message: 'Join the room first' });
    const err = this.core.handle(member, msg);
    if (err) this.send(conn, { t: 'error', message: err });
  }

  onClose(conn: Connection) {
    const member = this.members.get(conn.id);
    this.members.delete(conn.id);
    this.rate.delete(conn.id);
    if (member && ![...this.members.values()].includes(member)) this.core.disconnect(member);
  }

  onError(conn: Connection) { this.onClose(conn); }

  private send(conn: Connection, msg: ServerMsg) { conn.send(JSON.stringify(msg)); }

  /** Each connection gets its own view: retention drafts are private to their franchise until the reveal. */
  private broadcastView(auctionChanged: boolean) {
    const shared = this.core.stage !== 'retention' ? JSON.stringify({ t: 'view', view: this.core.view(auctionChanged) } satisfies ServerMsg) : null;
    for (const conn of this.getConnections()) {
      if (shared) conn.send(shared);
      else this.send(conn, { t: 'view', view: this.core.view(auctionChanged, this.members.get(conn.id)) });
    }
    if (!this.saveTimer) {
      this.saveTimer = setTimeout(() => {
        this.saveTimer = null;
        void this.ctx.storage.put('snap', this.core.snapshot());
      }, SAVE_EVERY_MS);
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return (await routePartykitRequest(request, env as unknown as Record<string, unknown>)) ?? new Response('Not found', { status: 404 });
  },
};
