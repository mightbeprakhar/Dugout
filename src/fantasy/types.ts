// Dugout Fantasy's shared types. A Card is one match as a scorecard shows it, whoever it came from: the live
// API, Cricsheet's ball-by-ball, or an admin typing it in. Scoring (points.ts) reads nothing else.

import type { Role } from '../engine/types';

export type Mode = 'live' | 'practice';

export interface FantasyPlayer {
  id: string;
  name: string;
  team: string;
  role: Role;
  /** Overseas. */
  os: boolean;
  rating: number;
  /** Cricsheet's id for him; missing when he has never been in one of its scorecards. */
  cs?: string;
  /** CricketData's id, once an admin or the feed has matched it. */
  cd?: string;
  /** Signed during the season: the date he can first be picked. */
  joined?: string;
}

export interface Fixture {
  id: string;
  /** Its number in the season, 1 to 74. */
  no: number;
  /** "Match 12", "Qualifier 1", "Final". */
  label: string;
  /** Scheduled start, epoch ms. Teams lock here. */
  start: number;
  /** Null while a playoff side isn't known. */
  home: string | null;
  away: string | null;
  venue: string;
  /** The sources' own ids for it. */
  cd?: string;
  cs?: string;
}

/** upcoming → toss (XIs out) → live → done (result in, live points) → final (Cricsheet checked). Void: no ball bowled. */
export type CardStatus = 'upcoming' | 'toss' | 'live' | 'done' | 'final' | 'void';
export type Source = 'live' | 'cricsheet' | 'manual';

export interface Batting { runs: number; balls: number; fours: number; sixes: number; out: boolean }
export interface Bowling { balls: number; runs: number; wickets: number; /** Of those, bowled or LBW. */ blbw: number; maidens: number }
export interface Fielding { catches: number; stumpings: number; /** Run-outs he made alone. */ direct: number; /** Run-outs he shared. */ shared: number }

export interface CardPlayer {
  id: string;
  team: string;
  /** Named in the announced XI. */
  xi?: true;
  /** Came in during the match. */
  sub?: 'impact' | 'concussion';
  bat?: Batting;
  bowl?: Bowling;
  field?: Fielding;
}

export interface InningsLine { team: string; runs: number; wickets: number; balls: number }

export interface Card {
  match: string;
  status: CardStatus;
  source: Source;
  /** When this card was read, epoch ms. */
  at: number;
  /** Super overs aren't here: they score no points. */
  innings: InningsLine[];
  players: CardPlayer[];
  /** One line: "KKR won by 5 wickets", "No result". */
  result?: string;
  toss?: string;
  /** Both XIs are known. */
  xi?: true;
}

export interface NameGap { source: 'cricketdata' | 'cricsheet'; id: string; name: string; team: string; match?: string; at: number }
