// The all-time draft, at their peak: one chunk, loaded on demand by src/data/load.ts. Built by npm run data:draft.
import season from './season.json';
import teams from './teams.json';
import pool from './pool.json';
import results from './results.json';
import sim from './sim.json';
import stats from './stats.json';
import type { SeasonFiles } from '../../../src/data/load';

export default { season, teams, pool, results, sim, stats } as unknown as SeasonFiles;
