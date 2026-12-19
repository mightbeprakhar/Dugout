// Runs an AI-only auction, then simulates the season and prints title odds and scoring.
// Usage: npm run season -- [runs] [realism] [season]
import { getSeason, getSeasonModel, latestSeason } from '../src/data/all';
import { createAuction, simulateUntil } from '../src/engine/auction';
import { simulateSeasons } from '../src/sim/season';

const runs = Number(process.argv[2] ?? 1000);
const realism = Number(process.argv[3] ?? 0.7);
const data = getSeason(Number(process.argv[4] ?? latestSeason));
const s = createAuction(data, { realism, humans: [] }, 'season-script');
simulateUntil(data, s, () => false);
const input = { season: data.season, teams: Object.values(s.teams).map(t => ({ id: t.id, squad: t.squad })) };
const t0 = performance.now();
const out = simulateSeasons(input, getSeasonModel(data.season), 'season-script', runs);
const ms = performance.now() - t0;
const pct = (x: number) => `${(100 * x).toFixed(1)}%`.padStart(6);
console.log(`${data.season}: ${runs} seasons in ${(ms / 1000).toFixed(2)} s · avg first innings (full 20 overs) ${out.avgFirstInnings.toFixed(1)}/${out.avgFirstInningsWkts.toFixed(1)}\n`);
console.log('team   title  final  top4   pts   nrr');
for (const t of out.teams) console.log(`${t.id.padEnd(5)} ${pct(t.title)} ${pct(t.final)} ${pct(t.playoffs)} ${t.avgPoints.toFixed(1).padStart(5)} ${t.avgNrr.toFixed(2).padStart(6)}`);
console.log('\ntop run scorers:');
for (const p of out.players.slice().sort((a, b) => b.runs - a.runs).slice(0, 5)) console.log(`  ${p.name.padEnd(24)} ${p.team.padEnd(5)} ${p.runs.toFixed(0)} runs @ SR ${p.strikeRate.toFixed(0)} in ${p.matches.toFixed(1)} · orange ${pct(p.orangeCap)}`);
console.log('\nkey players (per season):');
for (const p of out.players.slice(0, 12)) console.log(`  ${p.name.padEnd(24)} ${p.team.padEnd(5)} ${p.runs.toFixed(0).padStart(4)} runs @ SR ${p.strikeRate.toFixed(0)} · ${p.wickets.toFixed(1)} wkts @ ${p.economy.toFixed(2)} · orange ${pct(p.orangeCap)} purple ${pct(p.purpleCap)}`);
console.log('\nsample season playoffs:');
for (const m of out.sample!.playoffs) console.log(`  ${m.stage}: ${m.line}`);
