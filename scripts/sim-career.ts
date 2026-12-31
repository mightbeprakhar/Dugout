// Plays whole careers headless, the AI bidding for everyone, and reports how the league holds up over the years:
//   npx tsx scripts/sim-career.ts [seasons] [start] [own|real] [seed,seed,…] [--json]
// Squads are read after each auction, ages on the auction date. Prints, per year: the average squad rating, the
// average by age band, the ten best with their ages, the best generated player and the oldest still playing.

import bornFile from '../data/players/born.json';
import { finishAuction, newCareer, nextYear, playSeason, retain, review, runAuction, suggestion, type Born } from '../src/career/career';
import { ageOn } from '../src/career/people';
import { realYear } from '../src/career/rules';
import { baseSeason, dayOf, type Real } from '../src/career/season';
import type { Career, CareerPlayer, FormMode } from '../src/career/types';
import { getSeason, getSeasonMeta, getSeasonModel } from '../src/data/all';

const born = (bornFile as unknown as { players: Born }).players;
const real = (y: number): Real => { const r = realYear(y); return { data: getSeason(r), model: getSeasonModel(r), meta: getSeasonMeta(r) }; };

export const BANDS: [string, number, number][] = [['–20', 0, 20], ['21–23', 21, 23], ['24–25', 24, 25], ['26–31', 26, 31], ['32–35', 32, 35], ['36+', 36, 99]];
export interface Look { id: string; name: string; age: number; rating: number; gen: boolean; club: string | null }
export interface YearLook { year: number; mean: number; bands: { n: number; mean: number }[]; everyone: Look[]; top: Look[]; gens: Look[]; old: Look[]; retired: { name: string; age: number | null; rating: number }[] }

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);

export function lookAt(c: Career, day: string): YearLook {
  const see = (p: CareerPlayer): Look => ({ id: p.id, name: p.name, age: ageOn(p, day), rating: Math.round(p.rating * 10) / 10, gen: !!p.gen, club: p.club });
  const all = Object.values(c.players).map(see).sort((a, b) => b.rating - a.rating), squads = all.filter(p => p.club);
  return {
    year: c.year, mean: avg(squads.map(p => p.rating)), everyone: all,
    bands: BANDS.map(([, a, b]) => { const xs = squads.filter(p => p.age >= a && p.age <= b).map(p => p.rating); return { n: xs.length, mean: avg(xs) }; }),
    top: all.slice(0, 30), gens: all.filter(p => p.gen).slice(0, 5), old: [...squads].sort((a, b) => b.age - a.age || b.rating - a.rating).slice(0, 6), retired: [],
  };
}

/** One career, year by year. */
export function runCareer(o: { seed: string; start: number; form: FormMode; seasons: number }): YearLook[] {
  const c = newCareer({ start: o.start, team: 'MI', form: o.form, cycle: 'real', realism: 0.7, seed: o.seed }, real(o.start), o.start > 2008 ? real(o.start - 1) : null, born);
  const out: YearLook[] = [];
  for (let i = 0; i < o.seasons; i++) {
    const r = real(c.year);
    if (c.stage === 'retention') { const e = retain(c, r, suggestion(c, r, baseSeason(c, r))); if (e) throw new Error(e); }
    finishAuction(c, r, runAuction(c, r));
    const look = lookAt(c, dayOf(c.year, r));
    out.push(look);
    if (i === o.seasons - 1) break;
    playSeason(c, r, 1);
    review(c, r);
    look.retired = c.history[c.history.length - 1]!.retired.map(({ name, age, rating }) => ({ name, age, rating }));
    nextYear(c, r, real(c.year + 1), born);
  }
  return out;
}

export function report(years: YearLook[]): string {
  const f = (x: number, w = 5) => (Number.isNaN(x) ? '–' : x.toFixed(1)).padStart(w), who = (p: Look) => `${p.name}${p.gen ? '*' : ''} ${Math.round(p.rating)} (${p.age})`;
  return [
    `year  squads  ${BANDS.map(b => b[0].padStart(10)).join('')}   generated in top 30`,
    ...years.map(y => `${y.year}  ${f(y.mean)}   ${y.bands.map(b => `${f(b.mean)}${`/${b.n}`.padEnd(5)}`).join('')}   ${y.top.filter(p => p.gen).length}`),
    '', 'top ten (age; * generated)', ...years.map(y => `${y.year}  ${y.top.slice(0, 10).map(who).join(', ')}`),
    '', 'best generated', ...years.filter(y => y.gens.length).map(y => `${y.year}  ${y.gens.slice(0, 3).map(who).join(', ')}`),
    '', 'oldest in a squad', ...years.map(y => `${y.year}  ${y.old.slice(0, 4).map(who).join(', ')}`),
  ].join('\n');
}

if (process.argv[1]?.endsWith('sim-career.ts')) {
  const args = process.argv.slice(2).filter(a => a !== '--json');
  const seasons = Number(args[0] ?? 15), start = Number(args[1] ?? 2025), form = (args[2] ?? 'own') as FormMode, seeds = (args[3] ?? 'audit').split(',');
  const runs = seeds.map(seed => ({ seed, years: runCareer({ seed, start, form, seasons }) }));
  if (process.argv.includes('--json')) console.log(JSON.stringify(runs));
  else for (const r of runs) console.log(`\n===== seed ${r.seed}, ${start}–${start + seasons - 1}, ${form} form =====\n${report(r.years)}`);
}
