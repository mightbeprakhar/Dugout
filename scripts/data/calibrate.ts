// Fits each season's scoring shift so the simulator's average first innings matches that real season
// (Cricsheet, in sim.json scoring.firstInnings). 2027 has no season yet: it uses the latest real one.
// Then compares how innings spread, era by era, with real ones: average and spread of runs, wickets, all out,
// and two down or fewer (innings.ts). Those come from the ball model itself (npm run fit:balls), so nothing is
// fitted here: a gap means src/sim/match.ts needs looking at.
//
//   npx tsx scripts/data/calibrate.ts [season,season,...]     fits these seasons (default all), then compares
//   npx tsx scripts/data/calibrate.ts check                   only compares
//
// Re-run after changing the match engine or rebuilding the data. Writes scoring.shift into sim.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { availableSeasons, getSeason, getSeasonModel } from '../../src/data/all';
import { createAuction, simulateUntil } from '../../src/engine/auction';
import { simulateSeasons } from '../../src/sim/season';
import { realEras, simEra, type Shape } from './innings';

const RUNS = 200;
const check = process.argv[2] === 'check', only = check ? [] : process.argv[2]?.split(',').map(Number);
const dir = (y: number) => join(import.meta.dirname, '../../data/seasons', String(y), 'sim.json');
const read = (y: number) => JSON.parse(readFileSync(dir(y), 'utf8'));

const real = availableSeasons.filter(y => read(y).scoring?.firstInnings).sort((a, b) => b - a);
for (const y of availableSeasons.slice().sort()) {
  if (only && !only.includes(y)) continue;
  const file = read(y);
  const target: number = file.scoring?.firstInnings ?? read(real[0]!).scoring.firstInnings;
  const data = getSeason(y);
  const s = createAuction(data, { realism: 1, humans: [] }, `calibrate-${y}`);
  simulateUntil(data, s, () => false);
  const input = { season: y, teams: Object.values(s.teams).map(t => ({ id: t.id, squad: t.squad })) };
  const model = getSeasonModel(y);
  const avg = (shift: number) => {
    const m = { ...model, venues: model.venues.map(v => ({ ...v, shift })) };
    return simulateSeasons(input, m, `calibrate-${y}`, RUNS).avgFirstInnings;
  };
  // Secant steps from the current shift; scoring rises smoothly with the shift, about 4 runs for 0.1.
  let a = file.scoring?.shift ?? 0, fa = avg(a) - target;
  let b = a + (fa > 0 ? -0.25 : 0.25), fb = avg(b) - target;
  for (let i = 0; i < 4 && Math.abs(fb) > 0.6; i++) {
    const c = b - (fb * (b - a)) / (fb - fa || 1e-9);
    a = b; fa = fb; b = c; fb = avg(b) - target;
  }
  const shift = Math.round(b * 1000) / 1000;
  file.scoring = { firstInnings: target, shift, ...(file.scoring?.firstInnings ? {} : { note: `No ${y} season yet: calibrated to ${real[0]}.` }) };
  writeFileSync(dir(y), JSON.stringify(file, null, 2) + '\n');
  console.log(`${y}: target ${target.toFixed(1)}, sim ${(fb + target).toFixed(1)} at shift ${shift}`);
}

if (!only || check) {
  const pc = (x: number) => `${(100 * x).toFixed(1)}%`.padStart(6);
  const row = (what: string, s: Shape) => console.log(`${what.padEnd(12)} ${s.runs.toFixed(1)} ± ${s.runsSd.toFixed(1)} for ${s.wkts.toFixed(2)} · all out ${pc(s.allOut)} · 0-2 down ${pc(s.few)} · by wickets ${s.spread.map(x => Math.round(100 * x)).join(' ')}`);
  for (const e of realEras) {
    const sim = simEra(e.from, e.to, 40);
    console.log(`\n${e.from}-${e.to}`);
    row('1st, real', e.first); row('1st, sim', sim.first); row('2nd, real', e.second); row('2nd, sim', sim.second);
  }
}
