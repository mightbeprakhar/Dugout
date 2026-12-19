// The auction engine: pure game rules, no UI, no clock.
//
// - Functions mutate the AuctionState passed in (clone it first if you need the old one).
// - Time lives outside the engine. The caller (a React client for solo play, or the room
//   server in multiplayer) owns the hammer timer and decides when to call aiStep() and closeLot().
// - All randomness goes through the seeded RNG stored in state.rngState, so the same seed and the
//   same sequence of calls always give the same auction. That keeps multiplayer and replays in sync.

import type { AuctionState, PlayerId, PoolPlayer, Role, SeasonData, Settings, TeamId, TeamState } from './types';
import { gauss, next, rand, seedFrom } from './rng';

export type Result = { ok: true } | { ok: false; reason: BidRefusal };
export type BidRefusal = 'not-running' | 'no-open-lot' | 'unknown-team' | 'already-leading' | 'squad-full' | 'overseas-full' | 'purse';

const IDEAL: Record<Role, number> = { WK: 2, BAT: 6, AR: 6, PACE: 6, SPIN: 3 };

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

/** Most a team may bid while still keeping the minimum price for every slot it must fill to reach squadMin. */
export function maxBidLakh(data: SeasonData, t: TeamState): number {
  const stillNeeded = Math.max(0, data.rules.squadMin - (t.squad.length + 1));
  return t.purseLakh - stillNeeded * data.rules.minPlayerPriceLakh;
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

/** Placeholder rating until the stats pipeline exists: real price if known, else base price and status. */
export function estimateRating(data: SeasonData, p: PoolPlayer): number {
  const real = realResult(data, p.id);
  const r = real
    ? 60 + 9.5 * Math.log(1 + real.priceLakh / 100)
    : 55 + 6 * Math.log(p.basePriceLakh / data.rules.minPlayerPriceLakh) + (p.status === 'capped' ? 4 : 0);
  return Math.round(Math.max(45, Math.min(95, r)));
}

export function createAuction(data: SeasonData, settings: Settings, seed: number | string): AuctionState {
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
  };
  for (const t of data.teams) {
    state.teams[t.id] = {
      id: t.id,
      human: settings.humans.includes(t.id),
      purseLakh: t.purseLakh,
      startPurseLakh: t.purseLakh,
      squad: t.retained.map(r => ({ playerId: r.id, name: r.name, role: r.role, overseas: r.overseas, rating: r.ratingEstimate, priceLakh: null })),
    };
  }
  for (const p of data.pool) {
    const real = realResult(data, p.id);
    const noise = Math.exp(gauss(state) * 0.3);
    const anchor = real ? real.priceLakh : p.basePriceLakh * (p.status === 'capped' ? 1.15 : 1);
    state.market[p.id] = { valueLakh: Math.round(anchor * noise), rating: estimateRating(data, p) };
  }
  openLot(data, state);
  return state;
}

// ---------- AI ----------

function roleCounts(t: TeamState): Record<Role, number> {
  const c: Record<Role, number> = { WK: 0, BAT: 0, AR: 0, PACE: 0, SPIN: 0 };
  for (const p of t.squad) c[p.role]++;
  return c;
}

/**
 * Roles of the players this team really bought that are now off the table (taken by someone else or passed over),
 * so the AI looks for a replacement in that role instead of leaving the gap.
 */
function missedRealTargets(data: SeasonData, state: AuctionState, t: TeamState, role: Role): number {
  let n = 0;
  for (const r of data.results) {
    if (r.team !== t.id) continue;
    const p = player(data, r.playerId);
    if (p.role !== role) continue;
    const gone = (state.sold[p.id] && state.sold[p.id]!.team !== t.id) || state.log.some(e => e.kind === 'unsold' && e.playerId === p.id);
    if (gone) n++;
  }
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
function aiLimitsFor(data: SeasonData, state: AuctionState, p: PoolPlayer): Record<TeamId, number> {
  const limits: Record<TeamId, number> = {};
  const real = realResult(data, p.id);
  const k = state.settings.realism;
  const realTeam = real ? state.teams[real.team] : undefined;
  const realTeamCanChase = !!realTeam && !realTeam.human && !fits(data, realTeam, p);
  for (const t of Object.values(state.teams)) {
    if (t.human || fits(data, t, p)) continue;
    const m = state.market[p.id]!;
    const nd = need(data, state, t, p);
    let interest: number, value: number;
    if (real && real.team === t.id) {
      interest = 0.55 + 0.45 * k; // the real buyer usually turns up
      // Blend "what they really paid" with "what the market thinks", by the realism setting.
      value = k * real.priceLakh * rand(state, 1.0, 1.15) + (1 - k) * m.valueLakh * nd * rand(state, 0.7, 1.25);
    } else if (real) {
      // Rivals: with high realism they act as underbidders, pushing the price towards the real figure but
      // stopping short of it, unless the real buyer can't chase (then it's a free market for that player).
      const anchored = realTeamCanChase ? k : 0;
      interest = 0.7 * nd * (realTeamCanChase ? 1 - 0.4 * k : 1);
      value = anchored * real.priceLakh * rand(state, 0.6, 0.97) + (1 - anchored) * m.valueLakh * nd * rand(state, 0.7, 1.25);
    } else {
      // Went unsold in reality.
      interest = (p.status === 'capped' ? 0.14 : 0.05) * nd * (1 - 0.6 * k);
      value = m.valueLakh * nd * rand(state, 0.7, 1.25);
    }
    if (state.round === 2) interest *= 0.6;
    if (rand(state, 0, 1) >= interest) continue;
    const cap = Math.min(maxBidLakh(data, t), Math.round(value));
    if (cap >= p.basePriceLakh) limits[t.id] = cap;
  }
  return limits;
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
  if (amount > 0.85 * lot.aiLimits[pick]! && rand(state, 0, 1) < 0.25) { delete lot.aiLimits[pick]; return null; }
  bid(data, state, pick);
  return pick;
}

export const aiWantsToBid = (data: SeasonData, state: AuctionState) => aiCandidates(data, state).length > 0;

// ---------- lot flow ----------

/** Hammer down on the open lot: sold to the leader, or unsold. */
export function closeLot(data: SeasonData, state: AuctionState): void {
  const lot = state.lot;
  if (!lot || lot.status !== 'open') return;
  const p = player(data, lot.playerId);
  if (lot.leader && lot.bidLakh !== null) {
    const t = state.teams[lot.leader]!;
    t.purseLakh -= lot.bidLakh;
    t.squad.push({ playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: state.market[p.id]!.rating, priceLakh: lot.bidLakh });
    state.sold[p.id] = { team: t.id, priceLakh: lot.bidLakh };
    lot.status = 'sold';
    state.log.push({ kind: 'sold', playerId: p.id, team: t.id, priceLakh: lot.bidLakh, round: state.round });
  } else {
    lot.status = 'unsold';
    if (state.round === 1) state.unsold.push(p.id);
    state.log.push({ kind: 'unsold', playerId: p.id, round: state.round });
  }
}

/** Move to the next lot (skipping players nobody can take), switching to the accelerated round or finishing as needed. */
export function nextLot(data: SeasonData, state: AuctionState): void {
  if (state.lot && state.lot.status === 'open') throw new Error('Close the open lot first');
  state.cursor++;
  openLot(data, state);
}

function anyRoomLeft(data: SeasonData, state: AuctionState): boolean {
  return Object.values(state.teams).some(t => t.squad.length < data.rules.squadMax && maxBidLakh(data, t) >= data.rules.minPlayerPriceLakh);
}

function openLot(data: SeasonData, state: AuctionState): void {
  for (;;) {
    if (!anyRoomLeft(data, state)) return finish(state);
    if (state.cursor >= state.order.length) {
      if (state.round === 1 && data.rules.acceleratedRound && state.unsold.length) {
        state.round = 2; state.order = state.unsold.slice(); state.unsold = []; state.cursor = 0;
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
    state.lot = { playerId: p.id, bidLakh: null, leader: null, bids: [], aiLimits: aiLimitsFor(data, state, p), status: 'open' };
    return;
  }
}

function finish(state: AuctionState): void {
  state.phase = 'finished';
  state.lot = null;
}

/** Resolve the open lot instantly with AI teams only (humans are treated as having passed). */
export function simulateLot(data: SeasonData, state: AuctionState): void {
  for (let guard = 0; guard < 1000 && aiCandidates(data, state).length; guard++) aiStep(data, state);
  closeLot(data, state);
}

/** Skip ahead: resolve lots until stop(nextPlayer) is true or the auction ends. Leaves the stopping lot open. */
export function simulateUntil(data: SeasonData, state: AuctionState, stop: (p: PoolPlayer) => boolean): void {
  for (let guard = 0; guard < 5000 && state.phase === 'running'; guard++) {
    if (state.lot?.status === 'open') simulateLot(data, state);
    nextLot(data, state);
    if (state.phase === 'running' && stop(player(data, state.lot!.playerId))) return;
  }
}

// keep rng helpers reachable for callers that need extra randomness tied to the auction seed
export { next as rngNext };

function clamp(x: number, a: number, b: number) { return Math.max(a, Math.min(b, x)); }
