// All of the 2025 season's files in one chunk; loaded on demand by src/data/load.ts.
import season from './season.json';
import teams from './teams.json';
import pool from './pool.json';
import results from './results.json';
import sim from './sim.json';
import stats from './stats.json';
import squads from './squads.json';
import type { SeasonFiles } from '../../../src/data/load';

export default { season, teams, pool, results, sim, stats, squads } as unknown as SeasonFiles;
