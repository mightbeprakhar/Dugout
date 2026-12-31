// What the Worker sends to browsers. They never talk to a score API: a socket to the Feed brings every change,
// and the same state is there to fetch, cached, when a socket won't open.

import type { ClockState } from './clock';
import type { Kept, PointsChange } from './feed';
import type { Card, CardStatus, FantasyPlayer, Fixture, InningsLine, Mode, Source } from './types';

/** One match in the list. */
export interface MatchLine {
  status: CardStatus;
  source: Source;
  at: number;
  innings: InningsLine[];
  result?: string;
  xi?: true;
  /** When its points were corrected after the match. */
  fixed?: number;
}

export interface FeedState {
  mode: Mode;
  clock: ClockState;
  /** The server's real time when it sent this: a phone's own clock can be minutes out. */
  sent: number;
  /** False while live scores are off: points arrive once Cricsheet has the match. */
  live: boolean;
  fixtures: Fixture[];
  matches: Record<string, MatchLine>;
  /** Players signed or moved since the season's file was made. */
  players: FantasyPlayer[];
  /** The practice season: which time round this is, and when (by its clock) it starts over. */
  round?: number;
  again?: number;
}

export type FeedMsg =
  | { t: 'state'; state: FeedState; cards: Card[] }
  | { t: 'match'; id: string; line: MatchLine; card: Card; changes?: PointsChange[] }
  | { t: 'clock'; clock: ClockState };

export const lineOf = (k: Kept): MatchLine => ({
  status: k.card.status, source: k.card.source, at: k.card.at, innings: k.card.innings,
  ...(k.card.result ? { result: k.card.result } : {}), ...(k.card.xi ? { xi: true as const } : {}), ...(k.fixed ? { fixed: k.fixed } : {}),
});
