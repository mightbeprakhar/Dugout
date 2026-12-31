// Builds what Dugout Fantasy reads (data/fantasy): the players of a season's real squads with their Cricsheet
// ids, and the IPL 2026 ball-by-ball the practice season replays.
//   npm run data:fantasy                      squads only
//   npm run data:fantasy -- <cricsheet dir>   and the replay, from an unzipped cricsheet.org/downloads/ipl_male_json.zip
//
// Cricsheet's data is under the Open Data Commons Attribution License.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import '../../src/data/all';
import { estimateRating } from '../../src/engine/auction';
import type { Role } from '../../src/engine/types';
import { availableSeasons, getSeason } from '../../src/data/load';
import { TEAM_OF } from '../../src/fantasy/teams';
import type { CricsheetMatch } from '../../src/fantasy/cricsheet';
import type { FantasyPlayer } from '../../src/fantasy/types';

const OUT = join(import.meta.dirname, '../../data/fantasy');
const cricsheet: Record<string, string> = JSON.parse(readFileSync(join(OUT, '../players/cricsheet.json'), 'utf8'));

/** Players our register has no Cricsheet id for, found by hand in the IPL scorecards and cricsheet.org/register/people.csv. */
const BY_HAND: Record<string, string> = {
  'smaran-ravichandran': 'c1e53c3f', // R Smaran, SRH
  'yudhvir-singh': '4885bbe6', 'yudhvir-charak': '4885bbe6', // Yudhvir Singh, LSG and RR before
  'manvanth-kumar': '73aee6dd', // L Manvanth Kumar
  'tejasvi-singh': 'f12fe2a1', // T Dahiya, KKR: the 2026 register calls him Tejasvi Singh
};

function squad(season: number): FantasyPlayer[] {
  const d = getSeason(season), out: FantasyPlayer[] = [];
  const add = (p: { id: string; name: string; role: Role; overseas: boolean }, team: string, rating: number) => {
    const cs = cricsheet[p.id] ?? BY_HAND[p.id];
    out.push({ id: p.id, name: p.name, team, role: p.role, os: p.overseas, rating: Math.round(rating), ...(cs ? { cs } : {}) });
  };
  for (const t of d.teams) {
    for (const r of t.retained) add(r, t.id, r.ratingEstimate);
    for (const r of d.results.filter(x => x.team === t.id)) {
      const p = d.pool.find(x => x.id === r.playerId)!;
      add(p, t.id, estimateRating(d, p));
    }
  }
  return out;
}

/** Everyone who played a season without being in its squads: signed during it, to cover for someone. */
function replacements(matches: [string, CricsheetMatch][], known: FantasyPlayer[]): FantasyPlayer[] {
  const have = new Set(known.map(p => p.cs)), out: FantasyPlayer[] = [];
  for (const [, m] of matches) for (const [club, names] of Object.entries(m.info.players)) for (const n of names) {
    const cs = m.info.registry.people[n]!;
    if (have.has(cs)) continue;
    have.add(cs);
    const id = Object.keys(cricsheet).find(k => cricsheet[k] === cs);
    if (!id) throw new Error(`${n} (${cs}) played for ${club} and has no id of ours`);
    out.push({ ...lookup(id, m.info.dates[0]!), team: TEAM_OF[club]!, cs, joined: m.info.dates[0]! });
  }
  return out;
}

/** A player's latest entry in any season's data before the date he joined. */
function lookup(id: string, date: string): FantasyPlayer {
  for (const y of availableSeasons.filter(s => s <= Number(date.slice(0, 4)))) {
    const d = getSeason(y);
    const p = d.pool.find(x => x.id === id);
    if (p) return { id, name: p.name, team: '', role: p.role, os: p.overseas, rating: Math.round(estimateRating(d, p)) };
    for (const t of d.teams) { const r = t.retained.find(x => x.id === id); if (r) return { id, name: r.name, team: '', role: r.role, os: r.overseas, rating: Math.round(r.ratingEstimate) }; }
  }
  // never in an auction before he was signed: he is in the next one's register
  const d = getSeason(2027), p = d.pool.find(x => x.id === id) ?? d.teams.flatMap(t => t.retained).find(x => x.id === id);
  if (!p) throw new Error(`${id}: in no season's data`);
  return { id, name: p.name, team: '', role: p.role, os: p.overseas, rating: 60 };
}

/** The match without what the replay doesn't read (officials, city, reviews…). */
function trim(m: CricsheetMatch): CricsheetMatch {
  const people = Object.fromEntries(Object.values(m.info.players).flat().concat(names(m)).map(n => [n, m.info.registry.people[n]!]));
  const { dates, event, outcome, players, teams, toss, venue } = m.info;
  return {
    info: { dates, event: { name: event.name, ...(event.match_number ? { match_number: event.match_number } : {}), ...(event.stage ? { stage: event.stage } : {}) }, outcome, players, teams, ...(toss ? { toss } : {}), venue, registry: { people } },
    innings: (m.innings ?? []).map(i => ({
      team: i.team, ...(i.super_over ? { super_over: true } : {}), ...(i.target ? { target: i.target } : {}),
      overs: i.overs.map(o => ({ over: o.over, deliveries: o.deliveries.map(({ batter, bowler, non_striker, runs, extras, wickets, replacements }) => ({ batter, bowler, non_striker, runs, ...(extras ? { extras } : {}), ...(wickets ? { wickets } : {}), ...(replacements ? { replacements } : {}) })) })),
    })),
  };
}
const names = (m: CricsheetMatch) => (m.innings ?? []).flatMap(i => i.overs.flatMap(o => o.deliveries.flatMap(d => [...(d.wickets ?? []).flatMap(w => (w.fielders ?? []).flatMap(f => (f.name ? [f.name] : []))), ...(d.replacements?.match ?? []).flatMap(r => [r.in, r.out])])));

const list = (ps: FantasyPlayer[]) => `[\n${ps.map(p => ` ${JSON.stringify(p)}`).join(',\n')}\n]\n`;

const p2027 = squad(2027);
writeFileSync(join(OUT, 'players-2027.json'), list(p2027));
console.log(`2027: ${p2027.length} players, ${p2027.filter(p => !p.cs).length} without a Cricsheet id: ${p2027.filter(p => !p.cs).map(p => p.name).join(', ')}`);

const dir = process.argv[2];
if (dir) {
  const matches = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => [f.replace('.json', ''), JSON.parse(readFileSync(join(dir, f), 'utf8')) as CricsheetMatch] as [string, CricsheetMatch])
    .filter(([, m]) => m.info.dates[0]!.startsWith('2026') && m.info.event.name === 'Indian Premier League')
    .sort((a, b) => a[1].info.dates[0]!.localeCompare(b[1].info.dates[0]!) || (a[1].info.event.match_number ?? 99) - (b[1].info.event.match_number ?? 99));
  const p2026 = squad(2026);
  writeFileSync(join(OUT, 'players-2026.json'), list([...p2026, ...replacements(matches, p2026)]));
  // Each match is a string, parsed only when the replay gets to it: the Worker starts faster.
  writeFileSync(join(OUT, 'replay-2026.json'), `{\n${matches.map(([id, m]) => `${JSON.stringify(id)}:${JSON.stringify(JSON.stringify(trim(m)))}`).join(',\n')}\n}\n`);
  console.log(`2026: ${p2026.length} players and ${replacements(matches, p2026).length} replacements, ${matches.length} matches`);
}
