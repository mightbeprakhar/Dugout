// Client-side read of what a team may do on the open lot. Uses the engine's own rule functions.

import { bidStep, fits, maxBidLakh, player } from '../engine/auction';
import type { SeasonData, TeamId } from '../engine/types';
import type { PublicAuction, PublicLot } from '../room/protocol';
import { teamState } from './squads';

export function nextBidFor(data: SeasonData, lot: PublicLot): number {
  return lot.bidLakh === null ? player(data, lot.playerId).basePriceLakh : lot.bidLakh + bidStep(data, lot.bidLakh);
}

/** Why this team can't bid right now, or null if it can. */
export function bidBlock(data: SeasonData, a: PublicAuction, lot: PublicLot, team: TeamId): string | null {
  if (lot.status !== 'open') return 'Hammer down';
  if (lot.leader === team) return 'Top bid is yours';
  const t = teamState(data, a, team);
  const misfit = fits(data, t, player(data, lot.playerId));
  if (misfit === 'squad-full') return 'Squad full';
  if (misfit === 'overseas-full') return 'No overseas slots';
  if (nextBidFor(data, lot) > maxBidLakh(data, t)) return 'Purse too thin';
  return null;
}

export function maxBidOf(data: SeasonData, a: PublicAuction, team: TeamId): number {
  return Math.max(0, maxBidLakh(data, teamState(data, a, team)));
}
