// When a date of birth may be used (born.ts applies these; tests/born.test.ts checks the file against them).
//
//   1. accept(): the Wikidata item is a cricketer's and carries our ESPNcricinfo id. No name is matched.
//   2. The item's English Wikipedia article, if it has one with a date of birth, agrees. The right item often has a
//      wrong date (Deepak Chahar was born in 1972 there), and most of those still give a believable age.
//   3. implausible(): he was 14 to 40 at his first T20 and under 46 in the last season we list him in.
//   4. data/players/born-overrides.json wins over them all: dates checked by hand, each with its source.
//
// A date that fails is never guessed at: the player has no age rather than a wrong one.

import { ageOn } from './ages';

export interface Claim { rank: string; mainsnak: { datavalue?: { value: unknown } } }
export interface Entity { id: string; labels?: Record<string, { value: string }>; aliases?: Record<string, { value: string }[]>; claims?: Record<string, Claim[]>; sitelinks?: Record<string, { title: string }> }

/** The values of a property that count: the preferred ones, or else all that aren't deprecated. */
export const best = (cs: Claim[] | undefined): unknown[] => { const xs = (cs ?? []).filter(c => c.rank !== 'deprecated' && c.mainsnak.datavalue), p = xs.filter(c => c.rank === 'preferred'); return (p.length ? p : xs).map(c => c.mainsnak.datavalue!.value); };

const CRICKETER = 'Q12299841';
/** ESPNcricinfo player id, CricketArchive player id. */
const CRICKET_IDS = ['P2697', 'P2698'];

export const isCricketer = (e: Entity): boolean => best(e.claims?.P106).some(v => (v as { id?: string }).id === CRICKETER) || CRICKET_IDS.some(p => best(e.claims?.[p]).length > 0);
/** Is this item the player with these ESPNcricinfo ids: a cricketer's, with one of them on it? */
export const accept = (e: Entity, cricinfo: Iterable<string>): boolean => { const ids = new Set(cricinfo); return isCricketer(e) && best(e.claims?.P2697).some(v => ids.has(String(v))); };

/** The item's date of birth to the day, if it has just one. */
export function bornOf(e: Entity): string | null {
  const days = new Set((best(e.claims?.P569) as { time: string; precision: number }[]).filter(v => v.precision >= 11).map(v => v.time.slice(1, 11)));
  return days.size === 1 ? [...days][0]! : null;
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const iso = (y: string | number, m: string | number, d: string | number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** The date of birth in the lead of a Wikipedia article's source: the infobox's template, or "birth_date = 7 August 1992". */
export function articleDate(source: string): string | null {
  const start = /\|\s*birth[_ ]?date\s*=/i.exec(source), at = start ? start.index + start[0].length : -1;
  const field = /\|\s*birth[_ ]?date\s*=([^\n]*(?:\n(?!\s*\|)[^\n]*)*)/i.exec(source)?.[1] ?? /\{\{\s*(?:birth|bda|dob)[^}]*\}\}/i.exec(source)?.[0];
  if (!field) return null;
  const template = /^\s*\{\{\s*(?:birth[ _-]?date[^|}]*|bda|dob|b-da)\s*\|([^}]*)\}\}/i.exec(at < 0 ? field : source.slice(at)); // it may run over several lines
  if (template) {
    const args = template[1]!.split('|').map(x => x.trim()).filter(x => x && !x.includes('='));
    if (args.length >= 3 && args.slice(0, 3).every(x => /^\d+$/.test(x))) return iso(args[0]!, Number(args[1]), Number(args[2]));
  }
  const text = template ? template[1]! : field, month = (m: string) => MONTHS.findIndex(x => x.startsWith(m.toLowerCase().slice(0, 3))) + 1;
  const dmy = /(\d{1,2})\s+([A-Z][a-z]{2,8})\.?,?\s+(\d{4})/.exec(text), mdy = /([A-Z][a-z]{2,8})\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(text);
  if (dmy && month(dmy[2]!)) return iso(dmy[3]!, month(dmy[2]!), Number(dmy[1]));
  if (mdy && month(mdy[1]!)) return iso(mdy[3]!, month(mdy[1]!), Number(mdy[2]));
  return null;
}

export const FIRST_T20 = [14, 40] as const, LAST_SEASON_UNDER = 46;
/** What's wrong with a date of birth, or null. `last`: the auction date of the last season he's listed in, if any. */
export function implausible(born: string, firstT20: string, last?: string): string | null {
  const first = ageOn(born, firstT20);
  if (first < FIRST_T20[0] || first > FIRST_T20[1]) return `${first} at his first T20 (${firstT20})`;
  if (last && ageOn(born, last) >= LAST_SEASON_UNDER) return `${ageOn(born, last)} at his last auction (${last})`;
  return null;
}

/** A date checked by hand. `source`: the page it was checked on. */
export interface Override { name: string; born: string; source: string; why: string }
export interface OverridesFile { about: string; players: Record<string, Override> }
/** A date in born.json: from a Wikidata item, or from an override's source. `t20`: his first T20 in Cricsheet's files. */
export interface BornEntry { born: string; t20: string; qid?: string; source?: string }
