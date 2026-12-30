// The auction engine: pure game rules, no UI, no clock.
//
// - Functions mutate the AuctionState passed in (clone it first if you need the old one).
// - Time lives outside the engine. The caller (a React client for solo play, or the room
//   server in multiplayer) owns the hammer timer and decides when to call aiStep() and closeLot().
// - All randomness goes through the seeded RNG stored in state.rngState, so the same seed and the
//   same sequence of calls always give the same auction. That keeps multiplayer and replays in sync.

import type { AuctionState, PlayerId, PoolPlayer, Retentions, Role, SeasonData, Settings, TeamId, TeamState } from './types';
import { applyRetentions } from './retention';
import { gauss, next, rand, seedFrom } from './rng';
import { hesitation, personalityOf, taste } from './personality';
import { bidCaps, freeMarketValue, legendRating, underCap, marketScale, preAuctionRating, ratingFromSkills } from './rating';

export type Result = { ok: true } | { ok: false; reason: BidRefusal };
export type BidRefusal = 'not-running' | 'no-open-lot' | 'unknown-team' | 'already-leading' | 'squad-full' | 'overseas-full' | 'purse';

// Realism anchoring (aiLimitsFor). Tuned with `npm run sim` across every season so AI-only auctions
// land near the real number of players sold and the real spend at realism 0.7.
/** A real price this many times the base price counts as a full bidding war. */
const WAR_RATIO = 4;
/** Rivals of the real buyer: how often they turn up when he went at base, and how much more in a full war. */
const RIVAL_BASE = 0.42;
const RIVAL_WAR = 0.3;
/** How close rivals push to the real price before dropping out: from 60% (no war) to 90% (full war). */
const WAR_FLOOR = 0.3;
/** The underbidder stops between this share of the real price and 98% of it. */
const UNDERBID_LO = 0.96;
/** Of the real targets still to come, the share of slots and of purse a team keeps for them. */
const PURSE_KEEP = 0.3;
/** In a war at least this hot (0–1), the real buyer and the underbidder bid to their limit without hesitating. */
const FIRM_WAR = 0.3;

const IDEAL: Record<Role, number> = { WK: 2, BAT: 6, AR: 6, PACE: 6, SPIN: 3 };

// All-time draft only (SeasonData.draft). Tuned with `npm run sim:draft`.
/** The stars: the top this many players by rating. */
const DRAFT_STARS = 30;
/** A franchise's appetite for another star falls by this factor for each star it already has. */
const DRAFT_STAR_DECAY = 0.55;
/** The accelerated round offers the best unsold players: this many per open squad slot (at least DRAFT_ROUND2_MIN). */
const DRAFT_ROUND2_PER_SLOT = 3;
const DRAFT_ROUND2_MIN = 40;
/**
 * The free market values draft players this much higher than marketScale alone: a draft pool is deep (every
 * IPL player at his best), so without it squads fill with good cheap players and purses go unspent.
 */
const DRAFT_MARKET = Number((typeof process !== 'undefined' && process.env?.DRAFT_MARKET) || 1.2);

const starLines = new WeakMap<SeasonData, number>();
/** The rating a player needs to be one of the draft's stars. */
function starLine(data: SeasonData): number {
  let r = starLines.get(data);
  if (r === undefined) {
    const all = data.pool.map(p => estimateRating(data, p)).sort((a, b) => b - a);
    r = all[Math.min(DRAFT_STARS, all.length) - 1] ?? 99;
    starLines.set(data, r);
  }
  return r;
}

// ---------- lookups ----------

const index = new WeakMap<SeasonData, Map<PlayerId, PoolPlayer>>();
export function player(data: SeasonData, id: PlayerId): PoolPlayer {
  let m = index.get(data);
  if (!m) { m = new Map(data.pool.map(p => [p.id, p])); index.set(data, m); }
  const p = m.get(id);
  if (!p) throw new Error(`Unknown player ${id}`);
  return p;
}
const realResult = (data: SeasonData, id: PlayerId) => data.results.find(r => r.playerId === id);
export const overseasCount = (t: TeamState) => t.squad.filter(p => p.overseas).length;

// ---------- money rules ----------

export function bidStep(data: SeasonData, currentLakh: number): number {
  for (const s of data.rules.bidSteps) if (s.belowLakh === null || currentLakh < s.belowLakh) return s.stepLakh;
  throw new Error('bidSteps must end with an open-ended step');
}

/** The amount the next bid on the open lot must be. */
export function nextBidLakh(data: SeasonData, state: AuctionState): number {
  const lot = state.lot;
  if (!lot) throw new Error('No open lot');
  return lot.bidLakh === null ? player(data, lot.playerId).basePriceLakh : lot.bidLakh + bidStep(data, lot.bidLakh);
}

/** Most a team may bid while still keeping the minimum price (rules.reserveLakh, if set) for every slot it must fill to reach squadMin. */
export function maxBidLakh(data: SeasonData, t: TeamState): number {
  const stillNeeded = Math.max(0, data.rules.squadMin - (t.squad.length + 1));
  return t.purseLakh - stillNeeded * (data.rules.reserveLakh ?? data.rules.minPlayerPriceLakh);
}

export function fits(data: SeasonData, t: TeamState, p: PoolPlayer): Exclude<BidRefusal, 'purse'> | null {
  if (t.squad.length >= data.rules.squadMax) return 'squad-full';
  if (p.overseas && overseasCount(t) >= data.rules.overseasMax) return 'overseas-full';
  return null;
}

export function canBid(data: SeasonData, state: AuctionState, teamId: TeamId, amountLakh = state.lot ? nextBidLakh(data, state) : 0): Result {
  if (state.phase !== 'running') return { ok: false, reason: 'not-running' };
  const lot = state.lot;
  if (!lot || lot.status !== 'open') return { ok: false, reason: 'no-open-lot' };
  const t = state.teams[teamId];
  if (!t) return { ok: false, reason: 'unknown-team' };
  if (lot.leader === teamId) return { ok: false, reason: 'already-leading' };
  const misfit = fits(data, t, player(data, lot.playerId));
  if (misfit) return { ok: false, reason: misfit };
  if (amountLakh > maxBidLakh(data, t)) return { ok: false, reason: 'purse' };
  return { ok: true };
}

/** Place the next bid for a team (human or AI). */
export function bid(data: SeasonData, state: AuctionState, teamId: TeamId): Result {
  const amount = state.lot ? nextBidLakh(data, state) : 0;
  const r = canBid(data, state, teamId, amount);
  if (!r.ok) return r;
  const lot = state.lot!;
  lot.bidLakh = amount;
  lot.leader = teamId;
  lot.bids.push({ team: teamId, amountLakh: amount });
  return r;
}

// ---------- setup ----------

/**
 * A player's rating as of the auction: his T20 record before it, else base price, status, role and set.
 * Never the real result (results.json): see src/engine/rating.ts.
 */
export function estimateRating(data: SeasonData, p: PoolPlayer): number {
  const r = recordRating(data, p);
  if (!data.draft) return r;
  return p.legend ? legendRating(r, p.legendLift) : r + (p.intlLift ?? 0);
}

/** The same without the all-time draft's lift for legends: what his record alone says. */
export function recordRating(data: SeasonData, p: PoolPlayer): number {
  if (p.rating !== undefined) return p.rating; // career mode
  // a draft's base prices come from the ratings themselves, so they can't be a part of them
  if (data.draft && p.skill) return ratingFromSkills(p.role, p.skill);
  return preAuctionRating(p, data.rules.minPlayerPriceLakh, p.skill);
}

/**
 * The season an auction runs on: the base season, or, when the players chose their own retentions,
 * the season after them (retention.ts). Every other engine call takes this, not the base season.
 */
export function auctionData(base: SeasonData, state: Pick<AuctionState, 'retentions'> | null | undefined): SeasonData {
  return state?.retentions ? applyRetentions(base, state.retentions) : base;
}

/** Start an auction. With retentions, released players join the pool and purses and RTM cards follow the choices. */
export function createAuction(base: SeasonData, settings: Settings, seed: number | string, retentions?: Retentions): AuctionState {
  const data = retentions ? applyRetentions(base, retentions) : base;
  const state: AuctionState = {
    season: data.season,
    settings: { realism: clamp(settings.realism, 0, 1), humans: [...settings.humans] },
    rngState: seedFrom(seed),
    round: 1,
    order: data.pool.slice().sort((a, b) => a.lot - b.lot).map(p => p.id),
    cursor: 0,
    unsold: [],
    lot: null,
    teams: {},
    sold: {},
    market: {},
    log: [],
    phase: 'running',
    ...(retentions ? { retentions } : {}),
  };
  for (const t of data.teams) {
    state.teams[t.id] = {
      id: t.id,
      human: settings.humans.includes(t.id),
      purseLakh: t.purseLakh,
      startPurseLakh: t.purseLakh,
      squad: t.retained.map(r => ({ playerId: r.id, name: r.name, role: r.role, overseas: r.overseas, rating: r.ratingEstimate, priceLakh: null })),
      ...(data.rules.rtm && t.rtmCards ? { rtmLeft: t.rtmCards, ...(t.rtmUncappedOnly ? { rtmUncappedOnly: true } : {}) } : {}),
    };
  }
  // The free market's view of each player: rating and base price only. The real price comes in only
  // through realism, in aiLimitsFor.
  const rated = data.pool.map(p => ({ p, rating: estimateRating(data, p), basePriceLakh: p.basePriceLakh, overseas: p.overseas }));
  const purse = data.teams.reduce((sum, t) => sum + t.purseLakh, 0);
  const open = data.teams.reduce((sum, t) => sum + Math.max(0, data.rules.squadMax - t.retained.length), 0);
  const abroad = data.teams.reduce((sum, t) => sum + Math.max(0, data.rules.overseasMax - t.retained.filter(r => r.overseas).length), 0);
  // The all-time draft's pool is deep enough that nobody soaks up the money, so its bids aren't capped.
  const scale = data.draft ? marketScale(rated, purse, open, abroad, data.teams.length) * DRAFT_MARKET : marketScale(rated, purse, open, abroad, data.teams.length, true);
  const caps = data.draft ? null : bidCaps(rated.map(x => ({ rating: x.rating, basePriceLakh: x.basePriceLakh, role: x.p.role })), scale);
  for (const [i, { p, rating }] of rated.entries()) {
    const noise = Math.exp(gauss(state) * 0.3);
    state.market[p.id] = {
      valueLakh: Math.round(freeMarketValue(rating, p.basePriceLakh, scale) * noise),
      ...(caps ? { capLakh: caps[i]! } : {}),
      rating,
    };
  }
  openLot(data, state);
  return state;
}

// ---------- AI ----------

/** The fewest of each role a playable squad carries: below this, a team still needs the role. */
export const ROLE_MIN: Record<Role, number> = { WK: 2, BAT: 5, AR: 4, PACE: 5, SPIN: 2 };

/** Whether a team is still short of this role (and has a slot to fill it). */
export function needsRole(data: SeasonData, t: TeamState, role: Role): boolean {
  return t.squad.length < data.rules.squadMax && roleCounts(t)[role] < ROLE_MIN[role];
}

export function roleCounts(t: TeamState): Record<Role, number> {
  const c: Record<Role, number> = { WK: 0, BAT: 0, AR: 0, PACE: 0, SPIN: 0 };
  for (const p of t.squad) c[p.role]++;
  return c;
}

/**
 * Roles of the players this team really bought that are now off the table (taken by someone else or passed over),
 * so the AI looks for a replacement in that role instead of leaving the gap.
 */
/** For each team, the players it really bought that are still to come in this auction: how many (and overseas), and what they cost. */
function upcomingRealTargets(data: SeasonData, state: AuctionState): Map<TeamId, { n: number; os: number; lakh: number }> {
  const ahead = new Map<TeamId, { n: number; os: number; lakh: number }>();
  const later = new Set(state.order.slice(state.cursor + 1));
  for (const r of data.results) {
    if (!later.has(r.playerId) || state.sold[r.playerId]) continue;
    const a = ahead.get(r.team) ?? { n: 0, os: 0, lakh: 0 };
    a.n++;
    if (player(data, r.playerId).overseas) a.os++;
    a.lakh += r.priceLakh;
    ahead.set(r.team, a);
  }
  return ahead;
}

function missedRealTargets(data: SeasonData, state: AuctionState, t: TeamState, role: Role): number {
  let n = 0;
  for (const r of data.results) {
    if (r.team !== t.id) continue;
    const p = player(data, r.playerId);
    if (p.role !== role) continue;
    const gone = (state.sold[p.id] && state.sold[p.id]!.team !== t.id) || state.log.some(e => e.kind === 'unsold' && e.playerId === p.id);
    if (gone) n++;
  }
  // Real buys now retained by another team: gone before the auction started.
  for (const g of data.realGone ?? []) if (g.team === t.id && g.role === role) n++;
  return n;
}

function need(data: SeasonData, state: AuctionState, t: TeamState, p: PoolPlayer): number {
  const gap = IDEAL[p.role] - roleCounts(t)[p.role];
  const slotsLeft = data.rules.squadMax - t.squad.length;
  const replacement = missedRealTargets(data, state, t, p.role) * 0.35 * state.settings.realism;
  const star = state.market[p.id]!.rating > 80 ? 1.15 : 1;
  return clamp(0.75 + 0.22 * gap + replacement, 0.5, 1.8) * (slotsLeft <= 2 ? 0.7 : 1) * star;
}

/** Decide, once per lot, which AI teams are interested and the most each will pay. */
function aiLimitsFor(data: SeasonData, state: AuctionState, p: PoolPlayer): { limits: Record<TeamId, number>; firm: TeamId[] } {
  const limits: Record<TeamId, number> = {};
  const firm: TeamId[] = [];
  const real = realResult(data, p.id);
  const k = state.settings.realism;
  const realTeam = real ? state.teams[real.team] : undefined;
  const realTeamCanChase = !!realTeam && !realTeam.human && !fits(data, realTeam, p);
  // How hard he was really fought over: 0 = went at base, 1 = WAR_RATIO× base or more. History weighs
  // more in a real bidding war: the real buyer turns up, rivals come and push close to the real price.
  // w is the realism weight for this lot: k when he went at base, up to k(2 − k) in a full war, 0 at realism 0.
  const war = real ? Math.max(0, Math.min(1, Math.log(real.priceLakh / p.basePriceLakh) / Math.log(WAR_RATIO))) : 0;
  // A player who was really retained has no history at this auction: a free market for him.
  const w = data.fresh?.includes(p.id) ? 0 : k * (1 + (1 - k) * war);
  // Second-round lots count as late in the auction.
  const progress = state.round === 2 ? 1 : state.cursor / Math.max(1, state.order.length - 1);
  const upcoming = k > 0 ? upcomingRealTargets(data, state) : null;
  // Every player who really sold above base had an underbidder who went to one step below the price.
  // History doesn't name him, so one rival that could have afforded it plays the part.
  let underbidder: TeamId | null = null;
  if (k > 0 && real && realTeamCanChase && real.priceLakh > p.basePriceLakh) {
    const rivals = Object.values(state.teams).filter(t => !t.human && t.id !== real.team && !fits(data, t, p) && maxBidLakh(data, t) > p.basePriceLakh);
    const can = rivals.filter(t => maxBidLakh(data, t) >= real.priceLakh * 0.5);
    const pick = can.length ? can[Math.floor(rand(state, 0, can.length))] : rivals.sort((a, b) => maxBidLakh(data, b) - maxBidLakh(data, a))[0];
    underbidder = pick?.id ?? null;
  }
  for (const t of Object.values(state.teams)) {
    if (t.human || fits(data, t, p)) continue;
    // Realism: keep a slot (and some purse) for each player this team really bought that is still to come,
    // so it doesn't fill up on early lots and miss the players it really went for. Not in the accelerated
    // round, where late fillers are what's left to buy.
    const ahead = upcoming?.get(t.id);
    let reserveLakh = 0;
    if (ahead && real?.team !== t.id && t.id !== underbidder && state.round === 1) {
      const slots = data.rules.squadMax - t.squad.length;
      if (slots - Math.ceil(k * ahead.n) <= 0) continue;
      if (p.overseas && data.rules.overseasMax - overseasCount(t) - Math.ceil(k * ahead.os) <= 0) continue;
      reserveLakh = Math.round(k * PURSE_KEEP * ahead.lakh);
    }
    const m = state.market[p.id]!;
    // The franchise's own taste (personality.ts) shapes its free-market view of the player.
    const like = taste(personalityOf(t.id), p, m.rating, progress, t.id);
    let nd = need(data, state, t, p) * like;
    // Draft: a franchise with stars already wants the next one less, so the stars spread round the room.
    if (data.draft && m.rating >= starLine(data)) nd *= DRAFT_STAR_DECAY ** t.squad.filter(x => x.rating >= starLine(data)).length;
    // Free market (realism 0): interest and value from the rating and base price alone, the same for
    // every player whatever really happened to him. History blends in only with realism.
    const quality = Math.max(0, Math.min(1, (m.rating - 48) / 34));
    const free = (0.1 + 0.62 * quality) * nd;
    // Two draws per team whatever the branch, so the random sequence doesn't depend on history.
    const u = rand(state, 0, 1), v = rand(state, 0, 1);
    const market = underCap(m.valueLakh * nd * (0.7 + 0.55 * v), m.capLakh);
    let history: number, value: number;
    if (real && real.team === t.id) {
      history = 1; // the real buyer turns up
      // Blend "what they really paid" with "what the market thinks", by the realism setting.
      value = w * real.priceLakh * (1 + 0.15 * u) + (1 - w) * market;
    } else if (real && t.id === underbidder) {
      history = 1;
      value = w * real.priceLakh * (UNDERBID_LO + (0.98 - UNDERBID_LO) * u) + (1 - w) * market;
    } else if (real) {
      // Rivals: with high realism they act as underbidders, pushing the price towards the real figure but
      // stopping short of it, unless the real buyer can't chase (then it's a free market for that player).
      const anchored = realTeamCanChase ? w : 0;
      history = nd * (realTeamCanChase ? RIVAL_BASE + RIVAL_WAR * war : 0.7);
      const lo = 0.6 + WAR_FLOOR * war;
      value = anchored * real.priceLakh * (lo + (0.97 - lo) * u) + (1 - anchored) * market;
    } else {
      // Went unsold in reality.
      history = (p.status === 'capped' ? 0.14 : 0.05) * nd * like * 0.4;
      value = market;
    }
    let interest = w * history + (1 - w) * free;
    // The real buyer and the underbidder of a real bidding war turn up for it.
    if (k > 0 && real && (real.team === t.id || t.id === underbidder)) interest = Math.max(interest, w + (1 - w) * war);
    if (state.round === 2) interest *= 0.6;
    // Draft: every franchise must fill its squad, so in the accelerated round one that is short turns up for anyone it can afford.
    const short = data.draft && state.round === 2 && t.squad.length < data.rules.squadMin;
    if (short) { interest = 1; value = Math.max(value, p.basePriceLakh); }
    if (rand(state, 0, 1) >= interest) continue;
    const cap = Math.min(maxBidLakh(data, t) - reserveLakh, Math.round(value));
    if (cap >= p.basePriceLakh) {
      limits[t.id] = cap;
      if (k > 0 && real && war > FIRM_WAR && (real.team === t.id || t.id === underbidder)) firm.push(t.id);
    }
  }
  return { limits, firm };
}

/** AI teams that would bid right now at the next amount. */
export function aiCandidates(data: SeasonData, state: AuctionState): TeamId[] {
  const lot = state.lot;
  if (!lot || lot.status !== 'open') return [];
  const amount = nextBidLakh(data, state);
  return Object.keys(lot.aiLimits).filter(id => id !== lot.leader && lot.aiLimits[id]! >= amount && canBid(data, state, id, amount).ok);
}

/**
 * One AI move: either an AI team bids, or one hesitates near its limit and drops out.
 * Returns the team that bid, or null if none did. The caller decides when to call this
 * (for example after a random 0.2–0.7× hammer-timer delay) so bids feel human.
 */
export function aiStep(data: SeasonData, state: AuctionState): TeamId | null {
  const lot = state.lot;
  const cands = aiCandidates(data, state);
  if (!lot || !cands.length) return null;
  const amount = nextBidLakh(data, state);
  const weights = cands.map(id => lot.aiLimits[id]! - amount + 5);
  let r = rand(state, 0, weights.reduce((a, b) => a + b, 0));
  let pick = cands[0]!;
  for (let i = 0; i < cands.length; i++) { r -= weights[i]!; if (r <= 0) { pick = cands[i]!; break; } }
  if (amount > 0.85 * lot.aiLimits[pick]! && !lot.aiFirm?.includes(pick) && rand(state, 0, 1) < hesitation(personalityOf(pick))) { delete lot.aiLimits[pick]; return null; }
  bid(data, state, pick);
  return pick;
}

export const aiWantsToBid = (data: SeasonData, state: AuctionState) => aiCandidates(data, state).length > 0;

// ---------- lot flow ----------

/** Hammer down on the open lot: sold to the leader, or unsold. With RTM rules the old franchise may get a say first (status 'rtm'). */
export function closeLot(data: SeasonData, state: AuctionState): void {
  const lot = state.lot;
  if (!lot || lot.status !== 'open') return;
  const p = player(data, lot.playerId);
  if (lot.leader && lot.bidLakh !== null) {
    const rtmTeam = rtmTeamFor(data, state, lot.leader, lot.bidLakh);
    if (rtmTeam) {
      lot.status = 'rtm';
      lot.rtm = { team: rtmTeam, stage: 'claim', priceLakh: lot.bidLakh };
      return;
    }
    sell(data, state, lot.leader, lot.bidLakh, false);
  } else {
    lot.status = 'unsold';
    if (state.round === 1) state.unsold.push(p.id);
    state.log.push({ kind: 'unsold', playerId: p.id, round: state.round });
  }
}

function sell(data: SeasonData, state: AuctionState, teamId: TeamId, priceLakh: number, rtm: boolean): void {
  const lot = state.lot!;
  const p = player(data, lot.playerId);
  const t = state.teams[teamId]!;
  t.purseLakh -= priceLakh;
  t.squad.push({ playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: state.market[p.id]!.rating, priceLakh });
  state.sold[p.id] = { team: t.id, priceLakh };
  if (rtm) t.rtmLeft = Math.max(0, (t.rtmLeft ?? 0) - 1);
  lot.leader = teamId;
  lot.bidLakh = priceLakh;
  lot.status = 'sold';
  delete lot.rtm;
  state.log.push({ kind: 'sold', playerId: p.id, team: t.id, priceLakh, round: state.round, ...(rtm ? { rtm: true as const } : {}) });
}

// ---------- Right to Match ----------

/** The franchise that may use an RTM card on the open lot at this price, if any. */
export function rtmTeamFor(data: SeasonData, state: AuctionState, winner: TeamId, priceLakh: number): TeamId | null {
  if (!data.rules.rtm || !state.lot) return null;
  const p = player(data, state.lot.playerId);
  const t = p.prevTeam ? state.teams[p.prevTeam] : undefined;
  if (!t || t.id === winner || !t.rtmLeft) return null;
  if (t.rtmUncappedOnly && p.status !== 'uncapped') return null;
  if (fits(data, t, p) || maxBidLakh(data, t) < priceLakh) return null;
  return t.id;
}

/** Whose decision the RTM is waiting on: the old team (claim, match) or the winning bidder (raise). */
export function rtmActor(state: AuctionState): TeamId | null {
  const lot = state.lot;
  if (!lot || lot.status !== 'rtm' || !lot.rtm) return null;
  return lot.rtm.stage === 'raise' ? lot.leader : lot.rtm.team;
}

/** Most the winning bidder may raise to in the 2025 final-raise step. */
export function rtmMaxRaise(data: SeasonData, state: AuctionState): number {
  const lot = state.lot;
  if (!lot?.leader || !lot.rtm) return 0;
  return maxBidLakh(data, state.teams[lot.leader]!);
}

export type RtmAction = { kind: 'claim'; use: boolean } | { kind: 'raise'; toLakh: number | null } | { kind: 'match'; use: boolean };

/** Apply an RTM decision. Returns false if it doesn't fit the current stage. */
export function rtmDecide(data: SeasonData, state: AuctionState, action: RtmAction): boolean {
  const lot = state.lot;
  const r = lot?.rtm;
  if (!lot || lot.status !== 'rtm' || !r || !lot.leader) return false;
  if (action.kind !== r.stage) return false;
  const holder = state.teams[r.team]!;
  if (action.kind === 'claim') {
    if (!action.use) { sell(data, state, lot.leader, r.priceLakh, false); return true; }
    if (data.rules.rtm?.finalRaise) { r.stage = 'raise'; return true; }
    sell(data, state, r.team, r.priceLakh, true);
    return true;
  }
  if (action.kind === 'raise') {
    const to = action.toLakh;
    if (to === null || to <= r.priceLakh) { sell(data, state, r.team, r.priceLakh, true); return true; }
    if (to > rtmMaxRaise(data, state)) return false;
    r.priceLakh = to;
    lot.bidLakh = to;
    lot.bids.push({ team: lot.leader, amountLakh: to });
    // the old team can only match what it can afford
    if (maxBidLakh(data, holder) < to) { sell(data, state, lot.leader, to, false); return true; }
    r.stage = 'match';
    return true;
  }
  if (action.use && maxBidLakh(data, holder) >= r.priceLakh) sell(data, state, r.team, r.priceLakh, true);
  else sell(data, state, lot.leader, r.priceLakh, false);
  return true;
}

/** What the AI does at the current RTM step. */
export function aiRtmAction(data: SeasonData, state: AuctionState): RtmAction | null {
  const lot = state.lot;
  const r = lot?.rtm;
  if (!lot || lot.status !== 'rtm' || !r || !lot.leader) return null;
  const p = player(data, lot.playerId);
  const k = state.settings.realism;
  const real = realResult(data, p.id);
  const m = state.market[p.id]!;
  // how much a team thinks he's worth to them right now
  const worth = (teamId: TeamId) => {
    const t = state.teams[teamId]!;
    const free = underCap(m.valueLakh * need(data, state, t, p), m.capLakh);
    if (!real) return free;
    if (real.team === teamId) return k * real.priceLakh * 1.1 + (1 - k) * free;
    return (1 - k) * free + k * Math.min(free, real.priceLakh * 0.95);
  };
  if (r.stage === 'raise') {
    const limit = Math.min(lot.aiLimits[lot.leader] ?? worth(lot.leader), rtmMaxRaise(data, state));
    if (limit < r.priceLakh * 1.08) return { kind: 'raise', toLakh: null };
    // a final raise lands on a round number near what he's really worth to them
    const to = Math.floor(rand(state, 0.85, 1) * limit / 25) * 25;
    return { kind: 'raise', toLakh: to > r.priceLakh ? to : null };
  }
  // Using a card costs a future option, so the old team only matches when it really wants him back:
  // with realism, the ones it really kept; otherwise when he's clearly worth the price.
  const realKeep = !!real && real.team === r.team;
  if (r.stage === 'claim' && rand(state, 0, 1) < k) return { kind: 'claim', use: realKeep && worth(r.team) >= r.priceLakh * 0.9 };
  return { kind: r.stage, use: worth(r.team) * rand(state, 0.85, 1.05) >= r.priceLakh * (r.stage === 'claim' ? 1.2 : 1) };
}

/** Settle an RTM step for whoever owes it: the AI decides, a human is treated as saying no. */
export function settleRtm(data: SeasonData, state: AuctionState): void {
  for (let guard = 0; guard < 5 && state.lot?.status === 'rtm'; guard++) {
    const actor = rtmActor(state)!;
    const stage = state.lot.rtm!.stage;
    const no: RtmAction = stage === 'raise' ? { kind: 'raise', toLakh: null } : { kind: stage, use: false };
    const action = state.teams[actor]!.human ? no : aiRtmAction(data, state) ?? no;
    if (!rtmDecide(data, state, action)) rtmDecide(data, state, no);
  }
}

/** Move to the next lot (skipping players nobody can take), switching to the accelerated round or finishing as needed. */
export function nextLot(data: SeasonData, state: AuctionState): void {
  if (state.lot && (state.lot.status === 'open' || state.lot.status === 'rtm')) throw new Error('Close the open lot first');
  state.cursor++;
  openLot(data, state);
}

/**
 * Work out the open lot's AI limits again, after a franchise changed hands between lots (AI to human or back).
 * Only a fresh lot: once someone has bid, it does nothing.
 */
export function refreshLot(data: SeasonData, state: AuctionState): void {
  const lot = state.lot;
  if (!lot || lot.status !== 'open' || lot.bids.length) return;
  const ai = aiLimitsFor(data, state, player(data, lot.playerId));
  lot.aiLimits = ai.limits;
  if (ai.firm.length) lot.aiFirm = ai.firm; else delete lot.aiFirm;
}

function anyRoomLeft(data: SeasonData, state: AuctionState): boolean {
  return Object.values(state.teams).some(t => t.squad.length < data.rules.squadMax && maxBidLakh(data, t) >= data.rules.minPlayerPriceLakh);
}

function openLot(data: SeasonData, state: AuctionState): void {
  for (;;) {
    if (!anyRoomLeft(data, state)) return finish(state);
    if (state.cursor >= state.order.length) {
      if (state.round === 1 && data.rules.acceleratedRound && state.unsold.length) {
        state.round = 2; state.order = data.draft ? draftRound2(data, state) : state.unsold.slice(); state.unsold = []; state.cursor = 0;
        continue;
      }
      return finish(state);
    }
    const p = player(data, state.order[state.cursor]!);
    const someoneCan = Object.values(state.teams).some(t => !fits(data, t, p) && maxBidLakh(data, t) >= p.basePriceLakh);
    if (!someoneCan) {
      if (state.round === 1) state.unsold.push(p.id);
      state.log.push({ kind: 'unsold', playerId: p.id, round: state.round });
      state.cursor++;
      continue;
    }
    const ai = aiLimitsFor(data, state, p);
    state.lot = { playerId: p.id, bidLakh: null, leader: null, bids: [], aiLimits: ai.limits, ...(ai.firm.length ? { aiFirm: ai.firm } : {}), status: 'open' };
    return;
  }
}

/**
 * The draft's accelerated round: hundreds go unsold, so it offers the best of them by rating (a few per
 * open slot), plus the best-rated Indian and overseas players at the minimum price, so a franchise low on purse
 * or with its overseas places full can still fill up.
 */
function draftRound2(data: SeasonData, state: AuctionState): PlayerId[] {
  const open = Object.values(state.teams).reduce((n, t) => n + Math.max(0, data.rules.squadMax - t.squad.length), 0);
  const byRating = state.unsold.slice().sort((a, b) => state.market[b]!.rating - state.market[a]!.rating);
  const pick = new Set(byRating.slice(0, Math.max(DRAFT_ROUND2_MIN, DRAFT_ROUND2_PER_SLOT * open)));
  const cheap = byRating.filter(id => player(data, id).basePriceLakh <= data.rules.minPlayerPriceLakh);
  // Indian players too: a franchise with its overseas places full can only fill up with them
  for (const overseas of [false, true]) for (const id of cheap.filter(id => player(data, id).overseas === overseas).slice(0, 2 * open)) pick.add(id);
  return byRating.filter(id => pick.has(id));
}

function finish(state: AuctionState): void {
  state.phase = 'finished';
  state.lot = null;
}

/**
 * Resolve the open lot instantly with AI teams only (humans are treated as having passed).
 * With settle = false an RTM step is left open (status 'rtm') for the caller to run.
 */
export function simulateLot(data: SeasonData, state: AuctionState, settle = true): void {
  for (let guard = 0; guard < 1000 && aiCandidates(data, state).length; guard++) aiStep(data, state);
  closeLot(data, state);
  if (settle) settleRtm(data, state);
}

/** Skip ahead: resolve lots until stop(nextPlayer) is true or the auction ends. Leaves the stopping lot open. */
export function simulateUntil(data: SeasonData, state: AuctionState, stop: (p: PoolPlayer) => boolean): void {
  for (let guard = 0; guard < 5000 && state.phase === 'running'; guard++) {
    if (state.lot?.status === 'open') simulateLot(data, state);
    if (state.lot?.status === 'rtm') settleRtm(data, state);
    nextLot(data, state);
    if (state.phase === 'running' && stop(player(data, state.lot!.playerId))) return;
  }
}

// keep rng helpers reachable for callers that need extra randomness tied to the auction seed
export { next as rngNext };

function clamp(x: number, a: number, b: number) { return Math.max(a, Math.min(b, x)); }
