// Applies the player identity table and fills countries in the built seasons, without a
// full rebuild: npm run data:countries
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fillCountries } from './countries';
import { unifyPlayers } from './identity';
import { fixRoles, fixSets, fixSquads, fixStatuses } from './status';

const OUT = join(import.meta.dirname, '../../data/seasons');
const seasons = readdirSync(OUT).filter(d => /^\d{4}$/.test(d)).map(Number).sort();
for (const line of unifyPlayers(OUT, seasons)) console.log(`  ${line}`);
for (const line of fixStatuses(OUT, seasons)) console.log(`  ${line}`);
for (const line of fixRoles(OUT, seasons)) console.log(`  ${line}`);
const left = fillCountries(OUT, seasons);
for (const line of fixSets(OUT, seasons)) console.log(`  ${line}`);
for (const line of fixSquads(OUT, seasons)) console.log(`  ${line}`); // then npm run data:ratings
for (const [y, ids] of Object.entries(left)) console.warn(`  ${y}: no country for ${ids.join(', ')}`);
console.log(`players unified and countries filled for ${seasons.length} seasons; ${Object.values(left).flat().length} left without a country`);
