// Player ratings from what was known BEFORE the auction, never from what happened in it.
//
// results.json (who really bought whom, for how much) may only steer how closely AI teams replay
// history (settings.realism). It must never feed a rating, a sim profile, anything on screen, or
// the AI's free-market valuation. A test empties results.json and checks nothing here moves.
//
// - With an IPL record (stats.json, matches before the auction): the record's batting/bowling skills,
//   which the pipeline already shrinks towards the prior below for small samples.
// - Without one: the prior, from the base price the player set, capped/uncapped status, role and
//   whether he's in a marquee set. (Age would help; our sources don't have it.)
//
// Used by the engine (estimateRating) and by the data pipeline (scripts/data/), so both agree.

import type { PoolPlayer, Role } from './types';

/** The pre-auction facts the prior reads. */
export type Facts = Pick<PoolPlayer, 'basePriceLakh' | 'status' | 'role' | 'set'>;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

/** Marquee sets (M1, M2, …) are where the auction puts its headline names before it starts. */
export const isMarquee = (set: string) => /^M\d/.test(set);

/**
 * Rating (45–95) from pre-auction facts alone. A ₹2 Cr capped marquee name lands around 80; a capped
 * ₹2 Cr player around 72; an uncapped player at the minimum around 50.
 */
export function priorRating(p: Facts, minPriceLakh: number): number {
  const steps = Math.log(Math.max(1, p.basePriceLakh / Math.max(1, minPriceLakh)));
  const r = 50 + 7.5 * steps + (p.status === 'capped' ? 5 : 0) + (isMarquee(p.set) ? 7 : 0);
  return Math.round(clamp(r, 45, 92));
}

/** Rating implied by sim skills for a role (inverse of the placeholder profile in src/sim/model.ts). */
export function ratingFromSkills(role: Role, s: { bat: number; bowl: number }): number {
  const bat = (s.bat - (role === 'WK' ? 0.36 : role === 'AR' ? 0.28 : 0.4)) / (role === 'AR' ? 0.45 : 0.55);
  const bowl = (s.bowl - (role === 'AR' ? 0.3 : 0.42)) / (role === 'AR' ? 0.42 : 0.55);
  const q = role === 'BAT' || role === 'WK' ? bat
    : role === 'AR' ? Math.max(bat, bowl) * 0.6 + Math.min(bat, bowl) * 0.4
    : bowl;
  return Math.round(clamp(45 + 50 * q, 45, 95));
}

/** The skills part of a pre-auction IPL record, as the loader attaches it to a pool player. */
export type Skill = { bat: number; bowl: number; m: number };

/** A player's rating as of the auction: his IPL record if he has one, else the prior. */
export function preAuctionRating(p: Facts, minPriceLakh: number, skill?: Skill): number {
  return skill ? ratingFromSkills(p.role, skill) : priorRating(p, minPriceLakh);
}

/**
 * What a free market would pay, from the rating and the base price only (the AI's valuation at
 * realism 0). At scale 1, roughly: base price for a 55, ₹2 Cr for a 72, ₹10 Cr for an 85;
 * marketScale() fits the scale to the season's purses.
 */
export function freeMarketValue(rating: number, basePriceLakh: number, scale = 1): number {
  return Math.max(basePriceLakh, Math.round(scale * 20 * Math.exp((rating - 50) / 8.6)));
}

/**
 * How much money this auction has, relative to the free-market curve: the curve is in lakh, but
 * purses grew about threefold from 2008 to 2025 and a mini-auction has far less to spend. The scale
 * makes the free-market values of the best players, one per open squad slot, add up to MARKET_SHARE of
 * the purses in the room. Pre-auction facts only: purses, squad sizes, ratings and base prices.
 */
/** The free market's share of the purses in the room (more, and purses bind before taste does). */
const MARKET_SHARE = 0.6;

export function marketScale(players: { rating: number; basePriceLakh: number }[], purseLakh: number, openSlots: number): number {
  const top = players.map(p => freeMarketValue(p.rating, p.basePriceLakh)).sort((a, b) => b - a).slice(0, Math.max(1, openSlots));
  const sum = top.reduce((s, v) => s + v, 0);
  return sum > 0 ? Math.max(0.3, Math.min(4, (MARKET_SHARE * purseLakh) / sum)) : 1;
}
