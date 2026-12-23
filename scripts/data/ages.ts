// Dates of birth by Cricsheet id, for the scripts that put an age on a stat line or measure ageing (born.ts fetches them).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const DATA = join(import.meta.dirname, '../../data/players');
const read = <T,>(f: string): T | null => (existsSync(join(DATA, f)) ? (JSON.parse(readFileSync(join(DATA, f), 'utf8')) as T) : null);

/** Cricsheet id → date of birth. Empty before the first `npm run data:born`. `others`: with the archive's other regulars. */
export function readBorn(others = false): Map<string, string> {
  const born = read<{ players: Record<string, { born: string }>; others: Record<string, string> }>('born.json'), ids = read<Record<string, string>>('cricsheet.json');
  const out = new Map<string, string>(others && born ? Object.entries(born.others) : []);
  for (const [id, cs] of Object.entries(ids ?? {})) if (born?.players[id]) out.set(cs, born.players[id]!.born);
  return out;
}

/** Completed years on a date. */
export const ageOn = (born: string, date: string): number => Number(date.slice(0, 4)) - Number(born.slice(0, 4)) - (date.slice(5) < born.slice(5) ? 1 : 0);
