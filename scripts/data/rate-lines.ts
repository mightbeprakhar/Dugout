// Refreshes what ratings read, in place: npm run data:ratings -- <sources-dir>
//
// A full build (build-seasons.ts) also remakes the registers, and a few of those carry hand fixes, so when only
// the rating model changes this rewrites just the rating fields of every line in data/seasons/<year>/stats.json
// and data/season-ends.json, and the ratings of retained players that came from their records. Each line's
// Cricsheet person is the one whose T20 record before the auction matches the line's t20.json entry exactly (or,
// without an entry, whose IPL totals match the line's), so nobody is matched by name here. That also makes this the
// place to catch a namesake's record: every line whose person has another first name, or isn't the one people.ts
// names, is listed at the end, and the run fails.
//
// It also measures the constants the model rests on and prints them: the median value of each standing
// (rating.ts BASELINE) over everyone in it with 100 effective balls. Beginners are taken from the whole archive,
// not the registers, whose beginners were picked for a hot start. Then: `data:seasons -- <sources> draft` (peaks), `data:draft`,
// `fit:ratings`.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASELINE, longValueOf, RATE_BALLS, ratingFromSkills, STANDING, valueOf } from '../../src/engine/rating';
import type { PoolPlayer, Role, Status, TeamSeason } from '../../src/engine/types';
import type { StatLine } from './skills';
import { readBorn } from './ages';
import { clash, pinned, readNames } from './people';
import { leagueWeight, rateAt, rateRecord, standingAt } from './rate';
import { COMP_INDEX, COMPS, rateFactors, readT20, type PM } from './t20';

const SRC = process.argv[2];
if (!SRC) throw new Error('usage: npm run data:ratings -- <sources-dir>');
const DATA = join(import.meta.dirname, '../../data');
const read = <T,>(...p: string[]): T => JSON.parse(readFileSync(join(DATA, ...p), 'utf8')) as T;
const t20 = readT20(join(SRC, 't20'));
const T20_TEAM: Record<string, string> = { USA: 'United States of America', UAE: 'United Arab Emirates' };

const sum = (a: number[]) => a[0]! + a[1]! + a[2]!;
/** A record's fingerprint before a date: per competition, the numbers t20.json holds. */
function print(list: PM[], before: string): { all: string; ipl: string } | null {
  const c = new Map<number, number[]>();
  for (const l of list) {
    if (l.date >= before) break;
    let a = c.get(l.c);
    if (!a) c.set(l.c, (a = [l.c, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    a[1]!++; a[2]! += sum(l.br); a[3]! += sum(l.bb); a[4]! += sum(l.bo); a[5]! += sum(l.ww); a[6]! += sum(l.wb); a[7]! += sum(l.wr);
    a[8] = Math.max(a[8]!, l.hs); a[9] = Number(l.date.slice(2, 4) + l.date.slice(5, 7) + l.date.slice(8, 10));
  }
  if (!c.size) return null;
  const i = c.get(COMP_INDEX.IPL);
  return { all: key([...c.values()]), ipl: i ? [i[1], i[2], i[3], i[5], i[6]].join() : '' };
}
const key = (rows: number[][]) => JSON.stringify(rows.slice().sort((a, b) => a[0]! - b[0]!));

interface Who { name?: string; role: Role; status?: Status; country?: string }
const years = read<{ season: number }[]>('seasons/index.json').map(s => s.season).sort((a, b) => a - b);
const ends = read<Record<string, Record<string, StatLine>>>('season-ends.json'), endsT20 = read<Record<string, Record<string, number[][]>>>('season-ends-t20.json');
const values: number[][] = BASELINE.map(() => []);
/** A player counts towards his standing's median with this many effective balls on the side he's known for. */
const SAMPLE = 100;
/** Dates of birth: none on a first run, which writes the ids born.ts needs. */
const born = readBorn();
/** Whose record each player's lines hold: our id → Cricsheet ids, for born.ts. */
const persons = new Map<string, Set<string>>();
let done = 0; const missing: string[] = [], wrong: string[] = [];
const register = readNames(join(SRC, 't20', 'names.csv'));

/** Rewrites the rating fields of a set of lines going into the auction on `date`. */
function refresh(lines: Record<string, StatLine>, t: Record<string, number[][]>, date: string, S: number, who: (id: string) => Who, label: string) {
  const byAll = new Map<string, string[]>(), byIpl = new Map<string, string[]>();
  const push = (m: Map<string, string[]>, k: string, id: string) => { const a = m.get(k); if (a) a.push(id); else m.set(k, [id]); };
  for (const [id, list] of t20.people) { const p = print(list, date); if (p) { push(byAll, p.all, id); if (p.ipl) push(byIpl, p.ipl, id); } }
  for (const [id, l] of Object.entries(lines)) {
    const hits = t[id] ? byAll.get(key(t[id])) : l.m > 0 ? byIpl.get([l.m, l.r, l.bf, l.w, l.bb].join()) : undefined;
    // two people with the same one-match record rate the same, so the first will do
    const pid = hits && (t[id] || hits.length === 1) ? hits[0]! : undefined;
    const w = who(id), country = w.country && (T20_TEAM[w.country] ?? w.country);
    for (const k of ['vb', 'vw', 'bpm', 'wpm', 'sb', 'sw', 'long', 'g', 'pick', 'age'] as const) delete l[k];
    const r = pid ? rateAt(t20, pid, date, { status: w.status, country, born: born.get(pid) }) : null;
    if (pid && w.name) {
      const pin = pinned(w.name, S, w.role), names = [...new Set([...t20.names.get(pid)!, ...(register.get(pid) ?? [])])];
      if (pin === undefined ? clash(w.name, names) : !hits!.includes(pin!)) wrong.push(`${label} ${id}: ${names.join(' / ')} (${pid})`);
    }
    if (!r) { missing.push(`${label} ${id}`); continue; }
    Object.assign(l, r); done++;
    persons.set(id, (persons.get(id) ?? new Set()).add(pid!));
    const v = longValueOf(l), bat = v.sb * v.bat >= v.sw * v.bowl;
    if (l.long![bat ? 4 : 5]! >= SAMPLE) values[r.g]!.push(bat ? v.bat : v.bowl);
  }
}

const TIER = [88, 84, 80, 76, 72, 70]; // hand-listed retentions (2014, 2018), in order of importance: half the rating (build-seasons.ts)
let retained = 0;
for (const y of years) {
  const dir = `seasons/${y}`, date = read<{ auctionDate: string }>(dir, 'season.json').auctionDate;
  const who = new Map<string, Who>();
  if (existsSync(join(DATA, dir, 'squads.json'))) {
    for (const t of Object.values(read<{ teams: Record<string, { players: (Who & { id: string })[] }> }>(dir, 'squads.json').teams)) for (const p of t.players) who.set(p.id, p);
  }
  for (const p of read<PoolPlayer[]>(dir, 'pool.json')) who.set(p.id, p);
  const teams = read<TeamSeason[]>(dir, 'teams.json');
  for (const t of teams) for (const r of t.retained) if (!who.has(r.id)) who.set(r.id, r);
  const stats = read<Record<string, StatLine>>(dir, 'stats.json');
  refresh(stats, read(dir, 't20.json'), date, y, id => who.get(id)!, String(y));
  writeFileSync(join(DATA, dir, 'stats.json'), JSON.stringify(stats) + '\n');

  let changed = false;
  for (const t of teams) t.retained.forEach((r, i) => {
    if (!r.byRecord || !stats[r.id]) return;
    const own = ratingFromSkills(r.role, stats[r.id]!);
    const now = y === 2014 || y === 2018 ? Math.round((own + TIER[Math.min(i, 5)]!) / 2) : own;
    if (now !== r.ratingEstimate) { r.ratingEstimate = now; changed = true; retained++; }
  });
  if (changed) writeFileSync(join(DATA, dir, 'teams.json'), JSON.stringify(teams, null, 2) + '\n');

  // players who left after season y − 1: rated as of this auction, by that season's lists
  const left = ends[String(y - 1)];
  if (left) {
    const then = new Map<string, Who>();
    for (const t of read<TeamSeason[]>(`seasons/${y - 1}`, 'teams.json')) for (const r of t.retained) then.set(r.id, r);
    for (const p of read<PoolPlayer[]>(`seasons/${y - 1}`, 'pool.json')) then.set(p.id, p);
    refresh(left, endsT20[String(y - 1)] ?? {}, date, y, id => then.get(id)!, `end of ${y - 1}`);
  }
}
writeFileSync(join(DATA, 'season-ends.json'), JSON.stringify(ends) + '\n');
console.log(`${done} lines refreshed, ${retained} retained ratings changed; no T20 record found for ${missing.length}: ${missing.join(', ') || '–'}`);

// (a one-match fingerprint can fit several people, so a player with more than one is left out)
writeFileSync(join(DATA, 'players/cricsheet.json'), JSON.stringify(Object.fromEntries([...persons].filter(([, s]) => s.size === 1).map(([id, s]) => [id, [...s][0]!] as const).sort(([a], [b]) => (a < b ? -1 : 1))), null, 1) + '\n');

// ---------- the league gaps these ratings used, for checking ----------

const factors = read<Record<string, unknown>>('league-factors.json');
factors.ratings = {
  about: 'What ratings use, per auction: [batting gap, bowling gap, weight, players]. A gap is how much better the same player looks there than in the IPL, in average balls per ball, fitted over everyone who played two or more competitions in a year (t20.ts rateFactors). Weight is what a ball there counts when deciding how far to trust a record, against 1 in the IPL (rate.ts leagueWeight).',
  seasons: Object.fromEntries(years.map(y => [y, Object.fromEntries(rateFactors(t20, read<{ auctionDate: string }>(`seasons/${y}`, 'season.json').auctionDate)
    .map((f, i) => [COMPS[i]!.code, [f.bat, f.bowl, Math.round(leagueWeight(f) * 100) / 100, f.movers]] as const).filter(([c, f]) => c !== 'IPL' && f[3]! > 0))])),
};
writeFileSync(join(DATA, 'league-factors.json'), JSON.stringify(factors, null, 1) + '\n');

// ---------- what each standing is worth ----------

const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? NaN;
// uncapped players with little record, from the whole archive on a few dates: by the job they did more of
const beginners: number[] = [];
for (const y of [2014, 2017, 2020, 2023, 2026]) {
  const date = `${y}-12-01`;
  for (const [id, list] of t20.people) {
    const past = list.filter(l => l.date < date);
    if (!past.length || past.length >= 20 || past[past.length - 1]!.date < `${y - 2}-12-01`) continue;
    if (!past.some(l => l.c === COMP_INDEX.IPL || l.c === COMP_INDEX.SMAT) || standingAt(t20, id, date, {}) !== 3) continue;
    const r = rateRecord(t20, id, date)!;
    if (r.eb < SAMPLE && r.ew < SAMPLE) continue;
    const v = valueOf({ bat: 0, bowl: 0, m: 0, vb: r.vb, vw: r.vw, bpm: r.bpm, wpm: r.wpm, sb: 1, sw: 1 });
    beginners.push(r.eb / RATE_BALLS.bat >= r.ew / RATE_BALLS.bowl ? v.bat : v.bowl);
  }
}
console.log('median value by standing (rating.ts BASELINE):');
STANDING.forEach((name, g) => {
  const xs = g === 3 ? beginners : values[g]!;
  console.log(`  ${name.padEnd(26)} measured ${median(xs).toFixed(2)} (n ${xs.length})   in use ${BASELINE[g]!.toFixed(2)}`);
});
if (wrong.length) {
  console.error(`${wrong.length} lines hold another player's record (see people.ts):\n  ${wrong.join('\n  ')}`);
  process.exitCode = 1;
}
