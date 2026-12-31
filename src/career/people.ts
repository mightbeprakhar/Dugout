// Players over a career: age, form, growth, retirement, and the youngsters we make up when the real ones run out.
// Every draw comes from the career's seed, and nothing here knows how a real player's later years went.

import { CURVE, OLD, layersOf, valueFromRating, type RatingInput } from '../engine/rating';
import { gauss, next, seedFrom } from '../engine/rng';
import type { Role } from '../engine/types';
import type { Career, CareerPlayer, Figures } from './types';

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const round1 = (x: number) => Math.round(x * 10) / 10;

/** The day of a year's auction: the real one, or mid-December before the season. */
export const auctionDay = (year: number, real?: string): string => real ?? `${year - 1}-12-16`;

/** Completed years on a date. */
export function ageOn(p: Pick<CareerPlayer, 'born' | 'guess'>, date: string): number {
  if (!p.born) return Number(date.slice(0, 4)) - (p.guess ?? Number(date.slice(0, 4)) - 26);
  return Number(date.slice(0, 4)) - Number(p.born.slice(0, 4)) - (date.slice(5) < p.born.slice(5) ? 1 : 0);
}

// ---------- age ----------

/**
 * Decline, fitted on how players' T20 value changed from one year to the next (scripts/fit-career.ts): level with
 * the under-32s until DECLINE.from, then `more` lost a year for every year past it, so it steepens all the way. The
 * best fit is 0.008 ± 0.003; a bend at 30 or 34 fits as well, and a second one at 35 isn't there. This is a little
 * over the best fit by choice: with 0.008 the 36-and-overs left in squads, the good ones, rate level with the 26–31s,
 * and they should rate below. The rating curve turns it into more points in the middle of the scale than at the top.
 */
export const DECLINE = { from: 32, more: 0.0095 };
/** Value lost between 32 and this age. */
const lost = (age: number) => (DECLINE.more * Math.max(0, age - DECLINE.from) ** 2) / 2;
/** A rating's record is about this many years behind the season it's for: the last year counts most, five count. */
const RECORD_LAG = 2.5;
/** How a young player's growth is spread over the years, by age: most of it from 21 to 26, as real players', and none after. */
const GROWTH: Record<number, number> = { 16: 0.8, 17: 0.8, 18: 1, 19: 1, 20: 1.4, 21: 1.8, 22: 2.4, 23: 3, 24: 3.2, 25: 3, 26: 2.4 };
const G19 = Object.entries(GROWTH).reduce((a, [k, g]) => a + (Number(k) >= 19 ? g : 0), 0);
/** Growth still to come at an age, as a share of what a 19-year-old has ahead of him. */
const toCome = (age: number) => Object.entries(GROWTH).reduce((a, [k, g]) => a + (Number(k) >= age ? g : 0), 0) / G19;

/** Value to rating along the engine's curve, without its rounding. */
function ratingOfValue(v: number): number {
  let i = 1;
  while (i < CURVE.length - 1 && v > CURVE[i]![0]) i++;
  const [x0, y0] = CURVE[i - 1]!, [x1, y1] = CURVE[i]!;
  return y0 + ((v - x0) * (y1 - y0)) / (x1 - x0);
}

/**
 * What a youngster has in him, in points over an average newcomer's 55 at 19: drawn once per player and career.
 * Most gain little, about one in seven 10 or more, and two or three a year 30 or more, enough for the high 80s. The long
 * tail is real uncapped newcomers' (scripts/fit-career.ts); its size is set by how many good players the league
 * gains a year, since far more youngsters are made up than really come in.
 */
const GAIN = { middle: 3.5, spread: 1, most: 38 };
export function talent(seed: string, id: string): number {
  return Math.min(GAIN.most, GAIN.middle * Math.exp(GAIN.spread * gauss({ rngState: seedFrom(`${seed}:talent:${id}`) })));
}
/** The higher he is already, the less is left: real youngsters under 60 gain about 10 by 25–28, those in the 60s 4, those over 76 nothing. */
const room = (rating: number) => clamp((92 - rating) / 37, 0, 1.2);
/** The level a player of this age and rating can grow to by 27, if he plays. */
export const ceilingOf = (seed: string, id: string, rating: number, age: number): number => Math.min(RATING_MAX, rating + talent(seed, id) * room(rating) * toCome(age));
/** The share of a year's growth a season brings: matches make players. Real ones under 24 gained 1 point in a year with fewer than five T20s, 6 to 9 with 16 or more. */
export const playShare = (matches: number): number => 0.15 + 0.85 * Math.min(1, matches / 14);

/** Points a player's rating moves in a year for his age alone. `ceiling` and `matches` count for those still growing. */
export function ageMove(rating: number, age: number, ceiling = rating, matches = 0): number {
  if (age > DECLINE.from) return ratingOfValue(valueFromRating(rating) - (lost(age) - lost(age - 1))) - rating;
  const g = GROWTH[age];
  return g ? Math.max(0, ceiling - rating) * (g / (toCome(age) * G19)) * playShare(matches) : 0;
}

/**
 * A real record's rating as his age has it. Records look back, so an older player's is from better years; the rating
 * model only takes that out of its last layer (rating.ts OLD), which hardly counts for a man with a long record.
 * This takes the rest: what players lose in the years his record lags behind, less what the model already took.
 */
export function agedRating(rating: number, age: number, line?: RatingInput): number {
  if (age <= DECLINE.from) return rating;
  const l = line && layersOf(line), took = l && age >= OLD.age ? OLD.drop * (1 - l.wr) * (1 - l.wl) : 0;
  return line ? round1(ratingOfValue(valueFromRating(rating) - Math.max(0, lost(age) - lost(age - RECORD_LAG) - took))) : rating;
}

// ---------- form ----------

/** Most a season's form can move a rating, up or down: one season doesn't make or wreck anyone. */
export const FORM_CAP = 5;
/** Most a rating can move in a year, growth or decline included. */
export const YEAR_CAP = 9;
export const yearMove = (d: number): number => clamp(d, -YEAR_CAP, YEAR_CAP);
/** The share of the gap between his season and his rating that a full season closes: set so ratings swing from year to year as real ones do (`elsewhere`). */
const FORM_PULL = 0.22;
/** How far from his rating a season can read: one hot or cold year isn't his level. */
const FORM_REACH = 14;
/** A very high rating holds a little luck: each year it drifts this share of the way back to the middle of the league, as real 80s do at any age. */
const SETTLE = 0.09, MIDDLE = 72;
const KIND: Record<Role, 'bat' | 'ar' | 'bowl'> = { BAT: 'bat', WK: 'bat', AR: 'ar', PACE: 'bowl', SPIN: 'bowl' };

/** Runs a match he was worth above what a replacement would have made of the same balls. */
function impact(f: Figures, lg: { rpb: number; opb: number }): number {
  const [m, runs, balls, outs, wkts, conceded, bowled] = f;
  const bat = runs - (lg.rpb - 0.2) * balls + 6 * (lg.opb * balls - outs);
  const bowl = (lg.rpb + 0.1) * bowled - conceded + 6 * (wkts - lg.opb * bowled);
  return (bat + bowl) / m;
}

/** How much of a side's shared over- or under-performance is taken out of its players' form. */
const SIDE_SHARE = 0.75;

/**
 * The rating each player's simulated season was worth: his impact per match against what players of his kind and
 * rating gave that season (a straight line through them), less most of what his whole side has in common, so the
 * bottom team's players aren't all marked down for its season. Only for those who played at least four matches.
 */
export function performances(players: { id: string; role: Role; rating: number; club: string | null }[], figures: Record<string, Figures>): Map<string, number> {
  let runs = 0, balls = 0, outs = 0;
  for (const f of Object.values(figures)) { runs += f[1]; balls += f[2]; outs += f[3]; }
  const lg = { rpb: runs / Math.max(1, balls), opb: outs / Math.max(1, balls) };
  const gap = new Map<string, number>(), side = new Map<string, number[]>();
  for (const kind of ['bat', 'ar', 'bowl'] as const) {
    const xs = players.filter(p => KIND[p.role] === kind && (figures[p.id]?.[0] ?? 0) >= 4).map(p => ({ p, y: impact(figures[p.id]!, lg) }));
    if (xs.length < 8) continue;
    const mx = xs.reduce((a, x) => a + x.p.rating, 0) / xs.length, my = xs.reduce((a, x) => a + x.y, 0) / xs.length;
    const cov = xs.reduce((a, x) => a + (x.p.rating - mx) * (x.y - my), 0), sq = xs.reduce((a, x) => a + (x.p.rating - mx) ** 2, 0);
    const slope = Math.max(0.15, sq ? cov / sq : 0.3);
    for (const { p, y } of xs) {
      const d = clamp((y - my - slope * (p.rating - mx)) / slope, -2 * FORM_REACH, 2 * FORM_REACH);
      gap.set(p.id, d);
      side.set(p.club ?? '', [...(side.get(p.club ?? '') ?? []), d]);
    }
  }
  const shared = new Map([...side].map(([t, ds]) => [t, (SIDE_SHARE * ds.reduce((a, b) => a + b, 0)) / ds.length]));
  return new Map(players.filter(p => gap.has(p.id)).map(p => [p.id, clamp(p.rating + clamp(gap.get(p.id)! - shared.get(p.club ?? '')!, -FORM_REACH, FORM_REACH), 40, 99)]));
}

/** Points a season moves a rating towards what it was worth; fewer matches count for less. */
export function formMove(rating: number, season: number | undefined, matches: number): number {
  const settle = rating > MIDDLE ? SETTLE * (MIDDLE - rating) : 0;
  if (season === undefined) return settle;
  return clamp(FORM_PULL * (matches / (matches + 4)) * 1.3 * (season - rating) + settle, -FORM_CAP, FORM_CAP);
}

/**
 * What the rest of his year did to a rating: the IPL is about a third of a player's T20s. An even swing in value,
 * which the rating curve turns into big moves in the middle of the scale and small ones at the top. With form, ratings
 * swing as much from year to year as real ones: 4 to 5 points from 72 to 86, 3 above.
 */
const ELSEWHERE = 0.085;
export function elsewhere(rating: number, rng: { rngState: number }): number {
  return ratingOfValue(valueFromRating(rating) + ELSEWHERE * clamp(gauss(rng), -2.5, 2.5)) - rating;
}

// ---------- skills ----------

/** The best rating a career can reach by itself (real records reach 96), and the best skills the simulator has seen. */
const RATING_MAX = 96, BAT_MAX = 0.95, BOWL_MAX = 0.92;

/** Sim skill per rating point, as in the players' real records (stats.json, 2014 on): batters, bowlers, and each side of an all-rounder. */
const STEP = { bat: 0.0095, bowl: 0.0085, arBat: 0.0085, arBowl: 0.01 };

/** Moves a player's rating, and the skills the simulator plays him at with it. */
export function moveRating(p: CareerPlayer, to: number): void {
  const d = round1(clamp(to, 40, RATING_MAX)) - p.rating;
  if (!d) return;
  p.rating = round1(p.rating + d);
  // never past the best on record, unless he was already there
  const r3 = (x: number, was: number, max: number) => Math.round(clamp(x, 0.02, Math.max(max, was)) * 1000) / 1000;
  const bat = (step: number) => { p.bat = r3(p.bat + step * d, p.bat, BAT_MAX); }, bowl = (step: number) => { p.bowl = r3(p.bowl + step * d, p.bowl, BOWL_MAX); };
  if (p.role === 'BAT' || p.role === 'WK') bat(STEP.bat);
  else if (p.role === 'AR') { bat(STEP.arBat); bowl(STEP.arBowl); }
  else bowl(STEP.bowl);
}

// ---------- retirement ----------

/**
 * The chance a player retires after a season, by his age at the next auction: 1 in 10 at 34, 1 in 4 at 36, over half
 * at 38, 4 in 5 at 40, however good he is. Real players' last IPL seasons (scripts/fit-career.ts) match it up to 36
 * or so; after that it is steeper than theirs on purpose, so a 40-year-old star is a rarity. Weaker ones really
 * leave sooner, but mostly because nobody signs them, and that the auction does here (`unsold`). Nobody under 34.
 */
export function retireChance(age: number, unsold: boolean): number {
  if (age < 34) return 0;
  if (age >= 45) return 1;
  return Math.min(1, 1 / (1 + Math.exp(1 - 0.6 * (age - 36))) + (unsold ? 0.25 : 0));
}

// ---------- the league's level ----------

/** Squad places a team fills, and how many of them from abroad: whose ratings make up the league's level. */
const PLACES = { india: 15, away: 8 };
/** How good the league is: the average of the players who'd fill its squads if the best were picked, and of its 30 best. */
export function strength(players: Pick<CareerPlayer, 'rating' | 'overseas'>[], teams: number): { all: number; top: number } {
  const best = (xs: typeof players, n: number) => xs.map(p => p.rating).sort((a, b) => b - a).slice(0, n);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  return { all: avg([...best(players.filter(p => !p.overseas), PLACES.india * teams), ...best(players.filter(p => p.overseas), PLACES.away * teams)]), top: avg(best(players, 3 * teams)) };
}

// ---------- generated players ----------

// Ordinary names, made up: no surname here belongs to any player in our data, so nobody generated can be taken for a real
// one (tests/career.test.ts checks every surname against every season). The screens tag them "Generated player" as well.
interface Names { weight: number; first: string[]; last: string[] }
const HOME_NAMES: Names = {
  weight: 1,
  first: ['Aditya', 'Akash', 'Aniket', 'Arnav', 'Arvind', 'Chirag', 'Darshan', 'Faizan', 'Gaurav', 'Gurpreet', 'Imran', 'Ishaan', 'Jatin', 'Joel', 'Kartik', 'Kunal', 'Lokesh', 'Manish', 'Nakul', 'Naveen', 'Neeraj', 'Nikhil', 'Omkar', 'Pranav', 'Raghav', 'Rohan', 'Sagar', 'Samarth', 'Sanket', 'Siddharth', 'Sohail', 'Suraj', 'Tanmay', 'Tushar', 'Varun', 'Vikas', 'Vinay', 'Vivek', 'Yash', 'Zubin'],
  last: ['Ahluwalia', 'Apte', 'Bakshi', 'Barua', 'Bhowmick', 'Bhuyan', 'Chhabra', 'Dasgupta', 'Dholakia', 'Duggal', 'Gokhale', 'Joglekar', 'Kaimal', 'Kapadia', 'Kidwai', 'Krishnamurthy', 'Kulshreshtha', 'Kurian', 'Limaye', 'Mathai', 'Mohapatra', 'Mudaliar', 'Natesan', 'Phadke', 'Raghavan', 'Sachdeva', 'Shanbhag', 'Shenoy', 'Talwar', 'Varadarajan', 'Venkatesan', 'Wadhwa', 'Wagle'],
};
const ANGLO = ['Adam', 'Ben', 'Callum', 'Charlie', 'Connor', 'Daniel', 'Dylan', 'Ethan', 'Finley', 'George', 'Harry', 'Isaac', 'Jake', 'Joel', 'Lewis', 'Luke', 'Nathan', 'Oliver', 'Ryan', 'Toby'];
const AWAY_NAMES: Record<string, Names> = {
  Australia: { weight: 5, first: ANGLO, last: ['Ashdown', 'Carmody', 'Delaney', 'Dunstan', 'Farrant', 'Halloran', 'Kirkwood', 'Lockhart', 'Merrick', 'Prescott', 'Selwood', 'Whitcombe'] },
  England: { weight: 5, first: ANGLO, last: ['Ashworth', 'Bramwell', 'Ellwood', 'Farrow', 'Hargrave', 'Haywood', 'Hollis', 'Loxley', 'Mayfield', 'Pemberton', 'Thornbury', 'Whitlock'] },
  'South Africa': { weight: 4, first: ['Andile', 'Christiaan', 'Dewan', 'Hendrik', 'Johan', 'Lwazi', 'Neil', 'Pieter', 'Ruan', 'Sipho', 'Themba', 'Vusi'], last: ['Bezuidenhout', 'Buthelezi', 'Fourie', 'Govender', 'Jacobsz', 'Lombard', 'Mabaso', 'Mthembu', 'Oosthuizen', 'Rademeyer', 'Sithole', 'Visagie', 'Vorster', 'Zwane'] },
  'West Indies': { weight: 4, first: ['Akeem', 'Darnell', 'Dwight', 'Jamal', 'Jermaine', 'Kevon', 'Leon', 'Marlon', 'Nigel', 'Rondell', 'Shawn', 'Tyrell'], last: ['Applewhaite', 'Baptiste', 'Beckles', 'Callender', 'Charlery', 'Clairmonte', 'Gittens', 'Hinkson', 'Lashley', 'Marchand', 'Prescod', 'Skeete', 'Trotman', 'Yearwood'] },
  'New Zealand': { weight: 3, first: ANGLO, last: ['Cavanagh', 'Fairbairn', 'Garrick', 'Kingsley', 'Penrose', 'Rutledge', 'Tilbury', 'Winslow'] },
  Afghanistan: { weight: 2, first: ['Abdullah', 'Bilal', 'Farid', 'Haroon', 'Idris', 'Jawad', 'Nasir', 'Omid', 'Samim', 'Tariq', 'Waheed', 'Yama'], last: ['Achakzai', 'Alokozay', 'Amarkhel', 'Barakzai', 'Hakimi', 'Hotak', 'Kakar', 'Noorzai', 'Popalzai', 'Sharifi', 'Tokhi', 'Wahidi'] },
  'Sri Lanka': { weight: 2, first: ['Amila', 'Buddhika', 'Chamara', 'Dilshan', 'Gayan', 'Hasitha', 'Isuru', 'Janith', 'Lahiru', 'Nuwan', 'Ruwan', 'Tharindu'], last: ['Abeysekera', 'Abeywardena', 'Gamage', 'Gunasekara', 'Jayakody', 'Jayatilaka', 'Karunanayake', 'Kumarasinghe', 'Pathmanathan', 'Seneviratne', 'Weerakoon', 'Wijetunga'] },
};
/** Every surname a made-up player can have. */
export const MADE_UP_SURNAMES = [HOME_NAMES, ...Object.values(AWAY_NAMES)].flatMap(n => n.last);
const AWAY = Object.entries(AWAY_NAMES).map(([c, n]): [string, number] => [c, n.weight]);
/** Roles of real uncapped players in recent auctions, roughly. */
const ROLES: [Role, number][] = [['BAT', 22], ['WK', 12], ['AR', 30], ['PACE', 24], ['SPIN', 12]];
/** The share from abroad: more than in a real uncapped pool, because every overseas star has to come through here. */
const AWAY_SHARE = 0.22;

const pick = <T>(rng: { rngState: number }, list: [T, number][]): T => {
  let r = next(rng) * list.reduce((a, x) => a + x[1], 0);
  for (const [v, w] of list) if ((r -= w) <= 0) return v;
  return list[0]![0];
};

/** Generated youngsters for a year's auction: 18 to 21, uncapped, rated like real uncapped newcomers. `late`: local ones, signed after it. */
export function youngsters(c: Career, n: number, day: string, late = false): CareerPlayer[] {
  const rng = { rngState: seedFrom(`${c.seed}:${c.year}:${late ? 'late' : 'youth'}`) };
  const used = new Set(Object.values(c.players).map(p => p.name));
  const out: CareerPlayer[] = [];
  const one = <T,>(xs: T[]) => xs[Math.floor(next(rng) * xs.length)]!;
  for (let i = 0; i < n; i++) {
    const overseas = next(rng) < AWAY_SHARE && !late;
    const country = overseas ? pick(rng, AWAY) : 'India', names = overseas ? AWAY_NAMES[country]! : HOME_NAMES;
    let name = '';
    for (let t = 0; t < 60; t++) {
      name = `${one(names.first)} ${one(names.last)}`;
      if (t > 30) name = name.replace(' ', ` ${'ABDGHKMNPRSTV'[Math.floor(next(rng) * 13)]}. `);
      if (!used.has(name)) break;
    }
    used.add(name);
    const age = 18 + Math.floor(next(rng) * 4), role = pick(rng, ROLES);
    const birthday = `${String(1 + Math.floor(next(rng) * 12)).padStart(2, '0')}-${String(1 + Math.floor(next(rng) * 28)).padStart(2, '0')}`;
    const y = Number(day.slice(0, 4)) - age - (day.slice(5) < birthday ? 1 : 0);
    const rating = round1(clamp((overseas ? 59 : 55) + 4 * gauss(rng), 45, 69));
    const q = (rating - 70), jit = () => 0.03 * gauss(rng), r3 = (x: number) => Math.round(clamp(x, 0.02, 1) * 1000) / 1000;
    // the sim skills players of this role and rating have on their real records
    const [bat, bowl] = role === 'BAT' || role === 'WK' ? [0.595 + STEP.bat * q + jit(), role === 'WK' ? 0 : 0.08]
      : role === 'AR' ? [0.475 + STEP.arBat * q + jit(), 0.578 + STEP.arBowl * q + jit()]
        : [0.12 + jit(), 0.666 + STEP.bowl * q + jit()];
    out.push({
      id: `gen-${c.year}-${late ? 'l' : ''}${i + 1}`, name, country, overseas, role, status: 'uncapped', born: `${y}-${birthday}`, gen: true,
      rating, bat: r3(bat), bowl: role === 'WK' ? 0 : r3(bowl), bt: role === 'SPIN' || (role === 'AR' && next(rng) < 0.4) ? 'spin' : 'pace', ...(role === 'WK' ? { kp: true as const } : {}),
      rec: [0, 0, 0, 0, 0, 0, 0], club: null, pay: 0, idle: 0, since: c.year, ex: [], seasons: [],
    });
  }
  return out;
}
