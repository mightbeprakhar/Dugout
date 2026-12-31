// Career mode's state: plain JSON, so a save is JSON.stringify(career) and nothing else.
// Money is integer lakh, as everywhere.

import type { PlayerId, Retentions, Role, SquadEntry, Status, TeamId } from '../engine/types';
import type { TableRow } from '../sim/season';
import type { CareerLine, Venue } from '../sim/model';

/** Where each year's ratings come from: the real record up to that year's auction, or only what happens in our seasons. */
export type FormMode = 'real' | 'own';
export type Cycle = 'real' | 'mini' | 'mega';

/** A franchise through its renames and takeovers: DD and DC are one club, so are KXIP and PBKS, and DCH and SRH. */
export type Club = string;

/** What the career's next step is. 'reveal' and 'done' are the stops after the retentions and after the auction. */
export type CareerStage = 'retention' | 'reveal' | 'auction' | 'done' | 'season' | 'review';

export interface CareerPlayer {
  id: PlayerId;
  name: string;
  country: string;
  overseas: boolean;
  role: Role;
  status: Status;
  /** Date of birth (data/players/born.json), or for a generated player the one he was given. */
  born?: string;
  /** No date of birth in our data: the year we take him to be born in, for ageing only (never shown). */
  guess?: number;
  /** One of ours, not a real cricketer. */
  gen?: true;
  /** To one decimal; everything outside src/career sees it rounded. */
  rating: number;
  /** Sim skills behind the rating: batting and bowling (0–1), bowling type, phase adjustments, keeper. */
  bat: number;
  bowl: number;
  bt: 'pace' | 'spin';
  ph?: number[];
  kp?: true;
  /** IPL record: matches, runs, balls faced, outs, wickets, balls bowled, runs conceded. Real until he joined the career, simulated since. */
  rec: [number, number, number, number, number, number, number];
  /** Still growing: the level he can reach by 27 if he plays. Never shown. */
  ceiling?: number;
  club: Club | null;
  /** What he's paid this season. */
  pay: number;
  /** Auctions in a row he has gone unsold in. */
  idle: number;
  /** The year he came into the career. */
  since: number;
  /** Clubs he has played for, most recent last. */
  ex: Club[];
  seasons: CareerLine[];
}

export interface CareerTeam {
  /** The club, and the id it plays under this year. */
  club: Club;
  id: TeamId;
  name: string;
  colors: { primary: string; onPrimary: string };
  /** Its home ground, kept so a franchise that has really folded still has one. */
  ground?: Omit<Venue, 'home' | 'shift'>;
}

export interface MatchLine { home: TeamId; away: TeamId; winner: TeamId | null; line: string; stage?: string }

/** A player's figures in one simulated season: [matches, runs, balls, outs, wickets, conceded, bowled]. */
export type Figures = [number, number, number, number, number, number, number];

export interface CareerSeason {
  table: TableRow[];
  matches: MatchLine[];
  playoffs: MatchLine[];
  champion: TeamId;
  runnerUp: TeamId;
  orange: PlayerId;
  purple: PlayerId;
  figures: Record<PlayerId, Figures>;
  /** Where each franchise was expected to finish on squad strength (many simulated seasons), best first. */
  expected: TeamId[];
}

export interface Signing { id: PlayerId; name: string; priceLakh: number; worthLakh: number }
export interface Departure { id: PlayerId; name: string; age: number | null; rating: number; team: TeamId | null; gen?: true }
export interface Leader { id: PlayerId; name: string; team: TeamId; value: number }

/** One finished season, for the review and the Career page. */
export interface YearRecord {
  year: number;
  type: 'mini' | 'mega';
  team: TeamId;
  champion: TeamId;
  runnerUp: TeamId;
  /** The user's league position, how far they went, and where the squad was expected to finish. */
  pos: number;
  of: number;
  points: number;
  finish: 'Champions' | 'Runners-up' | 'Playoffs' | 'League stage';
  expected: number;
  verdict: string;
  orange: Leader;
  purple: Leader;
  trophies: string[];
  best: Signing[];
  worst: Signing[];
  /** The user's top performers. */
  top: { id: PlayerId; name: string; line: string }[];
  retired: Departure[];
  /** Rating moves of a point or more in the user's squad (own form only). */
  moves: { id: PlayerId; name: string; from: number; to: number }[];
}

export interface Career {
  v: 1;
  /** Unique per career, for exports. */
  id: string;
  seed: string;
  /** The name the user plays under in the auction. */
  owner: string;
  start: number;
  club: Club;
  form: FormMode;
  cycle: Cycle;
  /** The realism slider: first season only. */
  realism: number;
  year: number;
  stage: CareerStage;
  type: 'mini' | 'mega';
  teams: CareerTeam[];
  players: Record<PlayerId, CareerPlayer>;
  /** Real players who retired or dropped out: they don't come back from later years' data. */
  gone: PlayerId[];
  /** Era scoring for this year's sim: the last real season before it (never its own). */
  shift: number;
  /** Which ball model `shift` was fitted for. Missing in careers saved before the second one: save.ts converts them. */
  scale?: 2;
  /** What the league is held to: the average rating in its squads, and of its 30 best, when ratings were last real; and how far squads fell short of the best it could field, by kind of auction. */
  level?: { mean: number; top: number; short?: { mega?: number; first?: number; later?: number } };
  /** Everyone's retentions this year, once the user has locked in. */
  keep?: Retentions;
  /** Signed at base price after the auction to reach the squad minimum. */
  late?: { club: Club; id: PlayerId; priceLakh: number }[];
  /** What the user paid at this year's auction. */
  bought?: { id: PlayerId; priceLakh: number }[];
  season?: CareerSeason;
  history: YearRecord[];
  /** The best season-by-season version of every player who has played for the user. */
  heroes: Record<PlayerId, { name: string; role: Role; overseas: boolean; rating: number; year: number }>;
  buys: { year: number; id: PlayerId; name: string; priceLakh: number }[];
}

export type Squads = { team: CareerTeam; squad: SquadEntry[] }[];
