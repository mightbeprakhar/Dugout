// Shared types for season data and auction state.
// Money is always an integer number of lakh (1 crore = 100 lakh). Never use floats for money.

export type Role = 'BAT' | 'WK' | 'AR' | 'PACE' | 'SPIN';
export type Status = 'capped' | 'uncapped' | 'associate';
export type TeamId = string;
export type PlayerId = string;

export interface PoolPlayer {
  id: PlayerId;
  lot: number; // position in the official register order
  set: string; // official set code, e.g. "BA1", "UFA2"
  name: string;
  country: string;
  overseas: boolean;
  role: Role;
  status: Status; // status on the auction date, not today
  basePriceLakh: number;
  /** Franchise that may use a Right to Match card on him (eras with RTM). */
  prevTeam?: TeamId;
  /** Teams in this auction he played for in earlier IPL seasons, most recent last (from Cricsheet). */
  played?: TeamId[];
  /** Sim skills from his IPL record before the auction (stats.json), when he has one. */
  skill?: { bat: number; bowl: number; m: number };
}

export interface RetainedPlayer {
  id: PlayerId;
  name: string;
  country?: string;
  role: Role;
  overseas: boolean;
  ratingEstimate: number; // from his record or retention price, both known before the auction
}

export interface TeamSeason {
  id: TeamId;
  name: string;
  colors: { primary: string; onPrimary: string };
  purseLakh: number; // purse left for this auction
  retained: RetainedPlayer[];
  /** Right to Match cards for this auction (eras with RTM). */
  rtmCards?: number;
  /** 2025: some teams could only use their RTM on an uncapped player. */
  rtmUncappedOnly?: boolean;
}

export interface RealResult {
  playerId: PlayerId;
  team: TeamId;
  priceLakh: number;
}

export interface BidStep {
  belowLakh: number | null; // null = no upper bound
  stepLakh: number;
}

export interface Rules {
  squadMax: number;
  squadMin: number;
  overseasMax: number;
  overseasInXIMax: number;
  rtmCards: number;
  minPlayerPriceLakh: number;
  bidSteps: BidStep[];
  acceleratedRound: boolean;
  /**
   * Right to Match. After the hammer, the player's previous franchise may match the price and keep him.
   * finalRaise (2025): once the old team claims its RTM, the winning bidder may raise once, then the old team matches or not.
   */
  rtm?: { finalRaise: boolean };
}

export interface SeasonData {
  season: number;
  type: 'mini' | 'mega';
  rules: Rules;
  teams: TeamSeason[];
  pool: PoolPlayer[];
  results: RealResult[]; // real outcomes; empty for a season that hasn't happened
}

export interface SquadEntry {
  playerId: PlayerId;
  name: string;
  role: Role;
  overseas: boolean;
  rating: number;
  priceLakh: number | null; // null = retained
}

export interface TeamState {
  id: TeamId;
  human: boolean;
  purseLakh: number;
  startPurseLakh: number;
  squad: SquadEntry[];
  rtmLeft?: number;
  rtmUncappedOnly?: boolean;
}

export interface Bid {
  team: TeamId;
  amountLakh: number;
}

export interface Lot {
  playerId: PlayerId;
  bidLakh: number | null; // null = no bid yet; first valid bid is the base price
  leader: TeamId | null;
  bids: Bid[];
  /** Most each interested AI team will pay for this lot. Hidden from players in the UI. */
  aiLimits: Record<TeamId, number>;
  /** AI teams that bid to their limit without hesitating: the real buyer and underbidder of a real bidding war. */
  aiFirm?: TeamId[];
  /** 'rtm': the hammer fell but the old franchise may still match (see Lot.rtm). */
  status: 'open' | 'rtm' | 'sold' | 'unsold';
  rtm?: RtmState;
}

/**
 * A Right to Match decision in progress, in order:
 * - claim: the old team says whether it will use its RTM at the hammer price;
 * - raise (2025 rules only): the winning bidder may make one final raise;
 * - match: the old team matches the raised price or lets him go.
 */
export interface RtmState {
  team: TeamId;
  stage: 'claim' | 'raise' | 'match';
  priceLakh: number;
}

export type LogEntry =
  | { kind: 'sold'; playerId: PlayerId; team: TeamId; priceLakh: number; round: 1 | 2; rtm?: true }
  | { kind: 'unsold'; playerId: PlayerId; round: 1 | 2 };

export interface Settings {
  /** 0 = free market, 1 = AI teams replay history as closely as they can. */
  realism: number;
  humans: TeamId[];
}

export interface MarketView {
  valueLakh: number; // the market's sense of the player's worth this auction
  rating: number; // 0-100 placeholder rating
}

/** Everything needed to resume or replay an auction. Plain JSON: safe to persist or send over the network. */
export interface AuctionState {
  season: number;
  settings: Settings;
  rngState: number;
  round: 1 | 2;
  order: PlayerId[];
  cursor: number; // index into order of the current lot
  unsold: PlayerId[]; // round-1 unsold players, re-offered in the accelerated round
  lot: Lot | null;
  teams: Record<TeamId, TeamState>;
  sold: Record<PlayerId, { team: TeamId; priceLakh: number }>;
  market: Record<PlayerId, MarketView>;
  log: LogEntry[];
  phase: 'running' | 'finished';
}
