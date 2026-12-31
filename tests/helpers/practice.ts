// The practice season without a Worker: the same feed, game and bots, driven by hand to any moment, and answering
// a browser's requests the way party/fantasy.ts does.
import type { Page, WebSocketRoute } from 'playwright';
import '../../src/data/all';
import { getSeason } from '../../src/data/load';
import { createAuction, simulateUntil } from '../../src/engine/auction';
import { Accounts, Limiter } from '../../src/fantasy/accounts';
import { answer, read, type Door } from '../../src/fantasy/api';
import type { RoomSetup } from '../../src/fantasy/auction';
import { REAL } from '../../src/fantasy/clock';
import { FeedCore } from '../../src/fantasy/feed';
import { GameCore } from '../../src/fantasy/game';
import { PRACTICE_START, playBots, restartAt } from '../../src/fantasy/practice';
import { Replay } from '../../src/fantasy/replay';
import { MemoryStore } from '../../src/fantasy/store';
import type { Mode } from '../../src/fantasy/types';
import { lineOf, type FeedMsg, type FeedState } from '../../src/fantasy/wire';
import { players2026, replayFile } from './replay';
import { withLeagueRules } from '../../src/data/leagueAuction';

const modeIn = (url: string): Mode => (url.includes('/fantasy/live/') ? 'live' : 'practice');

export class World {
  now = PRACTICE_START;
  replay = new Replay(replayFile, players2026, () => this.now, 'layout');
  feed: FeedCore;
  game = new GameCore({ store: new MemoryStore(), now: () => this.now, mode: 'practice', players: players2026 });
  accounts = new Accounts(new MemoryStore(), () => this.now);
  rooms: RoomSetup[] = [];
  private due = { all: false, cards: new Set<string>() };
  private next = PRACTICE_START;
  private sockets = new Set<WebSocketRoute>();

  constructor() {
    this.feed = new FeedCore({ store: new MemoryStore(), now: () => this.now, players: players2026, live: this.replay.live(), final: this.replay.final(), onChange: w => { if (w.match) this.due.cards.add(w.match); else this.due.all = true; } });
    this.feed.setSettings({ limit: 100, cost: 1, series: 'practice' });
  }

  /** On to this moment, with everything that happens on the way, and tell the open pages. */
  async to(at: number): Promise<void> {
    for (;;) {
      this.now = Math.min(at, Math.max(this.now, this.next));
      this.next = Math.max(await this.feed.tick(), this.now + 1);
      if (this.due.all || this.due.cards.size) this.game.sync({ ...(this.due.all ? { fixtures: this.feed.fixtures, players: this.feed.changedPlayers() } : {}), cards: [...this.due.cards].map(id => { const k = this.feed.kept(id)!; return { card: k.card, ...(k.fixed ? { fixed: k.fixed } : {}) }; }) });
      this.due.all = false; this.due.cards.clear();
      this.next = Math.max(Math.min(this.next, this.game.tick()), this.now + 1);
      playBots(this.game, 'layout');
      if (this.now >= at) break;
    }
    for (const ws of this.sockets) ws.send(JSON.stringify(this.hello()));
  }

  private door(): Door {
    return { game: this.game, accounts: this.accounts, limit: new Limiter(), openRoom: async r => { this.rooms.push(r); return null; }, who: async t => { const u = this.accounts.byToken(t); return u && { id: u.id, name: u.name }; } };
  }
  ask(b: Record<string, unknown>, token: string) { return answer(this.door(), b, token, '10.0.0.1'); }
  person(name: string) { const r = this.accounts.create(name, '10.0.0.1'); if ('error' in r) throw new Error(r.error); return r; }

  /** Play the auction that a league has just opened. */
  auction(code: string): void {
    const s = this.rooms.at(-1)!, data = withLeagueRules(getSeason(s.season), s.league), x = createAuction(data, { realism: 0, humans: [] }, 'layout');
    simulateUntil(data, x, () => false);
    const no = this.game.auction.auctioned(code, { room: s.room, squads: Object.fromEntries(Object.values(x.teams).map(t => [t.id, t.squad.map(p => ({ id: p.playerId, lakh: p.priceLakh! }))])) });
    if (no) throw new Error(no);
  }

  /** The real season has no fixtures yet; the practice one is here. */
  state(mode: Mode = 'practice'): FeedState {
    if (mode === 'live') return { mode, clock: REAL, sent: Date.now(), live: false, fixtures: [], matches: {}, players: [] };
    return {
      mode: 'practice', clock: { at: this.now, real: Date.now(), speed: 1, paused: false }, sent: Date.now(), live: true, fixtures: this.feed.fixtures, round: 1, again: restartAt(this.replay.matches),
      matches: Object.fromEntries(Object.entries(this.feed.cards()).map(([id, k]) => [id, lineOf(k)])), players: this.feed.changedPlayers(),
    };
  }
  private hello(mode: Mode = 'practice'): FeedMsg { return { t: 'state', state: this.state(mode), cards: [] }; }

  /** Answer this page's requests to the room server. */
  async serve(page: Page): Promise<void> {
    await page.routeWebSocket(/\/fantasy\/\w+\/live$/, ws => { const mode = modeIn(ws.url()); if (mode === 'practice') this.sockets.add(ws); ws.onClose(() => { this.sockets.delete(ws); }); ws.onMessage(m => { if (m === 'ping') ws.send('pong'); }); ws.send(JSON.stringify(this.hello(mode))); });
    await page.route(/:8787\/fantasy\//, async route => {
      const q = route.request(), u = new URL(q.url()), what = u.pathname.split('/')[3], cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type' };
      if (q.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const k = what === 'card' ? this.feed.kept(u.searchParams.get('m') ?? '') : undefined;
      const body = what === 'state' ? this.state(modeIn(u.pathname)) : what === 'card' ? k && { line: lineOf(k), card: k.card, ...(k.changes ? { changes: k.changes } : {}) }
        : what === 'read' ? read(this.game, u.searchParams) : await this.ask(q.postDataJSON() as Record<string, unknown>, (q.headers()['authorization'] ?? '').replace(/^Bearer /, ''));
      return route.fulfill({ headers: cors, json: body ?? null });
    });
  }
}
