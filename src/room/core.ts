// A room: the auction engine plus the hammer clock, the AI's timing, seats and votes.
//
// The same class runs on the PartyKit server for online rooms and inside the browser for solo and
// shared-screen play, so there is exactly one implementation of the game flow. It has no I/O: the
// host environment gives it a scheduler and calls broadcast hooks.

import { aiCandidates, aiRtmAction, aiStep, aiWantsToBid, bid as engineBid, canBid, closeLot, createAuction, needsRole, nextBidLakh, nextLot, player, rtmActor, rtmDecide, rtmMaxRaise, settleRtm, simulateLot, simulateUntil, type RtmAction } from '../engine/auction';
import type { AuctionState, PlayerId, SeasonData, TeamId } from '../engine/types';
import { personalityOf, reaction } from '../engine/personality';
import { availableSeasons, getSeason, getSeasonMeta, latestSeason } from '../data/load';
import { AWAY_LOTS, HAMMER_MS, REVEAL_MS, RTM_MS } from './protocol';
import type { ClientMsg, GameEvent, Member, PublicAuction, PublicLot, RoomSettings, RoomView, Speed, Stage } from './protocol';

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
  /** Shared screen / solo: every member may use host controls. */
  local?: boolean;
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
}

const SPEEDS: Speed[] = ['normal', 'fast', 'turbo'];
const MAX_MEMBERS = 40;

export class RoomCore {
  readonly id: string;
  hostId: string | null = null;
  settings: RoomSettings = { season: latestSeason, realism: 0.7, speed: 'normal' };
  members: Member[] = [];
  stage: Stage = 'lobby';
  state: AuctionState | null = null;
  passed = new Set<TeamId>();
  votes: Record<string, TeamId> = {};
  event: RoomView['event'] = null;
  auctionRev = 0;
  seq = 0;

  private sched: Scheduler;
  private onChange?: CoreOptions['onChange'];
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

  constructor(opts: CoreOptions) {
    this.id = opts.id;
    this.sched = opts.scheduler ?? realScheduler;
    this.onChange = opts.onChange;
    this.random = opts.random ?? Math.random;
    this.local = !!opts.local;
    this.seed = opts.seed;
  }

  get data(): SeasonData { return getSeason(this.settings.season); }

  // ---------- connections ----------

  connect(id: string, name: string): void {
    const clean = name.trim().replace(/\s+/g, ' ').slice(0, 20) || 'Player';
    let m = this.members.find(x => x.id === id);
    if (!m) {
      if (this.members.length >= MAX_MEMBERS) this.members = this.members.filter(x => x.online || x.team);
      m = { id, name: clean, online: true, team: null };
      this.members.push(m);
    } else {
      m.name = clean;
      m.online = true;
    }
    if (!this.hostId || !this.members.some(x => x.id === this.hostId && x.online)) this.hostId = id;
    this.changed(false);
    this.checkFastResolve();
  }

  disconnect(id: string): void {
    const m = this.members.find(x => x.id === id);
    if (!m) return;
    m.online = false;
    if (!m.team && this.stage === 'lobby') this.members = this.members.filter(x => x !== m);
    if (this.hostId === id) this.hostId = this.members.find(x => x.online)?.id ?? this.hostId;
    this.changed(false);
    this.checkFastResolve();
  }

  // ---------- messages ----------

  /** Apply a client message. Returns an error to show that client, or null. */
  handle(memberId: string, msg: ClientMsg): string | null {
    const m = this.members.find(x => x.id === memberId);
    if (!m) return 'Join the room first';
    const isHost = this.local || this.hostId === memberId;
    switch (msg.t) {
      case 'hello': this.connect(memberId, msg.name); return null;
      case 'ping': return null;
      case 'claim': return this.claim(m, msg.team);
      case 'settings': return isHost ? this.updateSettings(msg.settings) : 'Only the host can change settings';
      case 'start': return isHost ? this.start() : 'Only the host can start';
      case 'bid': return m.team === msg.team ? this.acting(m, this.humanBid(msg.team, msg.amountLakh)) : 'That is not your franchise';
      case 'pass': return m.team === msg.team ? this.acting(m, this.pass(msg.team)) : 'That is not your franchise';
      case 'rtm': return m.team === msg.team ? this.acting(m, this.humanRtm(msg.team, msg)) : 'That is not your franchise';
      case 'autopass': return m.team === msg.team ? this.setAutoPass(m, msg.on) : 'That is not your franchise';
      case 'stars': this.stars.set(m.id, new Set(msg.ids.slice(0, 300))); return null;
      case 'sim': return isHost ? this.sim(msg.until) : 'Only the host can skip ahead';
      case 'pause': return isHost ? this.pause() : 'Only the host can pause';
      case 'resume': return isHost ? this.resume() : 'Only the host can resume';
      case 'vote': return this.vote(m, msg.team);
      case 'rematch': return isHost ? this.rematch() : 'Only the host can start a new auction';
    }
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
      if (!m.team || this.acted.has(m.id) || !waiting.has(m.team)) continue;
      const n = (this.idle.get(m.id) ?? 0) + 1;
      this.idle.set(m.id, n);
      if (n >= AWAY_LOTS && !m.autoPass) m.autoPass = 'away';
    }
  }

  private claim(m: Member, team: TeamId | null): string | null {
    if (this.stage !== 'lobby') return 'Franchises are locked once the auction starts';
    if (team !== null) {
      if (!getSeasonMeta(this.settings.season).teams.some(t => t.id === team)) return 'Unknown franchise';
      const holder = this.members.find(x => x.team === team);
      if (holder && holder !== m) return `${holder.name} already has ${team}`;
    }
    m.team = team;
    this.changed(false);
    return null;
  }

  private updateSettings(s: Partial<RoomSettings>): string | null {
    if (this.stage !== 'lobby' && (s.season !== undefined || s.realism !== undefined)) return 'Season and realism are set before the auction starts';
    if (s.season !== undefined && availableSeasons.includes(s.season) && s.season !== this.settings.season) {
      this.settings.season = s.season;
      // franchises differ by era (Delhi Daredevils, Kings XI Punjab, eight-team seasons): drop claims that no longer exist
      const teams = getSeasonMeta(s.season).teams.map(t => t.id);
      for (const m of this.members) if (m.team && !teams.includes(m.team)) m.team = null;
    }
    if (typeof s.realism === 'number' && Number.isFinite(s.realism)) this.settings.realism = Math.max(0, Math.min(1, s.realism));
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
    const humans = this.members.filter(m => m.team).map(m => m.team!);
    if (!humans.length) return 'Pick a franchise first';
    const seed = this.seed ?? `${this.id}:${Math.floor(this.random() * 1e9)}`;
    this.state = createAuction(this.data, { realism: this.settings.realism, humans }, seed);
    this.votes = {};
    this.startLot();
    return null;
  }

  private hammerMs(): number {
    return Math.round(HAMMER_MS[this.settings.speed] * (this.state?.round === 2 ? 0.6 : 1));
  }

  private startLot(keepEvent = false): void {
    const s = this.state!;
    this.clearTimers();
    this.auctionRev++;
    if (s.phase === 'finished' || !s.lot) return this.toResults();
    this.passed.clear();
    this.acted.clear();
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
      .filter(m => m.team && m.online && !this.passed.has(m.team) && s.lot!.leader !== m.team && s.teams[m.team]?.human)
      .map(m => m.team!)
      .filter(t => canBid(this.data, s, t).ok);
  }

  /** If no human is in the running and no human leads, settle the lot among the AI teams at once. */
  private checkFastResolve(): void {
    const s = this.state;
    if (!s || this.stage !== 'bidding' || !s.lot || s.lot.status !== 'open') return;
    if (this.activeHumans().length) return;
    if (s.lot.leader && s.teams[s.lot.leader]?.human) return;
    const anyHumanCould = this.members.some(m => m.team && canBid(this.data, s, m.team).ok);
    simulateLot(this.data, s, false);
    this.afterHammer(anyHumanCould ? 0.6 : 0.35);
  }

  private hammer(): void {
    const s = this.state;
    if (!s || this.stage !== 'bidding') return;
    this.countIdle();
    closeLot(this.data, s);
    this.afterHammer(1);
  }

  /** After the hammer: an RTM decision if one is due, else SOLD / UNSOLD. */
  private afterHammer(scale: number): void {
    const s = this.state!;
    if (s.lot?.status !== 'rtm') return this.reveal(scale);
    this.rtmScale = scale;
    this.rtmStep();
  }

  private rtmScale = 1;

  /** Run the pending RTM step: the AI decides after a beat, a human gets RTM_MS (an offline human counts as no). */
  private rtmStep(): void {
    const s = this.state!;
    const lot = s.lot!;
    if (lot.status !== 'rtm') return this.reveal(this.rtmScale);
    this.clearTimers();
    this.stage = 'rtm';
    this.auctionRev++;
    const actor = rtmActor(s)!;
    this.emit({ kind: 'rtm', playerId: lot.playerId, team: lot.rtm!.team, stage: lot.rtm!.stage, priceLakh: lot.rtm!.priceLakh });
    const human = s.teams[actor]!.human && this.members.some(m => m.team === actor && m.online);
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

  private reveal(scale: number): void {
    const s = this.state!;
    const lot = s.lot!;
    this.clearTimers();
    this.stage = 'hammer';
    this.auctionRev++;
    const last = s.log[s.log.length - 1];
    this.emit(lot.status === 'sold'
      ? { kind: 'sold', playerId: lot.playerId, team: lot.leader!, priceLakh: lot.bidLakh!, ...(last?.kind === 'sold' && last.rtm ? { rtm: true } : {}) }
      : { kind: 'unsold', playerId: lot.playerId });
    this.timers.next = this.sched.set(() => this.advance(), Math.round(REVEAL_MS[this.settings.speed] * scale));
    this.changed(true);
  }

  private advance(): void {
    const s = this.state;
    if (!s || this.stage !== 'hammer') return;
    nextLot(this.data, s);
    this.startLot();
  }

  private sim(until: 'set' | 'end'): string | null {
    const s = this.state;
    if (!s || !['bidding', 'rtm', 'hammer', 'paused'].includes(this.stage)) return 'Nothing to skip';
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
    this.clearTimers();
    this.stage = 'lobby';
    this.state = null;
    this.votes = {};
    this.event = null;
    this.passed.clear();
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
  dispose(): void { this.clearTimers(); }

  // ---------- views & persistence ----------

  view(includeAuction: boolean): RoomView {
    const s = this.state;
    const lot: PublicLot | null = s?.lot ? { playerId: s.lot.playerId, bidLakh: s.lot.bidLakh, leader: s.lot.leader, bids: s.lot.bids.slice(-12), status: s.lot.status } : null;
    if (lot && s?.lot?.rtm) lot.rtm = { ...s.lot.rtm, ...(s.lot.rtm.stage === 'raise' ? { maxRaiseLakh: rtmMaxRaise(this.data, s) } : {}) };
    const v: RoomView = {
      id: this.id,
      hostId: this.local ? (this.members[0]?.id ?? null) : this.hostId,
      settings: { ...this.settings },
      members: this.members.map(m => ({ ...m })),
      stage: this.stage,
      auctionRev: this.auctionRev,
      lot,
      clock: this.stage === 'bidding' || (this.stage === 'rtm' && this.deadline > this.sched.now()) ? { remainingMs: Math.max(0, this.deadline - this.sched.now()), totalMs: this.totalMs }
        : this.stage === 'paused' ? { remainingMs: this.pausedRemaining, totalMs: this.totalMs } : null,
      passed: [...this.passed],
      event: this.event,
      votes: { ...this.votes },
      seq: this.seq,
    };
    if (includeAuction) v.auction = s ? publicAuction(s) : null;
    return v;
  }

  snapshot(): Snapshot {
    return {
      v: 1, id: this.id, hostId: this.hostId, settings: { ...this.settings }, members: this.members.map(m => ({ ...m })),
      stage: this.stage, state: this.state ? structuredClone(this.state) : null, passed: [...this.passed], votes: { ...this.votes },
      remainingMs: this.stage === 'bidding' ? Math.max(0, this.deadline - this.sched.now()) : this.stage === 'paused' ? this.pausedRemaining : this.totalMs,
      auctionRev: this.auctionRev, seq: this.seq,
      stars: Object.fromEntries([...this.stars].map(([id, set]) => [id, [...set]])),
    };
  }

  /** Load a snapshot. A running auction comes back paused so nobody loses a lot to the clock. */
  restore(snap: Snapshot, opts: { keepOnline?: boolean } = {}): void {
    this.clearTimers();
    this.hostId = snap.hostId;
    this.settings = { ...snap.settings };
    this.members = snap.members.map(m => ({ ...m, online: opts.keepOnline ? m.online : false }));
    this.state = snap.state;
    this.passed = new Set(snap.passed);
    this.votes = { ...snap.votes };
    this.stars = new Map(Object.entries(snap.stars ?? {}).map(([id, ids]) => [id, new Set(ids)]));
    this.idle.clear();
    this.auctionRev = snap.auctionRev + 1;
    this.seq = snap.seq;
    this.stage = snap.stage;
    if (this.state && (this.stage === 'bidding' || this.stage === 'rtm' || this.stage === 'hammer' || this.stage === 'paused')) {
      if (this.state.lot?.status === 'rtm') settleRtm(this.data, this.state);
      if (this.state.lot && this.state.lot.status !== 'open') nextLot(this.data, this.state);
      if (this.state.phase === 'finished' || !this.state.lot) { this.stage = 'results'; }
      else {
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
  return { season: s.season, realism: s.settings.realism, round: s.round, order: s.order, cursor: s.cursor, teams, log: s.log, phase: s.phase };
}

/** The no-decision default when an RTM clock runs out: don't use it, don't raise. */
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
