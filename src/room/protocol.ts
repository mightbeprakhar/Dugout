// Messages between a client and a room, and the public view of a room.
// The same shapes are used for online rooms (over a WebSocket) and for solo / shared-screen play,
// where the room runs inside the browser.

import type { Bid, LogEntry, PlayerId, Retentions, TeamId } from '../engine/types';
import type { DraftRules } from '../data/draft';
import type { LeagueRules } from '../data/league';

export type Speed = 'normal' | 'fast' | 'turbo';

/** Hammer timer per speed, reset on every bid. The accelerated round runs at 0.6×. */
export const HAMMER_MS: Record<Speed, number> = { normal: 5000, fast: 3000, turbo: 1600 };
/** How long SOLD / UNSOLD stays on screen before the next lot. */
export const REVEAL_MS: Record<Speed, number> = { normal: 2200, fast: 1600, turbo: 1100 };
/**
 * A lot settled at once because no human team can bid on it (overseas or squad full, purse too thin)
 * still shows its result at least this long, so it never seems to vanish.
 */
export const QUICK_REVEAL_MS: Record<Speed, number> = { normal: 2500, fast: 1800, turbo: 1250 };
/** How long a human has to make a Right to Match decision. */
export const RTM_MS: Record<Speed, number> = { normal: 9000, fast: 7000, turbo: 5000 };

/** Retentions: 'real' = as it really happened; 'pick' = a retention round before the auction (src/engine/retention.ts). */
export type RetentionMode = 'real' | 'pick';

export interface RoomSettings {
  season: number;
  realism: number; // 0-1, see engine Settings.realism
  speed: Speed;
  retentions: RetentionMode;
  /** All-time draft (season 9000 on, see src/data/draft.ts): the host's squad, overseas and purse rules. */
  draft?: DraftRules;
  /** A fantasy league's auction (src/data/league.ts): its rules, and the league its squads go to. The fantasy server sets it; no client can. */
  league?: LeagueRules & { code: string; mode: 'live' | 'practice' };
  /** Online rooms: 'public' rooms are on the Live rooms list. Absent = private (join by code). */
  visibility?: Visibility;
  /** Online rooms: does the host approve each request to take over an AI team ('ask', the default), or is it automatic ('open')? */
  takeovers?: TakeoverMode;
}

export type Visibility = 'private' | 'public';
export type TakeoverMode = 'ask' | 'open';

/** Online rooms: people who can hold a franchise, and people watching. */
export const MAX_PLAYERS = 10;
export const MAX_SPECTATORS = 30;
/**
 * How long someone can be disconnected before the room stops waiting for them: the AI takes over their
 * franchise (from the next lot), the host role passes on, and a seat without a franchise is given up.
 */
export const AWAY_MS = 60_000;
/** A league's auction can only be skipped ahead once every other owner has been gone this long. */
export const SKIP_AFTER_MS = 5 * 60_000;

/** Chat: characters in a message, messages kept in the room, and the gap between one person's messages. */
export const CHAT_MAX = 200;
export const CHAT_KEEP = 100;
export const CHAT_GAP_MS = 1000;
/** Quick reactions that float over the lot card, and the gap between one person's. */
export const REACTIONS = ['🔥', '👏', '😂', '😱', '💸', '😭', '🏏'] as const;
export type Reaction = (typeof REACTIONS)[number];
export const REACT_GAP_MS = 300;

export interface ChatMsg {
  id: number;
  /** Member id, or null for a line from the room itself ("Asha is running CSK"). */
  from: string | null;
  name: string;
  text: string;
  at: number;
}

/** Someone who wants to run an AI franchise. ok = approved: it's theirs from the next lot. */
export interface TakeoverRequest { id: string; name: string; team: TeamId; ok: boolean }

/** What only online rooms have. */
export interface OnlineView { requests: TakeoverRequest[] }

/** A public room on the Live rooms list, as the room reports it to the RoomDirectory. */
export interface RoomListing {
  code: string;
  season: number;
  host: string;
  players: number;
  spectators: number;
  /** Franchises people run, and how many there are. */
  taken: number;
  teams: number;
  stage: 'lobby' | 'retention' | 'auction';
  /** The lot on the block and how many there are in this round, once the auction is on. */
  lot?: number;
  lots?: number;
}

/** Retention round clock in online rooms: default, the most the host can add up to, and one extension. */
export const RETENTION_MS = 180_000;
export const RETENTION_MAX_MS = 15 * 60_000;
export const RETENTION_ADD_MS = 60_000;

/** Lots a member's franchise can't bid on: settle them quickly among the AI ('speed') or run the full timer ('watch'). */
export type CantBidMode = 'speed' | 'watch';

/** Why a franchise can't bid on a lot at all, whatever it does (not a pass, not already leading). */
export type BlockReason = 'overseas-full' | 'squad-full' | 'purse';

export interface Member {
  /** Stable per device and room. Online it is derived from the device's secret id, which the room never shows to anyone. */
  id: string;
  name: string;
  online: boolean;
  team: TeamId | null;
  /** Passing automatically: 'on' = chosen (keeps starred players and roles the team still needs),
   * 'away' = switched on after AWAY_LOTS lots without a bid or pass (passes on everything until they act). */
  autoPass?: 'on' | 'away';
  /** Lots this member's franchise can't bid on: absent = speed through, 'watch' = run the normal timer. */
  cantBid?: 'watch';
  /** Online rooms: watching. Sees everything, can't bid, vote or change settings. Absent = a player. */
  role?: 'spectator';
  /** Disconnected for AWAY_MS during the auction: the AI runs their franchise until the lot after they're back. */
  standIn?: true;
  /** The host muted them: no chat. */
  muted?: true;
}

/** Lots in a row a player can sit through (each running the full timer) before they're put on auto-pass. */
export const AWAY_LOTS = 3;

/**
 * retention: each human franchise picks who to keep; reveal: everyone's retentions side by side before lot 1.
 * rtm: the hammer fell, and a Right to Match decision is pending (see PublicLot.rtm).
 */
export type Stage = 'lobby' | 'retention' | 'reveal' | 'bidding' | 'rtm' | 'hammer' | 'paused' | 'results';

/**
 * The retention round. Drafts are private: each member sees only their own franchise's (a shared
 * screen sees every human franchise's). At the reveal, final holds every team's retentions.
 */
export interface RetentionView {
  /** Human franchises taking part (those with a squad from last season). */
  teams: TeamId[];
  locked: TeamId[];
  drafts: Retentions;
  final?: Retentions;
}

export interface PublicLot {
  playerId: PlayerId;
  bidLakh: number | null;
  leader: TeamId | null;
  bids: Bid[];
  status: 'open' | 'rtm' | 'sold' | 'unsold';
  rtm?: { team: TeamId; stage: 'claim' | 'raise' | 'match'; priceLakh: number; maxRaiseLakh?: number };
}

export interface PublicTeam {
  id: TeamId;
  human: boolean;
  purseLakh: number;
  startPurseLakh: number;
}

/** The auction without hidden information (AI limits, market values, RNG). Squads are rebuilt from the log on the client. */
export interface PublicAuction {
  season: number;
  realism: number;
  round: 1 | 2;
  order: PlayerId[];
  cursor: number;
  teams: Record<TeamId, PublicTeam>;
  log: LogEntry[];
  phase: 'running' | 'finished';
  /** Everyone's retentions, when they chose their own: clients rebuild the season with applyRetentions. */
  retentions?: Retentions;
}

export type GameEvent =
  | { kind: 'lot'; playerId: PlayerId }
  | { kind: 'bid'; team: TeamId; amountLakh: number }
  /** quick: settled at once because these human franchises couldn't bid on him, and why. */
  | { kind: 'sold'; playerId: PlayerId; team: TeamId; priceLakh: number; rtm?: boolean; quick?: Partial<Record<TeamId, BlockReason>> }
  | { kind: 'rtm'; playerId: PlayerId; team: TeamId; stage: 'claim' | 'raise' | 'match'; priceLakh: number }
  | { kind: 'unsold'; playerId: PlayerId; quick?: Partial<Record<TeamId, BlockReason>> }
  | { kind: 'sim'; lots: number }
  | { kind: 'finished' };

export interface RoomView {
  id: string;
  hostId: string | null;
  settings: RoomSettings;
  members: Member[];
  stage: Stage;
  /** Heavy part; only sent when auctionRev changes. Clients keep the last one they got. */
  auction?: PublicAuction | null;
  auctionRev: number;
  lot: PublicLot | null;
  retention?: RetentionView;
  /** Hammer clock (or the retention clock) at the moment this view was sent. */
  clock: { remainingMs: number; totalMs: number } | null;
  /** Human teams that passed on the current lot. */
  passed: TeamId[];
  event: (GameEvent & { seq: number }) | null;
  votes: Record<string, TeamId>; // member id -> team
  seq: number;
  /** Online rooms only. */
  online?: OnlineView;
}

export type ClientMsg =
  /** id: this device's secret, which holds its seat. watch: join as a spectator (only when new to the room). */
  | { t: 'hello'; id: string; name: string; watch?: boolean }
  | { t: 'claim'; team: TeamId | null }
  | { t: 'settings'; settings: Partial<RoomSettings> }
  | { t: 'start' }
  /** Retention round: a franchise's draft (players to keep, in pick order), locking it in, and the host's clock. */
  | { t: 'retain'; team: TeamId; keep: PlayerId[] }
  | { t: 'lock'; team: TeamId; on: boolean }
  | { t: 'retentionClock'; addMs?: number; end?: boolean }
  /** From the reveal: start lot 1. */
  | { t: 'begin' }
  /** amountLakh is the bid the client saw, so two people pressing at once don't push the price up twice. */
  | { t: 'bid'; team: TeamId; amountLakh: number }
  | { t: 'pass'; team: TeamId }
  | { t: 'autopass'; team: TeamId; on: boolean }
  /** Lots I can't bid on: speed through them or watch them. A shared screen sets it for everyone at it. */
  | { t: 'cantBid'; mode: CantBidMode }
  /** The players this member starred: auto-pass never passes on them. Kept private to the server. */
  | { t: 'stars'; ids: PlayerId[] }
  /** Right to Match: claim / match = use it or not; raise = the winning bidder's final raise (toLakh null = no raise). */
  | { t: 'rtm'; team: TeamId; use?: boolean; toLakh?: number | null }
  | { t: 'sim'; until: 'set' | 'end' }
  | { t: 'pause' }
  | { t: 'resume' }
  | { t: 'vote'; team: TeamId }
  | { t: 'rematch' }
  /** Lobby: give up a seat and watch. Claiming a franchise makes a spectator a player. */
  | { t: 'spectate' }
  /** Mid-auction: ask for an AI franchise (null = take the request back), and the host's answer. */
  | { t: 'takeover'; team: TeamId | null }
  | { t: 'takeoverAnswer'; id: string; ok: boolean }
  | { t: 'chat'; text: string }
  | { t: 'react'; emoji: Reaction }
  /** Host only: ids are member ids. A removed person can't rejoin this room. */
  | { t: 'mute'; id: string; on: boolean }
  | { t: 'toSpectator'; id: string }
  | { t: 'remove'; id: string }
  | { t: 'makeHost'; id: string }
  | { t: 'ping'; at: number };

export type ServerMsg =
  | { t: 'view'; view: RoomView }
  /** The member id this connection has in the room (never the device's secret). */
  | { t: 'you'; id: string }
  /** all: the whole chat, on joining. one: a new message. */
  | { t: 'chat'; all: ChatMsg[] }
  | { t: 'chat'; one: ChatMsg }
  | { t: 'react'; from: string; name: string; emoji: Reaction }
  /** Not let in, or taken out: the client stops reconnecting. */
  | { t: 'refused'; reason: 'removed' | 'full'; message: string }
  | { t: 'error'; message: string }
  | { t: 'pong'; at: number };
