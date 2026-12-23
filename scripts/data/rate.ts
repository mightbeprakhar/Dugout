// What a player's rating reads from his T20 record as of a date (src/engine/rating.ts layersOf):
//
//   recent    all his T20s before the date, each counting half as much per year it lies back
//   longer    his last five years, every match the same (all he has, if he played none in them)
//   standing  established international, other capped, uncapped with 20+ T20s, or little record (standingAt)
//
// The all-time draft's peaks use a window of three years in place of the recent record and the whole career
// as the longer one. Every record is value per match in ratingImpact's units, the IPL counting double.
//
// Used by build-seasons.ts (a full build) and rate-lines.ts (the rating fields alone, in place).

import { INTL, RATE_BALLS, type IntlRecord } from '../../src/engine/rating';
import type { Status } from '../../src/engine/types';
import { ageOn } from './ages';
import { COMP_INDEX, envAt, FULL_MEMBERS, leagueFactors, RATE_OUTSIDE, rateFactors, ratingImpact, settledAt, type T20 } from './t20';

const DAY = 86_400_000;
/** Half-life of a match in the recent record, in days: about one season. */
export const HALF_LIFE = Number(process.env.HALF_LIFE ?? 365);
/** The longer record reaches this many years back. */
const LONG_YEARS = 5;
/** A peak window must reach one of these samples (effective balls: outside the IPL each counts RATE_OUTSIDE_PEAK). */
export const PEAK_MIN = { bat: 300, bowl: 240 };
const RATE_OUTSIDE_PEAK = 0.8;
/** An established international: this many T20Is, or ESTABLISHED_FEW of them and a third of his country's over three years. */
const ESTABLISHED = 20, ESTABLISHED_FEW = 5, ESTABLISHED_SHARE = 1 / 3;
/** The same for a full member whose T20Is aren't in Cricsheet's download at all: a capped player with this many T20s. */
const ESTABLISHED_UNSEEN = 40;
/** Fewer T20s than this is little or no record. */
const LITTLE = 20;

const sum = (a: number[]) => a[0]! + a[1]! + a[2]!;
const round = (x: number) => Math.round(x * 1000) / 1000;
export const yearsBefore = (date: string, n: number) => `${Number(date.slice(0, 4)) - n}${date.slice(4)}`;

type Gap = { bat: number; bowl: number };
const factorCache = new WeakMap<T20, Map<string, Gap[]>>();
/** League gaps as of a date; OLD_GAPS=1 (tuning only) takes the sim's. */
function factorsAt(t: T20, date: string): Gap[] {
  let m = factorCache.get(t);
  if (!m) factorCache.set(t, (m = new Map()));
  let f = m.get(date);
  if (!f) m.set(date, (f = process.env.OLD_GAPS ? leagueFactors(t, date) : rateFactors(t, date)));
  return f;
}

/**
 * What a ball in a competition says about a player going into an auction, next to 1 in the IPL: less the
 * further below the IPL it is, nothing at LEAGUE_NIL runs' worth a ball (T20Is about 0.85, BBL 0.75, the Blast
 * 0.4, SMAT 0.25). Counting balls this way predicts the next 12 months a little better than half for every
 * league (ARCHITECTURE.md, "Ratings").
 */
const LEAGUE_NIL = 0.2;
export const leagueWeight = (g: Gap): number => Math.min(1, Math.max(0, 1 - (g.bat + g.bowl) / 2 / LEAGUE_NIL));

export interface RateRecord {
  /** Matches, and IPL matches. */
  n: number; ipl: number;
  /** Batting and bowling value per match above average; balls faced and bowled per match. */
  vb: number; vw: number; bpm: number; wpm: number;
  /** Effective balls faced and bowled: outside the IPL each counts RATE_OUTSIDE. What an all-time peak is trusted by. */
  eb: number; ew: number;
  /** League-weighted balls (leagueWeight): what a player going into an auction is trusted by. */
  lb: number; lw: number;
  /** Balls counted for PEAK_MIN. */
  pb: number; pw: number;
}

/** His record from `from` up to (not including) `before`. `halfLife` in days weighs matches by age; without it all count the same. */
export function rateRecord(t: T20, id: string, before: string, opts: { from?: string; halfLife?: number } = {}): RateRecord | null {
  const f = factorsAt(t, before), settled = settledAt(t, before), end = Date.parse(before);
  let b = 0, w = 0, bb = 0, wb = 0, m = 0, n = 0, ipl = 0, pb = 0, pw = 0, lb = 0, lw = 0;
  for (const l of t.people.get(id) ?? []) {
    if (l.date >= before) break;
    if (opts.from && l.date < opts.from) continue;
    n++;
    const home = l.c === COMP_INDEX.IPL;
    if (home) ipl++;
    const age = opts.halfLife ? Math.pow(0.5, (end - Date.parse(l.date)) / DAY / opts.halfLife) : 1;
    const k = age * (home ? 1 : RATE_OUTSIDE);
    const im = ratingImpact(l, envAt(t, l.env, before), settled), B = sum(l.bb), W = sum(l.wb);
    b += k * (im.bat - f[l.c]!.bat * B); w += k * (im.bowl - f[l.c]!.bowl * W);
    bb += k * B; wb += k * W; m += k;
    const lk = age * (home ? 1 : leagueWeight(f[l.c]!));
    lb += lk * B; lw += lk * W;
    pb += (home ? 1 : RATE_OUTSIDE_PEAK) * B; pw += (home ? 1 : RATE_OUTSIDE_PEAK) * W;
  }
  return m > 0 ? { n, ipl, vb: b / m, vw: w / m, bpm: bb / m, wpm: wb / m, eb: bb, ew: wb, lb, lw, pb, pw } : null;
}

const isT20I = (c: number) => c === COMP_INDEX.T20I || c === COMP_INDEX.T20IA;
/** Per full member: the dates of its T20Is in the archive, oldest first. */
const calendars = new WeakMap<T20, Map<string, string[]>>();
function calendar(t: T20): Map<string, string[]> {
  let c = calendars.get(t);
  if (!c) {
    const days = new Map<string, Set<string>>();
    for (const list of t.people.values()) for (const l of list) if (isT20I(l.c) && FULL_MEMBERS.has(l.team)) {
      if (!days.has(l.team)) days.set(l.team, new Set());
      days.get(l.team)!.add(l.date);
    }
    calendars.set(t, (c = new Map([...days].map(([k, v]) => [k, [...v].sort()]))));
  }
  return c;
}

/**
 * His standing before a date, as an index into BASELINE. `status` is the register's (none for players who
 * aren't in one: then a T20I makes him capped). T20Is count for full members only.
 */
export function standingAt(t: T20, id: string, date: string, who: { status?: Status; country?: string }): number {
  const list = (t.people.get(id) ?? []).filter(l => l.date < date);
  const caps = list.filter(l => isT20I(l.c) && FULL_MEMBERS.has(l.team));
  if (caps.length >= ESTABLISHED) return 0;
  if (caps.length >= ESTABLISHED_FEW) {
    const from = yearsBefore(date, 3), team = caps[caps.length - 1]!.team;
    const played = calendar(t).get(team)!.filter(d => d >= from && d < date).length;
    if (played && caps.filter(l => l.date >= from).length / played >= ESTABLISHED_SHARE) return 0;
  }
  const capped = who.status ? who.status === 'capped' : caps.length > 0;
  const unseen = !!who.country && FULL_MEMBERS.has(who.country) && !calendar(t).has(who.country);
  if (unseen && capped && list.length >= ESTABLISHED_UNSEEN) return 0;
  return capped ? 1 : list.length >= LITTLE ? 2 : 3;
}

/**
 * His T20Is for a full member before a date, World Cup matches counting INTL.worldCup times, for the all-time
 * draft's optional international standing (engine/rating.ts internationalLift). Null under INTL.min of them.
 */
export function internationalAt(t: T20, id: string, before: string): IntlRecord | null {
  const f = factorsAt(t, before), settled = settledAt(t, before);
  let n = 0, wc = 0, m = 0, b = 0, w = 0, bb = 0, wb = 0;
  for (const l of t.people.get(id) ?? []) {
    if (l.date >= before) break;
    if (!isT20I(l.c) || !FULL_MEMBERS.has(l.team)) continue;
    const k = l.wc ? INTL.worldCup : 1, im = ratingImpact(l, envAt(t, l.env, before), settled), B = sum(l.bb), W = sum(l.wb);
    n++; if (l.wc) wc++;
    m += k; b += k * (im.bat - f[l.c]!.bat * B); w += k * (im.bowl - f[l.c]!.bowl * W); bb += k * B; wb += k * W;
  }
  return n >= INTL.min ? { n, wc, line: [round(b / m), round(w / m), round(bb / m), round(wb / m), Math.round(bb), Math.round(wb)] } : null;
}

/** The rating fields of a stats line (engine/rating.ts RatingInput). */
export interface RateFields { vb: number; vw: number; bpm: number; wpm: number; sb: number; sw: number; long?: number[]; g: number; pick?: true; age?: number }

function fields(recent: RateRecord, long: RateRecord | null, g: number, pick: boolean, peak = pick): RateFields {
  const eb = (r: RateRecord) => (peak ? r.eb : r.lb), ew = (r: RateRecord) => (peak ? r.ew : r.lw);
  const long6 = (r: RateRecord) => [round(r.vb), round(r.vw), round(r.bpm), round(r.wpm), Math.round(eb(r)), Math.round(ew(r))];
  return {
    vb: round(recent.vb), vw: round(recent.vw), bpm: round(recent.bpm), wpm: round(recent.wpm),
    sb: round(eb(recent) / (eb(recent) + RATE_BALLS.bat)), sw: round(ew(recent) / (ew(recent) + RATE_BALLS.bowl)),
    ...(long ? { long: long6(long) } : {}), g, ...(pick ? { pick: true as const } : {}),
  };
}

/** Going into an auction on `date`. */
export function rateAt(t: T20, id: string, date: string, who: { status?: Status; country?: string; born?: string }): RateFields | null {
  const recent = rateRecord(t, id, date, { halfLife: HALF_LIFE });
  if (!recent) return null;
  const long = rateRecord(t, id, date, { from: yearsBefore(date, LONG_YEARS) }) ?? rateRecord(t, id, date)!;
  return { ...fields(recent, long, standingAt(t, id, date, who), false), ...(who.born ? { age: ageOn(who.born, date) } : {}) };
}

/**
 * All-time peaks: every run of three years (1 March to the end of February) of T20 cricket with PEAK_MIN
 * behind it, each to be rated with his whole career as the longer record. `whole` is that career alone, for
 * players with no such window. Matches up to `end`.
 */
export function peakWindows(t: T20, id: string, end: string, who: { status?: Status; country?: string }): { windows: { from: number; to: number; rec: RateRecord; rate: RateFields }[]; whole: RateFields } | null {
  const career = rateRecord(t, id, end);
  if (!career) return null;
  const list = t.people.get(id)!, last = Number(end.slice(0, 4)) - 1;
  const found: { from: number; to: number; rec: RateRecord }[] = [];
  let g = standingAt(t, id, end, who);
  for (let y = Number(list[0]!.date.slice(0, 4)) - 1; y + 2 <= last; y++) {
    const before = `${y + 3}-03-01`;
    const rec = rateRecord(t, id, before, { from: `${y}-03-01` });
    g = Math.min(g, standingAt(t, id, before, who)); // his best standing: a regular for three years stays one
    if (rec && (rec.pb >= PEAK_MIN.bat || rec.pw >= PEAK_MIN.bowl)) found.push({ from: y, to: y + 2, rec });
  }
  return { windows: found.map(w => ({ ...w, rate: fields(w.rec, career, g, true) })), whole: fields(career, null, g, false, true) };
}
