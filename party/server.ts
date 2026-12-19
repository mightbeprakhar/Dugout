// Online room server (PartyKit). One instance per room code.
// It runs the RoomCore: the engine, the hammer clock and the AI. Clients only send intents.

import '../src/data/all'; // every season, registered up front
import type * as Party from 'partykit/server';
import { RoomCore, type Snapshot } from '../src/room/core';
import type { ClientMsg, ServerMsg } from '../src/room/protocol';

const SAVE_EVERY_MS = 1500;
const MAX_MSGS_PER_SEC = 20;

export default class AuctionRoom implements Party.Server {
  core: RoomCore;
  members = new Map<string, string>(); // connection id -> member id
  rate = new Map<string, { at: number; n: number }>();
  saveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly room: Party.Room) {
    this.core = new RoomCore({ id: room.id, onChange: (_c, changed) => this.broadcast(changed) });
  }

  async onStart() {
    const snap = await this.room.storage.get<Snapshot>('snap');
    if (snap?.v === 1) this.core.restore(snap);
  }

  onConnect(conn: Party.Connection) {
    this.send(conn, { t: 'view', view: this.core.view(true) });
  }

  onMessage(raw: string | ArrayBuffer | ArrayBufferView, conn: Party.Connection) {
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
      return;
    }
    const member = this.members.get(conn.id);
    if (!member) return this.send(conn, { t: 'error', message: 'Join the room first' });
    const err = this.core.handle(member, msg);
    if (err) this.send(conn, { t: 'error', message: err });
  }

  onClose(conn: Party.Connection) {
    const member = this.members.get(conn.id);
    this.members.delete(conn.id);
    this.rate.delete(conn.id);
    if (member && ![...this.members.values()].includes(member)) this.core.disconnect(member);
  }

  onError(conn: Party.Connection) { this.onClose(conn); }

  private send(conn: Party.Connection, msg: ServerMsg) { conn.send(JSON.stringify(msg)); }

  private broadcast(auctionChanged: boolean) {
    this.room.broadcast(JSON.stringify({ t: 'view', view: this.core.view(auctionChanged) } satisfies ServerMsg));
    if (!this.saveTimer) {
      this.saveTimer = setTimeout(() => {
        this.saveTimer = null;
        void this.room.storage.put('snap', this.core.snapshot());
      }, SAVE_EVERY_MS);
    }
  }
}

AuctionRoom satisfies Party.Worker;
