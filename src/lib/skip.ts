// What skipping ahead does to the humans in the room, in words, for the confirm dialog.
//
// Skipping resolves lots with AI bids only, so every human franchise passes on them.

import { player } from '../engine/auction';
import type { SeasonData, TeamId } from '../engine/types';
import type { PublicAuction } from '../room/protocol';
import { squadOf } from './squads';

export interface SkipWarning {
  /** Whether to ask at all. Skipping to the results always asks; skipping a set only when it can hurt. */
  ask: boolean;
  title: string;
  lines: string[];
  confirm: string;
}

/** Lots a skip would resolve: the current one plus those after it (in this set and round, for 'set'). */
export function lotsToSkip(data: SeasonData, a: PublicAuction, until: 'set' | 'end'): number {
  const rest = a.order.slice(a.cursor);
  if (until === 'end') return rest.length;
  const set = rest[0] ? player(data, rest[0]).set : '';
  let n = 0;
  for (const id of rest) {
    if (player(data, id).set !== set) break;
    n++;
  }
  return n;
}

/** The squad-minimum shortfall of each human franchise, e.g. "MI has 16 players, 2 below the minimum." */
export function shortfalls(data: SeasonData, a: PublicAuction): string[] {
  const min = data.rules.squadMin;
  return Object.values(a.teams)
    .filter(t => t.human)
    .map(t => ({ id: t.id, n: squadOf(data, a, t.id).length }))
    .filter(t => t.n < min)
    .map(t => `${t.id} has ${t.n} player${t.n === 1 ? '' : 's'}, ${min - t.n} below the minimum.`);
}

/** mine: the franchises this device controls. */
export function skipWarning(data: SeasonData, a: PublicAuction, mine: TeamId[], until: 'set' | 'end'): SkipWarning {
  const humans = Object.values(a.teams).filter(t => t.human).map(t => t.id);
  const others = humans.filter(id => !mine.includes(id));
  const who = !humans.length ? 'Nobody bids for a human franchise; AI teams'
    : !others.length ? (mine.length === 1 ? 'Your franchise passes' : 'Your franchises pass')
    : !mine.length ? `${others.join(', ')} pass`
    : `Your franchise${mine.length === 1 ? '' : 's'} and ${others.join(', ')} pass`;
  const short = shortfalls(data, a);
  const n = lotsToSkip(data, a, until);
  const lots = `${n} lot${n === 1 ? '' : 's'}`;
  if (until === 'end') {
    return {
      ask: true,
      title: 'Skip to the results?',
      lines: [humans.length ? `${who} on every remaining lot (${lots}), and the auction ends.` : `AI teams play the remaining ${lots}, and the auction ends.`, ...short],
      confirm: 'Skip to the results',
    };
  }
  return {
    ask: short.length > 0,
    title: 'Skip the rest of this set?',
    lines: [`${who} on the rest of this set (${lots}).`, ...short],
    confirm: 'Skip the set',
  };
}
