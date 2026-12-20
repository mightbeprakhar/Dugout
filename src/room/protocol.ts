// Messages between a client and a room, and the public view of a room.
// The same shapes are used for online rooms (over a WebSocket) and for solo / shared-screen play,
// where the room runs inside the browser.

import type { Bid, LogEntry, PlayerId, TeamId } from '../engine/types';

export type Speed = 'normal' | 'fast' | 'turbo';

/** Hammer timer per speed, reset on every bid. The accelerated round runs at 0.6×. */
export const HAMMER_MS: Record<Speed, number> = { normal: 5000, fast: 3000, turbo: 1600 };
/** How long SOLD / UNSOLD stays on screen before the next lot. */
export const REVEAL_MS: Record<Speed, number> = { normal: 2200, fast: 1600, turbo: 1100 };
/** How long a human has to make a Right to Match decision. */
export const RTM_MS: Record<Speed, number> = { normal: 9000, fast: 7000, turbo: 5000 };

export interface RoomSettings {
  season: number;
  realism: number; // 0-1, see engine Settings.realism
  speed: Speed;
}

export interface Member {
  id: string; // stable per device (kept in localStorage), not the socket id
  name: string;
  online: boolean;
  team: TeamId | null;
  /** Passing automatically: 'on' = chosen (keeps starred players and roles the team still needs),
   * 'away' = switched on after AWAY_LOTS lots without a bid or pass (passes on everything until they act). */
  autoPass?: 'on' | 'away';
}

/** Lots in a row a player can sit through (each running the full timer) before they're put on auto-pass. */
export const AWAY_LOTS = 3;

/** rtm: the hammer fell, and a Right to Match decision is pending (see PublicLot.rtm). */
export type Stage = 'lobby' | 'bidding' | 'rtm' | 'hammer' | 'paused' | 'results';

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
}

export type GameEvent =
  | { kind: 'lot'; playerId: PlayerId }
  | { kind: 'bid'; team: TeamId; amountLakh: number }
  | { kind: 'sold'; playerId: PlayerId; team: TeamId; priceLakh: number; rtm?: boolean }
  | { kind: 'rtm'; playerId: PlayerId; team: TeamId; stage: 'claim' | 'raise' | 'match'; priceLakh: number }
  | { kind: 'unsold'; playerId: PlayerId }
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
  /** Hammer clock at the moment this view was sent. */
  clock: { remainingMs: number; totalMs: number } | null;
  /** Human teams that passed on the current lot. */
  passed: TeamId[];
  event: (GameEvent & { seq: number }) | null;
  votes: Record<string, TeamId>; // member id -> team
  seq: number;
}

export type ClientMsg =
  | { t: 'hello'; id: string; name: string }
  | { t: 'claim'; team: TeamId | null }
  | { t: 'settings'; settings: Partial<RoomSettings> }
  | { t: 'start' }
  /** amountLakh is the bid the client saw, so two people pressing at once don't push the price up twice. */
  | { t: 'bid'; team: TeamId; amountLakh: number }
  | { t: 'pass'; team: TeamId }
  | { t: 'autopass'; team: TeamId; on: boolean }
  /** The players this member starred: auto-pass never passes on them. Kept private to the server. */
  | { t: 'stars'; ids: PlayerId[] }
  /** Right to Match: claim / match = use it or not; raise = the winning bidder's final raise (toLakh null = no raise). */
  | { t: 'rtm'; team: TeamId; use?: boolean; toLakh?: number | null }
  | { t: 'sim'; until: 'set' | 'end' }
  | { t: 'pause' }
  | { t: 'resume' }
  | { t: 'vote'; team: TeamId }
  | { t: 'rematch' }
  | { t: 'ping'; at: number };

export type ServerMsg =
  | { t: 'view'; view: RoomView }
  | { t: 'error'; message: string }
  | { t: 'pong'; at: number };
