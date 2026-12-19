// How each AI franchise likes to bid. The traits come from what each franchise really did in
// every IPL auction since 2008 (share of buys that were their own former players, uncapped share,
// overseas share of spend, how much over base price they paid, how early they spent, which roles took
// their money), plus a little reputation. They shape the free-market part of AI valuations: at
// realism 1 the AI still chases its real buys at the real price, so personalities mostly show at
// lower realism, and in who bids on what, how fast, and who walks away near their limit.

import type { PoolPlayer, Role, TeamId } from './types';

export type Personality = {
  label: string;
  blurb: string;
  /** +1 spends hard in the first part of the auction, −1 waits for the later sets. */
  tempo: number;
  /** +1 chases marquee players, −1 prefers depth. */
  stars: number;
  /** 0–1: pull towards players who played for this franchise before. */
  loyalty: number;
  /** +1 favours uncapped players, −1 proven internationals. */
  youth: number;
  /** +1 favours overseas players, −1 home-grown. */
  overseas: number;
  /** +1 bargain hunter (values low, walks away near its limit), −1 pays over the odds. */
  thrift: number;
  /** Roles it pays extra for. */
  roles?: Partial<Record<Role, number>>;
  /** +1 bids fast, −1 takes its time. */
  pace: number;
};

const BOWL = { PACE: 1, SPIN: 1 } as const;

export const PERSONALITIES: Record<string, Personality> = {
  CSK: { label: 'Loyal core', blurb: 'Brings old faces home, backs experience and all-rounders.', tempo: 0, stars: -0.2, loyalty: 0.8, youth: -0.5, overseas: -0.2, thrift: 0.4, roles: { AR: 1 }, pace: -0.3 },
  MI: { label: 'Talent scouts', blurb: 'Finds uncapped and overseas bowlers cheap.', tempo: -0.2, stars: -0.3, loyalty: 0.3, youth: 0.6, overseas: 0.5, thrift: 0.5, roles: BOWL, pace: 0 },
  KKR: { label: 'Early movers', blurb: 'Spends big in the first sets and loves a reunion.', tempo: 0.8, stars: 0.4, loyalty: 0.9, youth: -0.1, overseas: 0.4, thrift: 0, pace: 0.6 },
  RR: { label: 'Moneyball', blurb: 'Patient, value-first, happy to let stars go.', tempo: -0.7, stars: -0.6, loyalty: 0.2, youth: 0.3, overseas: 0, thrift: 0.9, roles: BOWL, pace: -0.5 },
  DC: { label: 'Big swings', blurb: 'Goes after the headline names and pays up.', tempo: 0.3, stars: 0.6, loyalty: 0.5, youth: -0.1, overseas: 0, thrift: -0.3, pace: 0.4 },
  PBKS: { label: 'Free spenders', blurb: 'Rebuilds every year and bids loudly for stars.', tempo: 0.3, stars: 0.6, loyalty: 0, youth: 0, overseas: 0, thrift: -0.5, pace: 0.7 },
  RCB: { label: 'Star chasers', blurb: 'Hunts marquee batters and all-rounders.', tempo: 0.3, stars: 0.7, loyalty: 0, youth: -0.1, overseas: 0.3, thrift: 0, roles: { AR: 0.6 }, pace: 0.3 },
  SRH: { label: 'Bowling first', blurb: 'Builds around a deep attack, then fills the gaps.', tempo: 0, stars: -0.2, loyalty: -0.2, youth: 0.2, overseas: -0.2, thrift: 0.3, roles: BOWL, pace: 0 },
  GT: { label: 'All in on bowling', blurb: 'Moves early and pays what it takes for bowlers.', tempo: 0.6, stars: 0, loyalty: -0.3, youth: 0, overseas: 0, thrift: -0.6, roles: { PACE: 1.3, SPIN: 1 }, pace: 0.4 },
  LSG: { label: 'Fresh blood', blurb: 'Bets on uncapped talent and keeper-batters.', tempo: 0.5, stars: 0, loyalty: -0.2, youth: 0.8, overseas: -0.4, thrift: 0, roles: { WK: 1.3 }, pace: 0.2 },
  DCH: { label: 'Overseas firepower', blurb: 'Spends most of its purse on overseas stars.', tempo: 0.3, stars: 0.4, loyalty: -0.6, youth: -0.8, overseas: 0.9, thrift: -0.2, pace: 0.2 },
  KTK: { label: 'Batting depth', blurb: 'Spreads the money over a long batting order.', tempo: 0, stars: -0.5, loyalty: -0.6, youth: -0.5, overseas: 0, thrift: -0.2, roles: { BAT: 1.2 }, pace: 0 },
  PWI: { label: 'Deep pockets', blurb: 'Pays well over the odds, but rarely for one big name.', tempo: 0, stars: -0.6, loyalty: -0.3, youth: -0.8, overseas: 0, thrift: -0.9, roles: { BAT: 0.6, AR: 0.6 }, pace: 0.5 },
  GL: { label: 'Home-grown', blurb: 'Leans on Indian and uncapped bowlers.', tempo: 0, stars: -0.5, loyalty: -0.3, youth: 0.6, overseas: -0.7, thrift: 0.3, roles: BOWL, pace: 0 },
  RPS: { label: 'All-rounder hunters', blurb: 'Pays for overseas all-rounders above all.', tempo: 0.3, stars: 0.3, loyalty: -0.6, youth: 0, overseas: 0.7, thrift: 0.2, roles: { AR: 1.4 }, pace: 0.2 },
};

/** Old names of the same franchise. */
const FRANCHISE: Record<string, string> = { DD: 'DC', KXIP: 'PBKS' };
export const franchiseOf = (id: TeamId): string => FRANCHISE[id] ?? id;

const NEUTRAL: Personality = { label: 'Balanced', blurb: 'No strong habits.', tempo: 0, stars: 0, loyalty: 0, youth: 0, overseas: 0, thrift: 0, pace: 0 };
export const personalityOf = (id: TeamId): Personality => PERSONALITIES[franchiseOf(id)] ?? NEUTRAL;

/** Whether the player has played for this franchise (under any of its names) before. */
export const playedFor = (p: PoolPlayer, team: TeamId): boolean => {
  const f = franchiseOf(team);
  return !!p.played?.some(t => franchiseOf(t) === f);
};

/**
 * How much this franchise likes this player, at this point in the auction (progress 0 at the first
 * lot, 1 at the last), as a multiplier on its free-market valuation. About 1 on average.
 */
export function taste(per: Personality, p: PoolPlayer, rating: number, progress: number, team: TeamId): number {
  let m = 1 + 0.18 * per.tempo * (1 - 2 * progress);
  if (rating >= 80) m *= 1 + 0.18 * per.stars;
  else if (rating < 60) m *= 1 - 0.08 * per.stars;
  if (playedFor(p, team)) m *= 1 + 0.35 * per.loyalty;
  if (p.status === 'uncapped') m *= 1 + 0.15 * per.youth;
  else m *= 1 - 0.05 * per.youth;
  if (p.overseas) m *= 1 + 0.15 * per.overseas;
  const r = per.roles?.[p.role];
  if (r) m *= 1 + 0.12 * r;
  return m * (1 - 0.12 * per.thrift);
}

/** Chance a bidder walks away once the price is past 85% of its limit. */
export const hesitation = (per: Personality): number => 0.25 + 0.15 * per.thrift;

/** Scales the AI's reaction time before a bid: under 1 is quicker. */
export const reaction = (per: Personality): number => 1 - 0.25 * per.pace;
