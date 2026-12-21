// Client-side read of what a team may do on the open lot. Uses the engine's own rule functions.

import { bidStep, fits, maxBidLakh, overseasCount, player } from '../engine/auction';
import type { LogEntry, PoolPlayer, SeasonData, TeamId, TeamState } from '../engine/types';
import type { BlockReason, PublicAuction, PublicLot, RoomView } from '../room/protocol';
import { money } from './format';
import { squadOf, teamState } from './squads';

export function nextBidFor(data: SeasonData, lot: PublicLot): number {
  return lot.bidLakh === null ? player(data, lot.playerId).basePriceLakh : lot.bidLakh + bidStep(data, lot.bidLakh);
}

/** Why a team can't bid on a player whatever it does: the rule, a full line for the lot card, a short one for the Bid button. */
export interface Block {
  reason: BlockReason;
  text: string;
  short: string;
}

/** The block for a team in this state facing this player at this price, or null if it may bid. */
export function blockFor(data: SeasonData, t: TeamState, p: PoolPlayer, priceLakh: number, opening = true): Block | null {
  const misfit = fits(data, t, p);
  if (misfit === 'squad-full') {
    const s = `Squad full (${t.squad.length}/${data.rules.squadMax})`;
    return { reason: misfit, text: s, short: s };
  }
  if (misfit === 'overseas-full') {
    const n = `${overseasCount(t)}/${data.rules.overseasMax}`;
    return { reason: misfit, text: `Overseas slots full (${n})`, short: `Overseas full (${n})` };
  }
  const max = Math.max(0, maxBidLakh(data, t));
  if (priceLakh > max) {
    const kept = t.purseLakh > max ? `${money(max)} free to bid` : `${money(max)} left`;
    return { reason: 'purse', text: `Not enough purse (${kept}, ${opening ? 'base' : 'next bid'} ${money(priceLakh)})`, short: 'Not enough purse' };
  }
  return null;
}

/**
 * Why this team can't bid on the lot on screen, or null. During the reveal of a lot that was settled
 * at once, the room says who couldn't bid (event.quick); the reason is read off the team as it is.
 */
export function lotBlock(data: SeasonData, a: PublicAuction, view: RoomView, team: TeamId): Block | null {
  const lot = view.lot;
  if (!lot) return null;
  const p = player(data, lot.playerId);
  if (lot.status === 'open') {
    if (lot.leader === team) return null;
    return blockFor(data, teamState(data, a, team), p, nextBidFor(data, lot), lot.bidLakh === null);
  }
  const e = view.event;
  if ((e?.kind === 'sold' || e?.kind === 'unsold') && e.playerId === lot.playerId && e.quick?.[team]) {
    return blockFor(data, teamState(data, a, team), p, p.basePriceLakh) ?? { reason: e.quick[team]!, text: 'You couldn’t bid on him', short: 'Couldn’t bid' };
  }
  return null;
}

/** Why this team can't bid right now (Bid button text), or null if it can. */
export function bidBlock(data: SeasonData, a: PublicAuction, lot: PublicLot, team: TeamId): string | null {
  if (lot.status !== 'open') return 'Hammer down';
  if (lot.leader === team) return 'Top bid is yours';
  return blockFor(data, teamState(data, a, team), player(data, lot.playerId), nextBidFor(data, lot), lot.bidLakh === null)?.short ?? null;
}

/** Winning this lot would take the team's last overseas slot. */
export function lastOverseasSlot(data: SeasonData, a: PublicAuction, lot: PublicLot, team: TeamId): boolean {
  if (!player(data, lot.playerId).overseas) return false;
  return data.rules.overseasMax - overseasCount(teamState(data, a, team)) === 1;
}

export function maxBidOf(data: SeasonData, a: PublicAuction, team: TeamId): number {
  return Math.max(0, maxBidLakh(data, teamState(data, a, team)));
}

/** A run of lots in a row (by the hammer log) that a team couldn't bid on when they came up. */
export interface BlockedRun {
  team: TeamId;
  /** The rule, when every lot in the run was blocked by the same one. */
  reason: BlockReason | null;
  /** Indexes into the auction log, oldest first. */
  entries: number[];
}

/**
 * Replay the hammer log for one team: which lots it couldn't bid on as they opened (at the base price),
 * grouped into runs of at least `min` in a row.
 */
export function blockedRuns(data: SeasonData, a: PublicAuction, team: TeamId, min = 2): BlockedRun[] {
  const pub = a.teams[team];
  if (!pub) return [];
  const t: TeamState = { ...pub, purseLakh: pub.startPurseLakh, squad: squadOf(data, null, team) };
  const runs: BlockedRun[] = [];
  let cur: BlockedRun | null = null;
  const close = () => { if (cur && cur.entries.length >= min) runs.push(cur); cur = null; };
  a.log.forEach((e: LogEntry, i) => {
    const p = player(data, e.playerId);
    const b = blockFor(data, t, p, p.basePriceLakh);
    if (b) {
      if (!cur) cur = { team, reason: b.reason, entries: [] };
      else if (cur.reason !== b.reason) cur.reason = null;
      cur.entries.push(i);
    } else close();
    if (e.kind === 'sold' && e.team === team) {
      t.squad = [...t.squad, { playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: 0, priceLakh: e.priceLakh }];
      t.purseLakh -= e.priceLakh;
    }
  });
  close();
  return runs;
}

const RUN_KIND: Record<BlockReason, string> = { 'overseas-full': 'overseas lots', 'squad-full': 'lots', purse: 'lots' };
const RUN_WHY: Record<BlockReason, string> = { 'overseas-full': 'you couldn’t bid on', 'squad-full': 'after your squad filled up', purse: 'your purse couldn’t cover' };

/** "6 overseas lots you couldn't bid on: Hetmyer → SRH ₹2 Cr, …" */
export function runSummary(data: SeasonData, a: PublicAuction, run: BlockedRun, prefix = ''): string {
  const head = run.reason ? `${run.entries.length} ${RUN_KIND[run.reason]} ${RUN_WHY[run.reason]}` : `${run.entries.length} lots you couldn’t bid on`;
  const items = run.entries.slice().reverse().slice(0, 4).map(i => {
    const e = a.log[i]!;
    const name = shortName(player(data, e.playerId).name);
    return e.kind === 'sold' ? `${name} → ${e.team} ${money(e.priceLakh)}` : `${name} unsold`;
  });
  return `${prefix}${head}: ${items.join(', ')}${run.entries.length > 4 ? ', …' : ''}`;
}

/** The surname, as a broadcast ticker says it. */
const shortName = (name: string) => name.split(' ').slice(-1)[0] ?? name;
