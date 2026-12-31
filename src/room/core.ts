// A room: the auction engine plus the hammer clock, the AI's timing, seats and votes.
//
// The same class runs on the PartyKit server for online rooms and inside the browser for solo and
// shared-screen play, so there is exactly one implementation of the game flow. It has no I/O: the
// host environment gives it a scheduler and calls broadcast hooks.

import { aiCandidates, aiRtmAction, aiStep, aiWantsToBid, auctionData, bid as engineBid, canBid, closeLot, createAuction, needsRole, nextBidLakh, nextLot, player, refreshLot, rtmActor, rtmDecide, rtmMaxRaise, settleRtm, simulateLot, simulateUntil, type RtmAction } from '../engine/auction';
import type { AuctionState, PlayerId, Retentions, SeasonData, TeamId } from '../engine/types';
import { aiRetention, checkRetention, choosable, hasRetentionRound, realKeep, squadOf } from '../engine/retention';
import { next, seedFrom } from '../engine/rng';
import { personalityOf, reaction } from '../engine/personality';
import { availableSeasons, getSeason, getSeasonMeta, latestSeason } from '../data/load';
import { draftRules, draftSeasons, isDraft } from '../data/draft';
import { cleanChat } from './chat';
import { AWAY_LOTS, AWAY_MS, CHAT_GAP_MS, CHAT_KEEP, HAMMER_MS, MAX_PLAYERS, MAX_SPECTATORS, REACTIONS, REACT_GAP_MS, RETENTION_ADD_MS, RETENTION_MAX_MS, RETENTION_MS, QUICK_REVEAL_MS, REVEAL_MS, RTM_MS } from './protocol';
import { SKIP_AFTER_MS } from './protocol';
import type { BlockReason, ChatMsg, ClientMsg, GameEvent, Member, Reaction, RoomListing, TakeoverRequest, PublicAuction, PublicLot, RetentionView, RoomSettings, RoomView, Speed, Stage } from './protocol';
import { withRoomRules } from '../data/leagueAuction';

export interface Scheduler {
  now(): number;
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const realScheduler: Scheduler = {
  now: () => Date.now(),
  set: (fn, ms) => setTimeout(fn, ms),
  clear: h => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface CoreOptions {
  id: string;
  scheduler?: Scheduler;
  /** Called after every change. auctionChanged says whether the heavy part of the view changed. */
  onChange?: (core: RoomCore, auctionChanged: boolean) => void;
  random?: () => number;
  /** Shared screen / solo: every member may use host controls, and nothing of online rooms applies (spectators, chat, away players). */
  local?: boolean;
  /** Online: a new chat line, a reaction, and someone the host removed (their connections must be closed). */
  onChat?: (msg: ChatMsg) => void;
  onReact?: (r: { from: string; name: string; emoji: Reaction }) => void;
  onRemoved?: (memberId: string) => void;
  seed?: number | string;
}

export interface Snapshot {
  v: 1;
  id: string;
  hostId: string | null;
  settings: RoomSettings;
  members: Member[];
  stage: Stage;
  state: AuctionState | null;
  passed: TeamId[];
  votes: Record<string, TeamId>;
  remainingMs: number;
  auctionRev: number;
  seq: number;
  /** Each member's starred players (private: never in a view). */
  stars?: Record<string, PlayerId[]>;
  /** The retention round in progress, or its result waiting at the reveal. */
  retention?: { teams: TeamId[]; drafts: Retentions; locked: TeamId[]; final?: Retentions; seed: string | number };
  chat?: ChatMsg[];
  requests?: TakeoverRequest[];
  /** Member ids the host removed for good, and the ones muted (kept even if they leave and come back). */
  banned?: string[];
  muted?: string[];
  /** A fantasy league's auction: the league's host, who runs the room whenever he is in it. */
  leagueHost?: string;
  /** Member ids are derived from the device's secret (party/server.ts). Absent in rooms saved before that. */
  derivedIds?: boolean;
}

const SPEEDS: Speed[] = ['normal', 'fast', 'turbo'];

/** What a spectator may send. Everything else is for players, or for the host. */
const SPECTATOR_MAY = new Set<ClientMsg['t']>(['hello', 'ping', 'claim', 'spectate', 'takeover', 'chat', 'react', 'cantBid', 'stars']);
const AUCTION: Stage[] = ['bidding', 'rtm', 'hammer', 'paused'];

export class RoomCore {
  readonly id: string;
  hostId: string | null = null;
  settings: RoomSettings = { season: latestSeason, realism: 0.7, speed: 'normal', retentions: 'pick' };
  members: Member[] = [];
  stage: Stage = 'lobby';
  state: AuctionState | null = null;
  passed = new Set<TeamId>();
  votes: Record<string, TeamId> = {};
  event: RoomView['event'] = null;
  auctionRev = 0;
  seq = 0;

  /** Online rooms: the last CHAT_KEEP lines, people asking for an AI franchise, and who the host removed or muted. */
  chat: ChatMsg[] = [];
  requests: TakeoverRequest[] = [];
  private banned = new Set<string>();
  private muted = new Set<string>();
  /** When each member who isn't connected dropped off, and since when the others have been connected. */
  private offlineAt = new Map<string, number>();
  private since = new Map<string, number>();
  private lastChat = new Map<string, number>();
  private lastReact = new Map<string, number>();
  private presence?: unknown;
  /** Nobody is connected: the next lot waits for someone to come back. */
  private held = false;
  private leagueHost: string | null = null;

  private sched: Scheduler;
  private onChange?: CoreOptions['onChange'];
  private hooks: Pick<CoreOptions, 'onChat' | 'onReact' | 'onRemoved'>;
  private random: () => number;
  private local: boolean;
  private seed?: number | string;
  private deadline = 0;
  private totalMs = HAMMER_MS.normal;
  private pausedRemaining = 0;
  private pauseRequested = false;
  private timers: { ai?: unknown; hammer?: unknown; next?: unknown } = {};
  /** Auto-pass: each member's starred players, lots in a row they sat through, and who acted on this lot. */
  private stars = new Map<string, Set<PlayerId>>();
  private idle = new Map<string, number>();
  private acted = new Set<string>();
  private eventSeq = 0;
  /** The retention round: human franchises in it, their drafts, who has locked in, everyone's final choices, and the seed the auction will use. */
  private ret: { teams: TeamId[]; drafts: Retentions; locked: Set<TeamId>; final?: Retentions; seed: string | number } | null = null;

  constructor(opts: CoreOptions) {
    this.id = opts.id;
    this.sched = opts.scheduler ?? realScheduler;
    this.onChange = opts.onChange;
    this.hooks = { onChat: opts.onChat, onReact: opts.onReact, onRemoved: opts.onRemoved };
    this.random = opts.random ?? Math.random;
    this.local = !!opts.local;
    this.seed = opts.seed;
  }

  /** The season as the auction runs it: after everyone's retentions, once they're chosen. */
  get data(): SeasonData { return auctionData(this.base, this.state); }
  /** The season as it really was, before any retention round. */
  get base(): SeasonData { return withRoomRules(getSeason(this.settings.season), this.settings); }

  // ---------- connections ----------

  /**
   * Someone (re)joined. The same id is the same person: they get their seat back, never a second one.
   * Returns why they can't come in, or null.
   */
  connect(id: string, name: string, watch = false): 'removed' | 'full' | null {
    if (this.banned.has(id)) return 'removed';
    const clean = this.cleanName(name);
    let m = this.members.find(x => x.id === id);
    if (!m) {
      const role = this.seatFor(watch);
      if (role === 'full') return 'full';
      m = { id, name: clean, online: true, team: null, ...(role === 'spectator' ? { role } : {}) };
      this.members.push(m);
    } else if (!(this.settings.league && m.team)) m.name = clean; // a league's owners are known by their fantasy names
    m.online = true;
    if (!this.since.has(id)) this.since.set(id, this.sched.now()); // kept through a short drop
    this.offlineAt.delete(id);
    if (!this.host()) this.hostId = m.role ? this.hostId : id;
    if (this.leagueHost === id) this.hostId = id;
    this.settleHost();
    this.armPresence();
    this.changed(false);
    if (this.held && this.stage === 'hammer') { this.held = false; this.advance(); }
    else this.checkFastResolve();
    return null;
  }

  /** at: when they were last heard from, if that was a while before the connection was seen to be gone. */
  disconnect(id: string, at = this.sched.now()): void {
    const m = this.members.find(x => x.id === id);
    if (!m || !m.online) return;
    m.online = false;
    this.offlineAt.set(id, Math.min(at, this.sched.now()));
    // Nothing happens yet: a refresh or a dropped connection has AWAY_MS to come back to the same seat.
    this.armPresence();
    this.changed(false);
  }

  private cleanName(name: string): string {
    const one = name.trim().replace(/\s+/g, ' ');
    return [...(this.local ? one : cleanChat(one))].slice(0, 20).join('').trim() || 'Player';
  }

  private host(): Member | undefined { return this.members.find(m => m.id === this.hostId); }
  private players(): Member[] { return this.members.filter(m => !m.role); }
  private spectators(): Member[] { return this.members.filter(m => m.role); }

  /** Where a newcomer sits: with the players before the auction, else with the spectators. */
  private seatFor(watch: boolean): 'player' | 'spectator' | 'full' {
    if (!this.settings.league && (this.local || !this.members.length)) return 'player';
    // a full room gives up the seats of people who've left, unless they hold a franchise
    const room = (list: () => Member[], max: number) => {
      if (list().length < max) return true;
      const gone = list().find(m => !m.online && !m.team && m.id !== this.hostId);
      if (gone) this.drop(gone);
      return !!gone;
    };
    if (!watch && !this.settings.league && this.stage === 'lobby' && room(() => this.players(), MAX_PLAYERS)) return 'player';
    return room(() => this.spectators(), MAX_SPECTATORS) ? 'spectator' : 'full';
  }

  private drop(m: Member): void {
    this.members = this.members.filter(x => x !== m);
    this.requests = this.requests.filter(r => r.id !== m.id);
    for (const map of [this.offlineAt, this.since, this.idle, this.lastReact]) map.delete(m.id);
    delete this.votes[m.id];
  }

  /**
   * Make this the auction of a fantasy league: its rules, and a seat with a club for every owner before anyone
   * arrives. Nobody else can hold a club, and an owner who doesn't come is stood in for by the AI.
   */
  leagueAuction(o: { season: number; league: NonNullable<RoomSettings['league']>; owners: { id: string; name: string; club: TeamId; host?: boolean }[] }): string | null {
    if (this.members.length || this.stage !== 'lobby') return 'This room is in use';
    this.settings = { season: o.season, realism: 0, speed: 'normal', retentions: 'real', visibility: 'private', league: o.league };
    this.members = o.owners.map(x => ({ id: x.id, name: x.name, online: false, team: x.club }));
    this.hostId = this.leagueHost = o.owners.find(x => x.host)?.id ?? o.owners[0]?.id ?? null;
    for (const m of this.members) this.offlineAt.set(m.id, this.sched.now());
    this.changed(false);
    return null;
  }
  /** What each club bought, once a league's auction is over. */
  leagueSquads(): Record<TeamId, { id: PlayerId; lakh: number }[]> | null {
    if (!this.settings.league || this.stage !== 'results' || !this.state) return null;
    return Object.fromEntries(Object.values(this.state.teams).map(t => [t.id, t.squad.map(p => ({ id: p.playerId, lakh: p.priceLakh ?? 0 }))]));
  }

  // ---------- away players ----------

  /** Gone long enough that the room stops waiting for them. */
  private away(m: Member): boolean {
    return !this.local && !m.online && this.sched.now() - (this.offlineAt.get(m.id) ?? 0) >= AWAY_MS;
  }
  /** Connected, or dropped off so recently that they may well be back in time for this lot. */
  private here(m: Member): boolean { return m.online || (!this.local && !this.away(m)); }

  /** Look again when the next person's AWAY_MS is up. */
  private armPresence(): void {
    this.sched.clear(this.presence);
    this.presence = undefined;
    if (this.local) return;
    const now = this.sched.now();
    const due = this.members.filter(m => !m.online).map(m => (this.offlineAt.get(m.id) ?? now) + AWAY_MS).filter(t => t > now);
    if (due.length) this.presence = this.sched.set(() => this.presenceTick(), Math.min(...due) - now);
  }

  private presenceTick(): void {
    for (const m of this.members.slice()) {
      if (!this.away(m)) continue;
      this.since.delete(m.id);
      if (!m.team && m.id !== this.hostId) this.drop(m); // no franchise to come back to: the seat is free
    }
    this.settleHost();
    this.armPresence();
    this.changed(false);
    this.checkFastResolve();
  }

  /** A host who has been gone for AWAY_MS hands over to the player who has been connected the longest. */
  private settleHost(): void {
    if (this.local) return;
    const h = this.host();
    if (h && !h.role && !this.away(h)) return;
    const next = this.players().filter(m => m.online && m !== h).sort((a, b) => (this.since.get(a.id) ?? 0) - (this.since.get(b.id) ?? 0))[0];
    if (!next) return;
    this.hostId = next.id;
    this.say(`${next.name} is the host now`);
    if (h && !h.team && this.away(h)) this.drop(h);
  }

  /**
   * Between lots: who runs each franchise from here. Approved takeovers start, people who came back get
   * theirs back, and the AI takes over from players who are away, moved or removed. Never mid-lot.
   */
  private handover(): void {
    const s = this.state;
    if (this.local || !s) return;
    for (const r of this.requests.filter(r => r.ok)) {
      const m = this.members.find(x => x.id === r.id);
      this.requests = this.requests.filter(x => x.id !== r.id);
      if (!m || !m.online || m.team || this.members.some(x => x.team === r.team) || (m.role && this.players().length >= MAX_PLAYERS)) continue;
      this.requests = this.requests.filter(x => x.team !== r.team);
      delete m.role;
      delete m.autoPass;
      this.idle.delete(m.id);
      m.team = r.team;
      this.say(`${m.name} takes over ${r.team}`);
    }
    this.settleStandIns();
    let moved = false;
    for (const t of Object.values(s.teams)) {
      const human = this.members.some(m => m.team === t.id && !m.standIn);
      if (t.human !== human) { t.human = human; moved = true; }
    }
    if (!moved) return;
    s.settings.humans = this.humans();
    refreshLot(this.data, s); // the lot that just opened was valued for the old line-up
  }

  private settleStandIns(): void {
    for (const m of this.members) {
      if (!m.team || !!m.standIn === this.away(m)) continue;
      if (m.standIn) { delete m.standIn; if (m.autoPass === 'away') delete m.autoPass; this.idle.delete(m.id); this.say(`${m.name} is back and running ${m.team}`); }
      else { m.standIn = true; this.say(`${m.name} is away, so the AI runs ${m.team} until they’re back`); }
    }
  }

  // ---------- messages ----------

  /** Apply a client message. Returns an error to show that client, or null. */
  handle(memberId: string, msg: ClientMsg): string | null {
    const m = this.members.find(x => x.id === memberId);
    if (!m) return 'Join the room first';
    const isHost = this.local || this.hostId === memberId;
    if (m.role && !SPECTATOR_MAY.has(msg.t)) return 'You’re watching: only players can do that';
    if (m.standIn && (msg.t === 'bid' || msg.t === 'pass' || msg.t === 'rtm')) return 'The AI is finishing this lot. Your team is yours again from the next one';
    switch (msg.t) {
      case 'hello': return this.connect(memberId, msg.name) && 'You can’t rejoin this room';
      case 'ping': return null;
      case 'claim': return this.claim(m, msg.team);
      case 'settings': return isHost ? this.updateSettings(msg.settings) : 'Only the host can change settings';
      case 'start': return isHost ? this.start() : 'Only the host can start';
      case 'retain': return m.team === msg.team || (this.local && this.ret?.teams.includes(msg.team)) ? this.retain(msg.team, msg.keep) : 'That is not your franchise';
      case 'lock': return m.team === msg.team || (this.local && this.ret?.teams.includes(msg.team)) ? this.lock(msg.team, msg.on) : 'That is not your franchise';
      case 'retentionClock': return isHost ? this.retentionClock(msg) : 'Only the host can change the clock';
      case 'begin': return isHost ? this.begin() : 'Only the host can start the auction';
      case 'bid': return m.team === msg.team ? this.acting(m, this.humanBid(msg.team, msg.amountLakh)) : 'That is not your franchise';
      case 'pass': return m.team === msg.team ? this.acting(m, this.pass(msg.team)) : 'That is not your franchise';
      case 'rtm': return m.team === msg.team ? this.acting(m, this.humanRtm(msg.team, msg)) : 'That is not your franchise';
      case 'autopass': return m.team === msg.team ? this.setAutoPass(m, msg.on) : 'That is not your franchise';
      case 'cantBid': return this.setCantBid(m, msg.mode);
      case 'stars': this.stars.set(m.id, new Set(msg.ids.slice(0, 300))); return null;
      case 'sim': return isHost ? this.sim(msg.until) : 'Only the host can skip ahead';
      case 'pause': return isHost ? this.pause() : 'Only the host can pause';
      case 'resume': return isHost ? this.resume() : 'Only the host can resume';
      case 'vote': return this.vote(m, msg.team);
      case 'rematch': return isHost ? this.rematch() : 'Only the host can start a new auction';
    }
    if (this.local) return 'Only in online rooms';
    switch (msg.t) {
      case 'spectate': return this.spectate(m);
      case 'takeover': return this.askTakeover(m, msg.team);
      case 'chat': return this.sayAs(m, msg.text);
      case 'react': return this.react(m, msg.emoji);
      case 'takeoverAnswer': case 'mute': case 'toSpectator': case 'remove': case 'makeHost':
        return isHost ? this.hostAction(m, msg) : 'Only the host can do that';
    }
  }

  // ---------- spectators and takeovers ----------

  private spectate(m: Member): string | null {
    if (m.role) return null;
    if (this.settings.league) return 'Your club is yours for the season';
    if (this.stage !== 'lobby') return 'You can only switch to watching in the lobby';
    if (m.id === this.hostId) return 'Hand host to someone else first';
    return this.toSpectator(m);
  }

  private toSpectator(m: Member): string | null {
    if (m.role) return null;
    if (this.spectators().length >= MAX_SPECTATORS) return `There are already ${MAX_SPECTATORS} spectators`;
    this.release(m);
    m.role = 'spectator';
    this.changed(false);
    this.checkFastResolve();
    return null;
  }

  /** Take a member's franchise away. In the auction the AI runs it from the next lot; in the retention round, at once. */
  private release(m: Member): void {
    const team = m.team;
    m.team = null;
    delete m.standIn;
    delete m.autoPass;
    const r = this.ret;
    if (!team || this.stage !== 'retention' || !r) return;
    r.teams = r.teams.filter(t => t !== team);
    r.locked.delete(team);
    delete r.drafts[team];
    if (r.teams.every(t => r.locked.has(t))) this.finishRetention();
  }

  private askTakeover(m: Member, team: TeamId | null): string | null {
    const mine = (r: TakeoverRequest) => r.id === m.id;
    if (team === null) {
      this.requests = this.requests.filter(r => !mine(r));
      this.changed(false);
      return null;
    }
    if (this.settings.league) return 'Clubs belong to the league’s owners';
    if (this.stage === 'lobby') return 'Claim a franchise in the lobby instead';
    if (this.stage === 'results') return 'The auction is over';
    if (m.team) return `You already run ${m.team}`;
    if (!getSeasonMeta(this.settings.season).teams.some(t => t.id === team)) return 'Unknown franchise';
    const holder = this.members.find(x => x.team === team);
    if (holder) return `${team} is ${holder.name}’s`;
    if (this.requests.some(r => r.ok && r.team === team && !mine(r))) return `${team} is already promised to someone`;
    if (m.role && this.players().length >= MAX_PLAYERS) return `There are already ${MAX_PLAYERS} players`;
    this.requests = [...this.requests.filter(r => !mine(r)), { id: m.id, name: m.name, team, ok: this.settings.takeovers === 'open' || m.id === this.hostId }];
    this.changed(false);
    return null;
  }

  // ---------- host controls ----------

  private hostAction(host: Member, msg: Extract<ClientMsg, { t: 'takeoverAnswer' | 'mute' | 'toSpectator' | 'remove' | 'makeHost' }>): string | null {
    if (msg.t === 'takeoverAnswer') {
      const r = this.requests.find(x => x.id === msg.id);
      if (!r) return 'That request is gone';
      if (!msg.ok) this.requests = this.requests.filter(x => x !== r);
      else if (this.requests.some(x => x.ok && x !== r && x.team === r.team)) return `${r.team} is already promised to someone`;
      else r.ok = true;
      this.changed(false);
      return null;
    }
    const m = this.members.find(x => x.id === msg.id);
    if (!m) return 'They’ve left the room';
    if (m === host) return 'You can’t do that to yourself';
    if (this.settings.league && m.team && (msg.t === 'remove' || msg.t === 'toSpectator')) return `${m.name} owns a club in this league`;
    switch (msg.t) {
      case 'mute':
        if (msg.on) this.muted.add(m.id); else this.muted.delete(m.id);
        this.changed(false);
        return null;
      case 'toSpectator': return this.toSpectator(m);
      case 'makeHost':
        if (m.role) return `${m.name} is watching. The host has to be a player`;
        if (!m.online) return `${m.name} isn’t connected`;
        this.hostId = m.id;
        this.say(`${m.name} is the host now`);
        this.changed(false);
        return null;
      case 'remove':
        this.banned.add(m.id);
        this.release(m);
        this.drop(m);
        this.say(`${m.name} was removed by the host`);
        this.hooks.onRemoved?.(m.id);
        this.changed(false);
        this.checkFastResolve();
        return null;
    }
  }

  // ---------- chat ----------

  private sayAs(m: Member, raw: unknown): string | null {
    if (this.muted.has(m.id)) return 'The host has muted you';
    if (typeof raw !== 'string' || !raw.trim()) return null;
    const now = this.sched.now();
    if (now - (this.lastChat.get(m.id) ?? -Infinity) < CHAT_GAP_MS) return 'One message a second, please';
    const text = cleanChat(raw);
    if (!text) return 'Links aren’t allowed in chat';
    this.lastChat.set(m.id, now);
    this.addChat(m.id, m.name, text);
    return null;
  }

  /** A line from the room itself. */
  private say(text: string): void { if (!this.local) this.addChat(null, '', text); }

  private addChat(from: string | null, name: string, text: string): void {
    const msg: ChatMsg = { id: (this.chat[this.chat.length - 1]?.id ?? 0) + 1, from, name, text, at: this.sched.now() };
    this.chat = [...this.chat, msg].slice(-CHAT_KEEP);
    this.hooks.onChat?.(msg);
  }

  private react(m: Member, emoji: Reaction): string | null {
    if (!REACTIONS.includes(emoji)) return 'Unknown reaction';
    const now = this.sched.now();
    if (now - (this.lastReact.get(m.id) ?? -Infinity) < REACT_GAP_MS) return null;
    this.lastReact.set(m.id, now);
    this.hooks.onReact?.({ from: m.id, name: m.name, emoji });
    return null;
  }

  // ---------- the Live rooms list ----------

  /** This room as the Live rooms list shows it, or null if it shouldn't be there. */
  listing(): RoomListing | null {
    if (this.local || this.settings.visibility !== 'public' || this.stage === 'results' || !this.members.some(m => m.online)) return null;
    const teams = getSeasonMeta(this.settings.season).teams.length;
    const taken = this.members.filter(m => m.team).length;
    if (this.stage !== 'lobby' && taken >= teams) return null;
    const s = this.state;
    return {
      code: this.id.toUpperCase(), season: this.settings.season, host: this.host()?.name ?? '',
      players: this.players().filter(m => this.here(m)).length, spectators: this.spectators().filter(m => m.online).length, taken, teams,
      stage: this.stage === 'lobby' ? 'lobby' : this.stage === 'retention' || this.stage === 'reveal' ? 'retention' : 'auction',
      ...(s ? { lot: Math.min(s.cursor + 1, s.order.length), lots: s.order.length } : {}),
    };
  }

  // ---------- auto-pass ----------

  /** A member did something on this lot: they're here. Away auto-pass ends; a chosen one stays. */
  private acting(m: Member, err: string | null): string | null {
    if (err) return err;
    this.acted.add(m.id);
    this.idle.set(m.id, 0);
    if (m.autoPass === 'away') { delete m.autoPass; this.changed(false); }
    return null;
  }

  private setAutoPass(m: Member, on: boolean): string | null {
    if (on) m.autoPass = 'on'; else delete m.autoPass;
    this.idle.set(m.id, 0);
    if (on) this.applyAutoPass(m);
    this.changed(false);
    this.checkFastResolve();
    return null;
  }

  private setCantBid(m: Member, mode: unknown): string | null {
    if (mode !== 'speed' && mode !== 'watch') return 'Unknown setting';
    for (const x of this.local ? this.members : [m]) {
      if (mode === 'watch') x.cantBid = 'watch'; else delete x.cantBid;
    }
    this.changed(false);
    this.checkFastResolve();
    return null;
  }

  /** Pass for a member on auto-pass, unless (chosen auto-pass only) the player is starred or the team needs his role. */
  private applyAutoPass(m: Member): void {
    const s = this.state;
    if (!s?.lot || s.lot.status !== 'open' || !m.team || !m.autoPass || !s.teams[m.team]?.human) return;
    if (s.lot.leader === m.team) return;
    if (m.autoPass === 'on') {
      const p = player(this.data, s.lot.playerId);
      if (this.stars.get(m.id)?.has(p.id) || needsRole(this.data, s.teams[m.team]!, p.role)) return;
    }
    this.passed.add(m.team);
  }

  /** The hammer fell on the full timer: anyone who could have bid and did nothing moves closer to auto-pass. */
  private countIdle(): void {
    if (this.local) return; // a shared screen has nobody to be away
    const waiting = new Set(this.activeHumans());
    for (const m of this.members) {
      if (!m.team || !m.online || this.acted.has(m.id) || !waiting.has(m.team)) continue;
      const n = (this.idle.get(m.id) ?? 0) + 1;
      this.idle.set(m.id, n);
      if (n >= AWAY_LOTS && !m.autoPass) m.autoPass = 'away';
    }
  }

  private claim(m: Member, team: TeamId | null): string | null {
    if (this.settings.league) return 'Clubs are fixed in a league auction';
    if (this.stage !== 'lobby') return 'Franchises are locked once the auction starts';
    if (team !== null) {
      if (!getSeasonMeta(this.settings.season).teams.some(t => t.id === team)) return 'Unknown franchise';
      const holder = this.members.find(x => x.team === team);
      if (holder && holder !== m) return `${holder.name} already has ${team}`;
    }
    if (m.role && team !== null) {
      if (this.players().length >= MAX_PLAYERS) return `There are already ${MAX_PLAYERS} players`;
      delete m.role;
    }
    m.team = team;
    this.changed(false);
    return null;
  }

  private updateSettings(all: Partial<RoomSettings>): string | null {
    // a league's rules come with it: only the speed is the host's to choose
    const s: Partial<RoomSettings> = this.settings.league ? { ...(all.speed ? { speed: all.speed } : {}) } : all;
    if (this.stage !== 'lobby' && (s.season !== undefined || s.realism !== undefined)) return 'Season and realism are set before the auction starts';
    if (this.stage !== 'lobby' && s.draft !== undefined) return 'The draft rules are set before the auction starts';
    if (s.season !== undefined && (availableSeasons.includes(s.season) || draftSeasons().includes(s.season)) && s.season !== this.settings.season) {
      this.settings.season = s.season;
      // franchises differ by era (Delhi Daredevils, Kings XI Punjab, eight-team seasons): drop claims that no longer exist
      const teams = getSeasonMeta(s.season).teams.map(t => t.id);
      for (const m of this.members) if (m.team && !teams.includes(m.team)) m.team = null;
    }
    if (typeof s.realism === 'number' && Number.isFinite(s.realism)) this.settings.realism = Math.max(0, Math.min(1, s.realism));
    // the draft's rules, made valid for its pool (an "as of" year has a smaller one); none for a real season
    if (isDraft(this.settings.season)) {
      const meta = getSeasonMeta(this.settings.season);
      const asked: Partial<Record<string, unknown>> = s.draft && typeof s.draft === 'object' ? (s.draft as unknown as Record<string, unknown>) : {};
      const num = (k: 'squad' | 'overseas' | 'overseasXI' | 'purseLakh') => { const v = asked[k]; return typeof v === 'number' && Number.isFinite(v) ? { [k]: v } : {}; };
      this.settings.draft = draftRules({ ...this.settings.draft, ...num('squad'), ...num('overseas'), ...num('overseasXI'), ...num('purseLakh') }, meta.pool, meta.teams.length);
    } else delete this.settings.draft;
    if ((s.retentions === 'real' || s.retentions === 'pick') && this.stage === 'lobby') this.settings.retentions = s.retentions;
    if (!this.local && (s.visibility === 'public' || s.visibility === 'private')) this.settings.visibility = s.visibility;
    if (!this.local && (s.takeovers === 'ask' || s.takeovers === 'open')) this.settings.takeovers = s.takeovers;
    if (s.speed && SPEEDS.includes(s.speed)) {
      this.settings.speed = s.speed;
      if (this.stage === 'bidding') { this.totalMs = this.hammerMs(); this.deadline = Math.min(this.deadline, this.sched.now() + this.totalMs); this.schedule(); }
    }
    this.changed(false);
    return null;
  }

  /** Local play: set everything up front, before members join. */
  updateSettingsDirect(s: Partial<RoomSettings>): void { this.updateSettings(s); }

  // ---------- flow ----------

  start(): string | null {
    if (this.stage !== 'lobby') return 'The auction has already started';
    if (!this.members.some(m => m.team)) return 'Pick a franchise first';
    this.settleStandIns();
    const humans = this.humans();
    const seed = this.seed ?? `${this.id}:${Math.floor(this.random() * 1e9)}`;
    this.votes = {};
    const base = this.base;
    const inRound = humans.filter(t => squadOf(base, t));
    if (this.settings.retentions === 'pick' && hasRetentionRound(base) && inRound.length) {
      this.ret = { teams: inRound, drafts: Object.fromEntries(inRound.map(t => [t, realKeep(base, t)])), locked: new Set(), seed };
      this.stage = 'retention';
      if (!this.local) {
        this.totalMs = RETENTION_MS;
        this.deadline = this.sched.now() + RETENTION_MS;
        this.armRetentionClock();
      }
      this.changed(true);
      return null;
    }
    // the draft has no real prices to anchor to: its AI is the one sim:draft tunes, at realism 0
    this.state = createAuction(base, { realism: base.draft ? 0 : this.settings.realism, humans }, seed);
    this.startLot();
    return null;
  }

  private humans(): TeamId[] { return this.members.filter(m => m.team && !m.standIn).map(m => m.team!); }

  // ---------- retention round ----------

  private armRetentionClock(): void {
    this.sched.clear(this.timers.hammer);
    this.timers.hammer = this.sched.set(() => this.finishRetention(), Math.max(0, this.deadline - this.sched.now()));
  }

  private retain(team: TeamId, keep: unknown): string | null {
    const r = this.ret;
    if (this.stage !== 'retention' || !r) return 'The retention round is over';
    if (!r.teams.includes(team)) return 'Your franchise has no squad to retain from';
    if (r.locked.has(team)) return 'Unlock to make changes';
    if (!Array.isArray(keep) || keep.length > 60 || keep.some(id => typeof id !== 'string')) return 'Bad retention list';
    const sq = squadOf(this.base, team)!;
    const ids = [...new Set(keep as string[])];
    if (ids.some(id => !sq.players.some(p => p.id === id && choosable(p)))) return 'That player is not yours to keep';
    r.drafts[team] = ids;
    this.changed(false);
    return null;
  }

  private lock(team: TeamId, on: boolean): string | null {
    const r = this.ret;
    if (this.stage !== 'retention' || !r) return 'The retention round is over';
    if (!r.teams.includes(team)) return 'Your franchise has no squad to retain from';
    if (on) {
      const chk = checkRetention(this.base, team, r.drafts[team] ?? []);
      if (chk.errors.length) return chk.errors[0]!;
      r.locked.add(team);
    } else r.locked.delete(team);
    this.changed(false);
    if (r.teams.every(t => r.locked.has(t))) this.finishRetention();
    return null;
  }

  private retentionClock(msg: { addMs?: number; end?: boolean }): string | null {
    if (this.stage !== 'retention' || !this.ret) return 'The retention round is over';
    if (msg.end) { this.finishRetention(); return null; }
    if (this.local) return null;
    const add = typeof msg.addMs === 'number' && Number.isFinite(msg.addMs) ? Math.max(0, Math.min(RETENTION_ADD_MS * 5, msg.addMs)) : RETENTION_ADD_MS;
    const now = this.sched.now();
    this.deadline = Math.min(now + RETENTION_MAX_MS, Math.max(now, this.deadline) + add);
    this.totalMs = Math.max(this.totalMs, this.deadline - now);
    this.armRetentionClock();
    this.changed(false);
    return null;
  }

  /** Time's up, or everyone locked in: anyone not locked gets their real choices; the AI picks; then the reveal. */
  private finishRetention(): void {
    const r = this.ret;
    if (this.stage !== 'retention' || !r) return;
    this.clearTimers();
    const base = this.base;
    const final: Retentions = {};
    // The AI's own choices (realism below 0.5) are random but repeatable: seeded from the auction's seed.
    const rng = { rngState: seedFrom(`${r.seed}:retention`) };
    for (const t of base.teams) {
      if (!squadOf(base, t.id)) continue;
      if (r.teams.includes(t.id)) {
        const draft = r.drafts[t.id] ?? [];
        final[t.id] = r.locked.has(t.id) && !checkRetention(base, t.id, draft).errors.length ? draft : realKeep(base, t.id);
      } else final[t.id] = aiRetention(base, t.id, this.settings.realism, () => next(rng));
    }
    r.final = final;
    this.stage = 'reveal';
    this.deadline = 0;
    this.changed(true);
  }

  private begin(): string | null {
    const r = this.ret;
    if (this.stage !== 'reveal' || !r?.final) return 'Nothing to start';
    this.settleStandIns();
    this.state = createAuction(this.base, { realism: this.settings.realism, humans: this.humans() }, r.seed, r.final);
    this.ret = null;
    this.startLot();
    return null;
  }

  private hammerMs(): number {
    return Math.round(HAMMER_MS[this.settings.speed] * (this.state?.round === 2 ? 0.6 : 1));
  }

  private startLot(keepEvent = false): void {
    const s = this.state!;
    this.clearTimers();
    this.handover();
    this.auctionRev++;
    if (s.phase === 'finished' || !s.lot) return this.toResults();
    this.passed.clear();
    this.acted.clear();
    this.quick = null;
    for (const m of this.members) this.applyAutoPass(m);
    this.totalMs = this.hammerMs();
    if (!keepEvent) this.emit({ kind: 'lot', playerId: s.lot.playerId });
    if (this.pauseRequested) {
      this.pauseRequested = false;
      this.stage = 'paused';
      this.pausedRemaining = this.totalMs;
      this.changed(true);
      return;
    }
    this.stage = 'bidding';
    this.deadline = this.sched.now() + this.totalMs;
    this.schedule();
    this.changed(true);
    this.checkFastResolve();
  }

  /** (Re)arm the hammer and, if an AI team wants in, its next bid. */
  private schedule(): void {
    const s = this.state;
    if (!s || this.stage !== 'bidding') return;
    this.sched.clear(this.timers.ai);
    this.sched.clear(this.timers.hammer);
    const remaining = Math.max(0, this.deadline - this.sched.now());
    this.timers.hammer = this.sched.set(() => this.hammer(), remaining);
    if (aiWantsToBid(this.data, s)) {
      // Quick-fire franchises jump in sooner, patient ones let the clock run (personality.ts).
      const quickest = Math.min(...aiCandidates(this.data, s).map(id => reaction(personalityOf(id))));
      const delay = Math.min((0.2 + 0.5 * this.random()) * quickest * this.totalMs, Math.max(0, remaining - 180));
      this.timers.ai = this.sched.set(() => this.aiTurn(), delay);
    }
  }

  private aiTurn(): void {
    const s = this.state;
    if (!s || this.stage !== 'bidding') return;
    const team = aiStep(this.data, s);
    if (team) this.afterBid(team);
    else this.schedule(); // a team hesitated and dropped out; others may still want in
  }

  private humanBid(team: TeamId, amountLakh: number): string | null {
    const s = this.state;
    if (!s || this.stage !== 'bidding' || !s.lot || s.lot.status !== 'open') return 'Bidding is closed for this lot';
    const next = nextBidLakh(this.data, s);
    if (amountLakh !== next) return 'Someone got there first';
    const r = engineBid(this.data, s, team);
    if (!r.ok) return refusalText(r.reason);
    this.passed.delete(team);
    this.afterBid(team);
    return null;
  }

  private afterBid(team: TeamId): void {
    const s = this.state!;
    this.deadline = this.sched.now() + this.totalMs;
    this.emit({ kind: 'bid', team, amountLakh: s.lot!.bidLakh! });
    this.schedule();
    this.changed(false);
    this.checkFastResolve();
  }

  private pass(team: TeamId): string | null {
    if (this.stage !== 'bidding' && this.stage !== 'paused') return null;
    this.passed.add(team);
    this.changed(false);
    this.checkFastResolve();
    return null;
  }

  /** Human teams that could still bid on this lot: online, not passed, not already leading. */
  activeHumans(): TeamId[] {
    const s = this.state;
    if (!s?.lot || s.lot.status !== 'open') return [];
    return this.members
      .filter(m => m.team && this.here(m) && !this.passed.has(m.team) && s.lot!.leader !== m.team && s.teams[m.team]?.human)
      .map(m => m.team!)
      .filter(t => canBid(this.data, s, t).ok);
  }

  /** Human franchises that can't bid on the open lot whatever they do, and why. */
  blockedHumans(): Partial<Record<TeamId, BlockReason>> {
    const s = this.state;
    const out: Partial<Record<TeamId, BlockReason>> = {};
    if (!s?.lot || s.lot.status !== 'open') return out;
    for (const m of this.members) {
      if (!m.team || !s.teams[m.team]?.human || s.lot.leader === m.team) continue;
      const r = canBid(this.data, s, m.team);
      if (!r.ok && isBlock(r.reason)) out[m.team] = r.reason;
    }
    return out;
  }

  /**
   * If no human is in the running and no human leads, settle the lot among the AI teams at once,
   * unless someone who can't bid on it chose to watch such lots (and hasn't passed on this one).
   */
  private checkFastResolve(): void {
    const s = this.state;
    if (!s || this.stage !== 'bidding' || !s.lot || s.lot.status !== 'open') return;
    if (this.activeHumans().length) return;
    if (s.lot.leader && s.teams[s.lot.leader]?.human) return;
    const blocked = this.blockedHumans();
    const watching = this.members.some(m => m.team && this.here(m) && m.cantBid === 'watch' && blocked[m.team] && !this.passed.has(m.team));
    if (watching) return;
    const anyHumanCould = this.members.some(m => m.team && canBid(this.data, s, m.team).ok);
    this.quick = Object.keys(blocked).length ? blocked : null;
    simulateLot(this.data, s, false);
    this.afterHammer(anyHumanCould ? 0.6 : 0.35, this.quick ? QUICK_REVEAL_MS[this.settings.speed] : 0);
  }

  /** The human franchises that couldn't bid on the lot being settled at once, for the reveal. */
  private quick: Partial<Record<TeamId, BlockReason>> | null = null;

  private hammer(): void {
    const s = this.state;
    if (!s || this.stage !== 'bidding') return;
    this.countIdle();
    closeLot(this.data, s);
    this.afterHammer(1);
  }

  /** After the hammer: an RTM decision if one is due, else SOLD / UNSOLD. */
  private afterHammer(scale: number, minMs = 0): void {
    const s = this.state!;
    this.rtmScale = scale;
    this.rtmMinMs = minMs;
    if (s.lot?.status !== 'rtm') return this.reveal(scale, minMs);
    this.rtmStep();
  }

  private rtmScale = 1;
  private rtmMinMs = 0;

  /** Run the pending RTM step: the AI decides after a beat, a human gets RTM_MS (an offline human counts as no). */
  private rtmStep(): void {
    const s = this.state!;
    const lot = s.lot!;
    if (lot.status !== 'rtm') return this.reveal(this.rtmScale, this.rtmMinMs);
    this.clearTimers();
    this.stage = 'rtm';
    this.auctionRev++;
    const actor = rtmActor(s)!;
    this.emit({ kind: 'rtm', playerId: lot.playerId, team: lot.rtm!.team, stage: lot.rtm!.stage, priceLakh: lot.rtm!.priceLakh });
    const human = s.teams[actor]!.human && this.members.some(m => m.team === actor && this.here(m));
    if (human) {
      this.totalMs = RTM_MS[this.settings.speed];
      this.deadline = this.sched.now() + this.totalMs;
      this.timers.hammer = this.sched.set(() => this.rtmApply(defaultRtm(s)), this.totalMs);
    } else {
      this.deadline = 0;
      const ms = Math.round(HAMMER_MS[this.settings.speed] * (0.3 + 0.25 * this.random()));
      this.timers.ai = this.sched.set(() => this.rtmApply(s.teams[actor]!.human ? defaultRtm(s) : aiRtmAction(this.data, s) ?? defaultRtm(s)), ms);
    }
    this.changed(true);
  }

  private rtmApply(action: RtmAction): void {
    const s = this.state;
    if (!s || this.stage !== 'rtm') return;
    if (!rtmDecide(this.data, s, action)) settleRtm(this.data, s);
    this.rtmStep();
  }

  private humanRtm(team: TeamId, msg: { use?: boolean; toLakh?: number | null }): string | null {
    const s = this.state;
    if (!s || this.stage !== 'rtm' || s.lot?.status !== 'rtm') return 'No Right to Match decision is open';
    if (rtmActor(s) !== team) return 'It is not your call';
    const stage = s.lot.rtm!.stage;
    const action: RtmAction = stage === 'raise' ? { kind: 'raise', toLakh: msg.toLakh ?? null } : { kind: stage, use: !!msg.use };
    if (stage === 'raise' && typeof msg.toLakh === 'number' && msg.toLakh > rtmMaxRaise(this.data, s)) return 'Not enough purse left for that raise';
    this.rtmApply(action);
    return null;
  }

  private reveal(scale: number, minMs = 0): void {
    const s = this.state!;
    const lot = s.lot!;
    this.clearTimers();
    this.stage = 'hammer';
    this.auctionRev++;
    const last = s.log[s.log.length - 1];
    const quick = this.quick ? { quick: this.quick } : {};
    this.emit(lot.status === 'sold'
      ? { kind: 'sold', playerId: lot.playerId, team: lot.leader!, priceLakh: lot.bidLakh!, ...(last?.kind === 'sold' && last.rtm ? { rtm: true } : {}), ...quick }
      : { kind: 'unsold', playerId: lot.playerId, ...quick });
    this.timers.next = this.sched.set(() => this.advance(), Math.max(minMs, Math.round(REVEAL_MS[this.settings.speed] * scale)));
    this.changed(true);
  }

  private advance(): void {
    const s = this.state;
    if (!s || this.stage !== 'hammer') return;
    // Nobody is connected (a lone player refreshing, everyone gone): the next lot waits for whoever comes back.
    if (!this.local && this.members.length && !this.members.some(m => m.online)) { this.held = true; return; }
    this.held = false;
    nextLot(this.data, s);
    this.startLot();
  }

  private sim(until: 'set' | 'end'): string | null {
    const s = this.state;
    if (!s || !['bidding', 'rtm', 'hammer', 'paused'].includes(this.stage)) return 'Nothing to skip';
    if (this.settings.league && this.members.some(m => m.team && m.id !== this.hostId && (m.online || this.sched.now() - (this.offlineAt.get(m.id) ?? 0) < SKIP_AFTER_MS))) return 'A league’s auction is played out. You can only skip ahead when every other owner has been gone for five minutes';
    this.clearTimers();
    const before = s.log.length;
    if (until === 'end') simulateUntil(this.data, s, () => false);
    else {
      const startRound = s.round;
      const set = s.lot ? player(this.data, s.lot.playerId).set : '';
      simulateUntil(this.data, s, p => s.round !== startRound || p.set !== set);
    }
    this.emit({ kind: 'sim', lots: s.log.length - before });
    this.pauseRequested = false;
    this.startLot(true);
    return null;
  }

  private pause(): string | null {
    if (this.stage === 'bidding') {
      this.clearTimers();
      this.pausedRemaining = Math.max(800, this.deadline - this.sched.now());
      this.stage = 'paused';
      this.changed(false);
    } else if (this.stage === 'hammer' || this.stage === 'rtm') {
      this.pauseRequested = true;
    }
    return null;
  }

  private resume(): string | null {
    this.pauseRequested = false;
    if (this.stage !== 'paused') return null;
    this.stage = 'bidding';
    this.deadline = this.sched.now() + Math.max(this.pausedRemaining, 1200);
    this.schedule();
    this.changed(false);
    this.checkFastResolve();
    return null;
  }

  private toResults(): void {
    this.clearTimers();
    this.stage = 'results';
    this.emit({ kind: 'finished' });
    this.changed(true);
  }

  private vote(m: Member, team: TeamId): string | null {
    if (this.stage !== 'results') return 'Voting opens when the auction ends';
    if (m.team === team) return 'You can’t vote for your own squad';
    if (!this.state?.teams[team]) return 'Unknown franchise';
    this.votes[m.id] = team;
    this.changed(false);
    return null;
  }

  private rematch(): string | null {
    if (this.settings.league) return 'A league has one auction';
    this.clearTimers();
    this.stage = 'lobby';
    this.state = null;
    this.ret = null;
    this.votes = {};
    this.event = null;
    this.passed.clear();
    this.requests = [];
    this.held = false;
    for (const m of this.members) { delete m.standIn; if (this.away(m)) m.team = null; }
    for (const m of this.members.slice()) if (this.away(m) && m.id !== this.hostId) this.drop(m);
    this.changed(true);
    return null;
  }

  // ---------- helpers ----------

  private emit(e: GameEvent): void { this.event = { ...e, seq: ++this.eventSeq }; }

  private clearTimers(): void {
    this.sched.clear(this.timers.ai);
    this.sched.clear(this.timers.hammer);
    this.sched.clear(this.timers.next);
    this.timers = {};
  }

  private changed(auctionChanged: boolean): void {
    this.seq++;
    if (auctionChanged) this.auctionRev++;
    this.onChange?.(this, auctionChanged);
  }

  /** Stop all timers, e.g. when the room is torn down. */
  dispose(): void { this.clearTimers(); this.sched.clear(this.presence); this.presence = undefined; }

  // ---------- views & persistence ----------

  /**
   * The view for one member (online rooms: retention drafts are private to their franchise), or for
   * everyone at a shared screen (local) or the reveal.
   */
  view(includeAuction: boolean, forMember?: string): RoomView {
    const s = this.state;
    const lot: PublicLot | null = s?.lot ? { playerId: s.lot.playerId, bidLakh: s.lot.bidLakh, leader: s.lot.leader, bids: s.lot.bids.slice(-12), status: s.lot.status } : null;
    if (lot && s?.lot?.rtm) lot.rtm = { ...s.lot.rtm, ...(s.lot.rtm.stage === 'raise' ? { maxRaiseLakh: rtmMaxRaise(this.data, s) } : {}) };
    const v: RoomView = {
      id: this.id,
      hostId: this.local ? (this.members[0]?.id ?? null) : this.hostId,
      settings: { ...this.settings },
      members: this.members.map(m => ({ ...m, ...(this.muted.has(m.id) ? { muted: true as const } : {}) })),
      stage: this.stage,
      auctionRev: this.auctionRev,
      lot,
      clock: this.stage === 'bidding' || (this.stage === 'rtm' && this.deadline > this.sched.now()) || (this.stage === 'retention' && this.deadline > 0) ? { remainingMs: Math.max(0, this.deadline - this.sched.now()), totalMs: this.totalMs }
        : this.stage === 'paused' ? { remainingMs: this.pausedRemaining, totalMs: this.totalMs } : null,
      passed: [...this.passed],
      event: this.event,
      votes: { ...this.votes },
      seq: this.seq,
    };
    if (!this.local) v.online = { requests: this.requests.map(r => ({ ...r })) };
    if (includeAuction) v.auction = s ? publicAuction(s) : null;
    const r = this.ret;
    if (r && (this.stage === 'retention' || this.stage === 'reveal')) {
      const mine = this.local ? r.teams : this.members.find(m => m.id === forMember)?.team ? [this.members.find(m => m.id === forMember)!.team!] : [];
      const rv: RetentionView = { teams: [...r.teams], locked: [...r.locked], drafts: {} };
      for (const t of mine) if (r.drafts[t]) rv.drafts[t] = [...r.drafts[t]!];
      if (r.final) rv.final = structuredClone(r.final);
      v.retention = rv;
    }
    return v;
  }

  snapshot(): Snapshot {
    return {
      v: 1, id: this.id, hostId: this.hostId, settings: { ...this.settings }, members: this.members.map(m => ({ ...m })),
      stage: this.stage, state: this.state ? structuredClone(this.state) : null, passed: [...this.passed], votes: { ...this.votes },
      remainingMs: this.stage === 'bidding' || this.stage === 'retention' ? Math.max(0, this.deadline - this.sched.now()) : this.stage === 'paused' ? this.pausedRemaining : this.totalMs,
      auctionRev: this.auctionRev, seq: this.seq,
      stars: Object.fromEntries([...this.stars].map(([id, set]) => [id, [...set]])),
      ...(this.ret ? { retention: { teams: [...this.ret.teams], drafts: structuredClone(this.ret.drafts), locked: [...this.ret.locked], ...(this.ret.final ? { final: structuredClone(this.ret.final) } : {}), seed: this.ret.seed } } : {}),
      ...(this.local ? {} : { chat: this.chat, requests: this.requests.map(r => ({ ...r })), banned: [...this.banned], muted: [...this.muted], derivedIds: true, ...(this.leagueHost ? { leagueHost: this.leagueHost } : {}) }),
    };
  }

  /** Load a snapshot. A running auction comes back paused so nobody loses a lot to the clock. */
  restore(snap: Snapshot, opts: { keepOnline?: boolean } = {}): void {
    this.clearTimers();
    this.hostId = snap.hostId;
    this.leagueHost = snap.leagueHost ?? null;
    this.settings = { ...snap.settings, retentions: snap.settings.retentions ?? 'real' };
    this.ret = snap.retention ? { teams: snap.retention.teams, drafts: snap.retention.drafts, locked: new Set(snap.retention.locked), ...(snap.retention.final ? { final: snap.retention.final } : {}), seed: snap.retention.seed } : null;
    this.members = snap.members.map(m => ({ ...m, online: opts.keepOnline ? m.online : false }));
    this.state = snap.state;
    this.passed = new Set(snap.passed);
    this.votes = { ...snap.votes };
    this.stars = new Map(Object.entries(snap.stars ?? {}).map(([id, ids]) => [id, new Set(ids)]));
    this.idle.clear();
    this.chat = [...(snap.chat ?? [])];
    this.requests = [...(snap.requests ?? [])];
    this.banned = new Set(snap.banned ?? []);
    this.muted = new Set(snap.muted ?? []);
    // Everyone gets AWAY_MS from now to come back to their seat.
    this.since.clear();
    this.offlineAt = new Map(this.members.filter(m => !m.online).map(m => [m.id, this.sched.now()]));
    this.held = false;
    this.armPresence();
    this.auctionRev = snap.auctionRev + 1;
    this.seq = snap.seq;
    this.stage = snap.stage;
    if (this.stage === 'retention' && this.ret && !this.local) {
      // Back from a restart: the clock carries on, with at least half a minute to go.
      this.totalMs = Math.max(RETENTION_MS, snap.remainingMs);
      this.deadline = this.sched.now() + Math.max(30_000, snap.remainingMs);
      this.armRetentionClock();
    } else if ((this.stage === 'retention' || this.stage === 'reveal') && !this.ret) this.stage = 'lobby';
    if (this.state && (this.stage === 'bidding' || this.stage === 'rtm' || this.stage === 'hammer' || this.stage === 'paused')) {
      if (this.state.lot?.status === 'rtm') settleRtm(this.data, this.state);
      if (this.state.lot && this.state.lot.status !== 'open') nextLot(this.data, this.state);
      if (this.state.phase === 'finished' || !this.state.lot) { this.stage = 'results'; }
      else {
        this.handover();
        this.totalMs = this.hammerMs();
        this.stage = 'paused';
        this.pausedRemaining = snap.stage === 'hammer' ? this.totalMs : Math.max(1500, snap.remainingMs);
      }
    }
    this.changed(true);
  }
}

export function publicAuction(s: AuctionState): PublicAuction {
  const teams: PublicAuction['teams'] = {};
  for (const t of Object.values(s.teams)) teams[t.id] = { id: t.id, human: t.human, purseLakh: t.purseLakh, startPurseLakh: t.startPurseLakh };
  return { season: s.season, realism: s.settings.realism, round: s.round, order: s.order, cursor: s.cursor, teams, log: s.log, phase: s.phase, ...(s.retentions ? { retentions: s.retentions } : {}) };
}

/** The no-decision default when an RTM clock runs out: don't use it, don't raise. */
const isBlock = (r: string | undefined): r is BlockReason => r === 'overseas-full' || r === 'squad-full' || r === 'purse';

function defaultRtm(s: AuctionState): RtmAction {
  const stage = s.lot!.rtm!.stage;
  return stage === 'raise' ? { kind: 'raise', toLakh: null } : { kind: stage, use: false };
}

export function refusalText(reason: string): string {
  switch (reason) {
    case 'already-leading': return 'You already hold the top bid';
    case 'squad-full': return 'Your squad is full';
    case 'overseas-full': return 'No overseas slots left';
    case 'purse': return 'Not enough purse left to fill a full squad';
    case 'no-open-lot': case 'not-running': return 'Bidding is closed for this lot';
    default: return 'Bid not allowed';
  }
}
