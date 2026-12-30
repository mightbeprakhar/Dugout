// Shared types for season data and auction state.
// Money is always an integer number of lakh (1 crore = 100 lakh). Never use floats for money.

import type { RatingInput } from './rating';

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
  /** What his rating reads from his T20 record before the auction (stats.json), when he has one. */
  skill?: RatingInput;
  /** Career mode: his rating this year, worked out by src/career. The engine takes it as it is. */
  rating?: number;
  /** All-time draft: which version of him this is. Peak: his best stretch, from–to; asOf: as he was in one season (from = to). */
  ver?: { from: number; to: number; asOf?: true; pre?: true; whole?: true };
  /** All-time draft, peak pool: why he counts as a legend, which lifts his rating (rating.ts legendRating). */
  legend?: string;
  /** The share of that lift his T20 record earns, when it isn't all of it (rating.ts legendLift). */
  legendLift?: number;
  /** All-time draft, peak pool: points for his T20I record, when data/rating-config.json turns that on (rating.ts internationalLift). */
  intlLift?: number;
}

export interface RetainedPlayer {
  id: PlayerId;
  name: string;
  country?: string;
  role: Role;
  overseas: boolean;
  ratingEstimate: number; // from his record or retention price, both known before the auction
  /** The estimate comes from his record (no price was announced): npm run data:ratings refreshes it with the rating model. */
  byRecord?: true;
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
  /** Kept back for each slot still to fill when working out the most a team may bid (default: the minimum price). The draft keeps more, so its last slots can be filled from what's left. */
  reserveLakh?: number;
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
  /** Last season's squads and this season's retention rules (every season but the first). See retention.ts. */
  retention?: Retention;
  /**
   * Set by applyRetentions when the players chose their own retentions:
   * - realGone: players a team really bought at this auction who are now retained elsewhere (the AI looks for a replacement in that role);
   * - fresh: players who were really retained but are in this pool, so history has nothing to say about them.
   */
  realGone?: { team: TeamId; role: Role }[];
  fresh?: PlayerId[];
  /** The all-time draft (src/data/draft.ts): AI teams spread the stars, fill their squads, and the accelerated round offers the best of the unsold. */
  draft?: true;
  /** A career season that has left the real timeline (src/career): no real choices or prices to compare with. */
  career?: true;
}

/** Who a team keeps before the auction, in pick order (mega auctions charge by pick). */
export type Retentions = Record<TeamId, PlayerId[]>;

export interface RetentionRules {
  kind: 'mini' | 'mega';
  /** The official salary cap (purse before retentions) where a source states it. Each team's working cap is in its squad (capLakh). */
  capLakh?: number;
  // ---- mega auctions ----
  /** Most players a team may retain. */
  maxRetain?: number;
  maxCapped?: number;
  maxCappedIndian?: number;
  maxIndian?: number;
  maxOverseas?: number;
  maxUncapped?: number;
  /**
   * Purse cost of each capped pick, in pick order. Keyed by how many players are retained in all
   * ("1", "2", …), or "any" when the slabs don't depend on it.
   */
  slabs?: Record<string, number[]>;
  /** Which count picks the slab list: all players retained (2018), or capped players only (2022). Default: all. */
  slabsBy?: 'retained' | 'capped';
  /** Cost of an uncapped retention, wherever he is picked. */
  uncappedLakh?: number;
  /**
   * What a pick costs: 'slab' = the slab; 'max' = the slab, or his real retention price if that was higher;
   * 'agreed' = his real retention price if he really was retained, else the slab.
   */
  cost?: 'slab' | 'max' | 'agreed';
  /** RTM cards by number retained (index 0 = none retained); past the end, the last entry. */
  rtmByRetained?: number[];
  /** 2025: a team that retains this many capped players may only use its RTM on an uncapped player. */
  rtmUncappedOnlyAtCapped?: number;
}

/** One player on last season's books, as of this season's auction date. */
export interface SquadPlayer {
  id: PlayerId;
  name: string;
  country?: string;
  role: Role;
  overseas: boolean;
  status: Status;
  /** Contract salary for the season gone (lakh). */
  salaryLakh: number;
  /** Salary not in our sources: estimated. */
  est?: true;
  /** What really happened: kept, released into the auction, traded to another team (to), or left the IPL (not in this auction). */
  real: 'kept' | 'released' | 'traded' | 'left';
  to?: TeamId;
  /** Real retention price, for kept players where a source has it (mega pick costs use it). */
  retainLakh?: number;
  /** Kept in reality outside the retention rules (our sources list him with the squad but no retention price): free in the real choices only. */
  free?: true;
  /** Real pick order among the kept players (mega). */
  order?: number;
  /** What his rating reads from his T20 record before this auction (added by the loader from stats.json). */
  skill?: RatingInput;
  /** Career mode: his rating this year (see PoolPlayer.rating). */
  rating?: number;
  played?: TeamId[];
}

export interface TeamSquad {
  /** Team's season-to-season franchise and the season its squad is from (CSK and RR in 2018 come from 2015). */
  fromSeason: number;
  /**
   * The cap this team retains against: its real purse plus what its real retentions cost here, so the
   * real choices give exactly the real purse. Matches the official cap when our salaries are complete.
   */
  capLakh: number;
  players: SquadPlayer[];
}

export interface Retention {
  rules: RetentionRules;
  /** Franchises with a squad from last season. New teams keep their real picks. */
  teams: Record<TeamId, TeamSquad>;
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
  /** The most the free market bids for him (rating.ts bidCaps); auctions saved before it existed have none. */
  capLakh?: number;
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
  /** The retentions everyone chose, when they chose their own (see retention.ts). Absent = as it really happened. */
  retentions?: Retentions;
}
