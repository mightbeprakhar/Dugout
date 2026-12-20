// Fills the "Overseas" country placeholder in the built pools without a full rebuild:
// npm run data:countries
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fillCountries } from './countries';

const OUT = join(import.meta.dirname, '../../data/seasons');
const seasons = readdirSync(OUT).filter(d => /^\d{4}$/.test(d)).map(Number);
const left = fillCountries(OUT, seasons);
for (const [y, ids] of Object.entries(left)) console.warn(`  ${y}: no country for ${ids.join(', ')}`);
console.log(`countries filled for ${seasons.length} seasons; ${Object.values(left).flat().length} left as Overseas`);
