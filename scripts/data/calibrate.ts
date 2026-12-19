// Fits each season's scoring shift so the simulator's average first innings matches that real season
// (Cricsheet, in sim.json scoring.firstInnings). 2027 has no season yet: it uses the latest real one.
//
//   npx tsx scripts/data/calibrate.ts [season,season,...]
//
// Re-run after changing the match engine or rebuilding the data. Writes scoring.shift into sim.json.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { availableSeasons, getSeason, getSeasonModel } from '../../src/data/all';
import { createAuction, simulateUntil } from '../../src/engine/auction';
import { simulateSeasons } from '../../src/sim/season';

const RUNS = 400;
const only = process.argv[2]?.split(',').map(Number);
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
  // Secant steps from the current shift; scoring rises smoothly with the shift.
  let a = file.scoring?.shift ?? 0, fa = avg(a) - target;
  let b = a + (fa > 0 ? -0.08 : 0.08), fb = avg(b) - target;
  for (let i = 0; i < 4 && Math.abs(fb) > 0.6; i++) {
    const c = b - (fb * (b - a)) / (fb - fa || 1e-9);
    a = b; fa = fb; b = c; fb = avg(b) - target;
  }
  const shift = Math.round(b * 1000) / 1000;
  file.scoring = { firstInnings: target, shift, ...(file.scoring?.firstInnings ? {} : { note: `No ${y} season yet: calibrated to ${real[0]}.` }) };
  writeFileSync(dir(y), JSON.stringify(file, null, 2) + '\n');
  console.log(`${y}: target ${target.toFixed(1)}, sim ${(fb + target).toFixed(1)} at shift ${shift}`);
}
