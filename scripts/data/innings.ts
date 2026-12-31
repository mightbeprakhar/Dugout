// How the simulator's innings spread, era by era, next to real ones (data/innings.json, npm run fit:balls).
// calibrate.ts prints it and tests/wickets.test.ts holds it to the targets.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getSeason, getSeasonModel } from '../../src/data/all';
import { createAuction, simulateUntil } from '../../src/engine/auction';
import { SeasonSim } from '../../src/sim/season';

export interface Shape { innings: number; runs: number; runsSd: number; wkts: number; allOut: number; few: number; spread: number[] }
export interface Era { from: number; to: number; first: Shape; second: Shape }
export const realEras = (JSON.parse(readFileSync(join(import.meta.dirname, '../../data/innings.json'), 'utf8')) as { eras: Era[] }).eras;

type Row = [runs: number, wkts: number, balls: number];
export function shapeOf(rows: Row[]): Shape {
  const n = rows.length, avg = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0) / n, runs = avg(r => r[0]);
  return {
    innings: n, runs, runsSd: Math.sqrt(avg(r => (r[0] - runs) ** 2)), wkts: avg(r => r[1]), allOut: avg(r => Number(r[1] >= 10)), few: avg(r => Number(r[1] <= 2 && r[2] >= 100)),
    spread: Array.from({ length: 11 }, (_, w) => avg(r => Number(r[1] === w))),
  };
}

/** Both innings of every full match in `runs` simulated seasons a year, after an AI auction. */
export function simEra(from: number, to: number, runs: number, realism = 0.7): { first: Shape; second: Shape } {
  const a: Row[] = [], b: Row[] = [];
  for (let y = from; y <= to; y++) {
    const data = getSeason(y), s = createAuction(data, { realism, humans: [] }, `innings-${y}`);
    simulateUntil(data, s, () => false);
    const sim = new SeasonSim({ season: y, teams: Object.values(s.teams).map(t => ({ id: t.id, squad: t.squad })) }, getSeasonModel(y), `innings-${y}`);
    sim.onMatch = ({ overs, method, inn1, inn2 }) => {
      if (overs !== 20 || method === 'dls' || method === 'no-result' || !inn2) return;
      a.push([inn1.runs, inn1.wkts, inn1.balls]); b.push([inn2.runs, inn2.wkts, inn2.balls]);
    };
    sim.run(runs);
  }
  return { first: shapeOf(a), second: shapeOf(b) };
}
