// Builds the all-time draft's player pools from the season folders: npm run data:draft
//
// Writes data/draft/<variant>/ as season folders the loader treats like any other season:
//   peak/  every player at his best three years of T20 cricket (or his whole career)
//   2008/ … 2026/  everyone as he was in that IPL season
// plus data/draft/index.json, their catalog entries.
//
// Where the numbers come from. Every data/seasons/<S>/stats.json holds each player's record and all-T20
// skills going into the S auction, and every season folder lists the season before's squads, so a
// player who played in season S−1 has a line in S's stats.json covering his cricket up to the end of
// S−1. Players who played in S−1 but are in none of S's lists get theirs from data/season-ends.json
// (npm run data:seasons -- <sources> draft). The skills weight matches by recency (full weight for the last year, then ¾, a little over ½,
// and less before that: scripts/data/t20.ts), so that line is mostly his last three seasons: his
// stretch S−3 to S−1. Skills are relative to each season's run environment, so eras compare fairly.
//
//   Peak: from data/peaks.json (npm run data:seasons -- <sources> draft; build-seasons.ts peakLines): his
//         best three years of T20 cricket with a real sample, whether or not he played the IPL in them, or
//         his whole career when he has no such run, rated on its sample. Shown as "Peak: 2016–2018" or
//         "Career: 2008–2011". The few players Cricsheet's T20 files can't be matched to fall back to their
//         best season-folder line (career to date, at least MIN_M IPL matches).
//   As of Y: the line at the end of season Y (from Y+1's stats.json) for everyone who played in Y;
//         players under contract in Y without such a line (didn't play, or left the IPL after Y) get
//         their line going into Y. Shown as "As of Y".
//
// Pre-IPL legends aren't in: only players our season data has under an IPL contract.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type IntlRecord, internationalLift, legendLift, legendRating, legendSkills, priorRating, ratingFromSkills } from '../../src/engine/rating';
import type { PoolPlayer, Role, Rules, Status, TeamSeason } from '../../src/engine/types';
import type { PlayerStats, SimFile } from '../../src/sim/model';
import { DRAFT_DEFAULTS, DRAFT_YEARS, draftId, FRANCHISE } from '../../src/data/draft';

const ROOT = join(import.meta.dirname, '../..');
const SEASONS = join(ROOT, 'data/seasons');
const OUT = join(ROOT, 'data/draft');
const FIRST = 2008, LAST = 2027;
/** A peak needs this many IPL matches behind it, so a fine first fortnight doesn't count as a peak. */
const MIN_M = 10;
/** The modern run environment and grounds the draft's season is played in. */
const MODERN = 2026;

const read = <T,>(...p: string[]): T => JSON.parse(readFileSync(join(...p), 'utf8')) as T;

interface Who { name: string; role: Role; country: string; overseas: boolean; status: Status }
interface SquadsFile { teams: Record<string, { players: (Who & { id: string })[] }> }

// ---------- what each season says about each player ----------

/** Per season: who he was (role, status) in that season's lists. Pool and retentions win over last season's squads. */
const who = new Map<number, Map<string, Who>>();
const ends = JSON.parse(readFileSync(join(SEASONS, '..', 'season-ends.json'), 'utf8')) as Record<number, Record<string, PlayerStats>>;
const endsT20 = JSON.parse(readFileSync(join(SEASONS, '..', 'season-ends-t20.json'), 'utf8')) as Record<number, Record<string, unknown>>;
/** Per season: every player under contract that season (bought, or retained). */
const contracted = new Map<number, Set<string>>();
const stats = new Map<number, Record<string, PlayerStats>>();
const t20 = new Map<number, Record<string, unknown>>();
for (let S = FIRST; S <= LAST; S++) {
  const dir = join(SEASONS, String(S));
  const m = new Map<string, Who>();
  if (existsSync(join(dir, 'squads.json'))) {
    for (const t of Object.values(read<SquadsFile>(dir, 'squads.json').teams)) for (const p of t.players) m.set(p.id, { name: p.name, role: p.role, country: p.country, overseas: p.overseas, status: p.status });
  }
  const pool = read<PoolPlayer[]>(dir, 'pool.json');
  for (const p of pool) m.set(p.id, { name: p.name, role: p.role, country: p.country, overseas: p.overseas, status: p.status });
  const teams = read<TeamSeason[]>(dir, 'teams.json');
  for (const t of teams) for (const r of t.retained) {
    const had = m.get(r.id);
    m.set(r.id, { name: r.name, role: r.role, country: r.country ?? had?.country ?? '', overseas: r.overseas, status: had?.status ?? 'capped' });
  }
  who.set(S, m);
  const sold = read<{ playerId: string }[]>(dir, 'results.json').map(r => r.playerId);
  contracted.set(S, new Set([...sold, ...teams.flatMap(t => t.retained.map(r => r.id))]));
  // plus the lines build-seasons writes for players who played in S−1 but are in none of S's lists
  stats.set(S, { ...ends[S - 1], ...read<Record<string, PlayerStats>>(dir, 'stats.json') });
  t20.set(S, { ...endsT20[S - 1], ...read<Record<string, unknown>>(dir, 't20.json') });
}

/** The latest we have on him: his name comes from here. */
function latest(id: string): Who {
  for (let S = LAST; S >= FIRST; S--) { const w = who.get(S)!.get(id); if (w) return w; }
  throw new Error(`no player ${id}`);
}
/** His role, status and nation in season S's lists, else the nearest season's. */
function asIn(id: string, S: number): Who {
  for (let d = 0; d <= LAST - FIRST; d++) for (const y of [S - d, S + d]) { const w = who.get(y)?.get(id); if (w) return w; }
  return latest(id);
}

/** First IPL season: the earliest "last season played" on any of his lines. */
const debut = new Map<string, number>();
for (const [, st] of stats) for (const [id, l] of Object.entries(st)) if (l.m && l.last) debut.set(id, Math.min(debut.get(id) ?? 9999, l.last));

// ---------- one version of a player ----------

interface Version { id: string; S: number; line?: PlayerStats; role: Role; status: Status; from: number; to: number; asOf: boolean; rating: number; whole?: boolean; t20?: unknown; legend?: { why: string; lift: number; record: number }; intl?: number }

/** His franchises before this line, as today's ten (Delhi Daredevils are Delhi Capitals, Kings XI are Punjab Kings). */
function currentTeams(line: PlayerStats): string[] | undefined {
  const out: string[] = [];
  for (const t of line.teams ?? []) { const f = FRANCHISE[t]; if (f) { const i = out.indexOf(f); if (i >= 0) out.splice(i, 1); out.push(f); } }
  return out.length ? out : undefined;
}

function version(id: string, S: number, from: number, to: number, asOf: boolean): Version {
  let line = stats.get(S)![id]!;
  const w = asIn(id, S);
  if (!line) throw new Error(`${id} has no line in ${S}`);
  if (!asOf && line.age !== undefined) { const { age: _, ...rest } = line; line = rest; } // a peak is a career, not him at one age
  return { id, S, line, role: w.role, status: w.status, from, to, asOf, rating: ratingFromSkills(w.role, line) };
}

/** Peak windows from build-seasons (npm run data:seasons -- <sources> draft): see peakLines() there. */
const peaks = JSON.parse(readFileSync(join(ROOT, 'data/peaks.json'), 'utf8')) as Record<string, { from: number; to: number; whole?: true; line: PlayerStats; intl?: IntlRecord }>;
/** Optional inputs, off by default: see rating.ts INTL. */
const CONFIG = JSON.parse(readFileSync(join(ROOT, 'data/rating-config.json'), 'utf8')) as { internationalStanding: boolean };
const peaksT20 = JSON.parse(readFileSync(join(ROOT, 'data/peaks-t20.json'), 'utf8')) as Record<string, unknown>;

function peakOf(id: string): Version | null {
  const pk = peaks[id];
  if (pk) {
    const w = asIn(id, Math.min(pk.to + 1, LAST));
    return { id, S: pk.to + 1, line: pk.line, role: w.role, status: w.status, from: pk.from, to: pk.to, asOf: false, rating: ratingFromSkills(w.role, pk.line), ...(pk.whole ? { whole: true } : {}), t20: peaksT20[id] };
  }
  // not matched to Cricsheet's T20 files: his best season-folder line, which holds his career to that point
  const ends: Version[] = [];
  // Every line with IPL matches is a stretch ending in his last IPL season by then. Usually that is the
  // season just before, but not after a gap (Scott Styris missed 2010, Ravi Bopara 2016–2020).
  for (let S = FIRST + 1; S <= LAST; S++) {
    const l = stats.get(S)![id];
    if (l?.m) ends.push({ ...version(id, S, Math.max(debut.get(id) ?? l.last, FIRST), l.last, false), whole: true });
  }
  let pick = ends.filter(v => (v.line?.m ?? 0) >= MIN_M);
  if (!pick.length) pick = ends;
  if (!pick.length) return null;
  return pick.reduce((a, b) => (b.rating > a.rating || (b.rating === a.rating && b.S > a.S) ? b : a));
}

// ---------- the pools ----------

const everyone = new Set<string>();
for (const [S, st] of stats) if (S > FIRST) for (const [id, l] of Object.entries(st)) if (l.m) everyone.add(id);

/**
 * Legends, peak pool only (an "as of" year must not know what came later): the honours in data/legends.json,
 * then IPL career milestones. `why` is the reason shown on the card; `earned` marks an honour won in T20
 * cricket itself, which carries the whole lift (legendLift()).
 */
const LEGEND_RUNS = 6000, LEGEND_WICKETS = 200, LEGEND_DOUBLE = [2500, 100] as const;
function legends(): Map<string, { why: string; earned: boolean }> {
  const out = new Map<string, { why: string; earned: boolean }>();
  const add = (id: string, why: string, earned: boolean) => { const h = out.get(id); if (h) h.earned ||= earned; else out.set(id, { why, earned }); };
  const { honours } = read<{ honours: { why: string; earned?: true; players: Record<string, number> }[] }>(ROOT, 'data/legends.json');
  for (const h of honours) for (const id of Object.keys(h.players)) {
    if (!everyone.has(id) && !contracted.get(FIRST)!.has(id)) throw new Error(`legends.json: no player ${id}`);
    add(id, h.why, !!h.earned);
  }
  const best = new Map<string, { r: number; w: number }>();
  for (const st of stats.values()) for (const [id, l] of Object.entries(st)) if (l.m) {
    const b = best.get(id) ?? { r: 0, w: 0 };
    best.set(id, { r: Math.max(b.r, l.r ?? 0), w: Math.max(b.w, l.w ?? 0) });
  }
  for (const [id, { r, w }] of best) {
    if (r >= LEGEND_RUNS) add(id, '6,000 IPL runs', true);
    else if (w >= LEGEND_WICKETS) add(id, '200 IPL wickets', true);
    else if (r >= LEGEND_DOUBLE[0] && w >= LEGEND_DOUBLE[1]) add(id, '2,500 IPL runs and 100 wickets', true);
  }
  return out;
}

/** Peak pool: everyone with an IPL match, plus the 2008 signings with no later record (Glenn McGrath, Shaun Pollock…), rated going into 2008. */
function peakPool(): Version[] {
  const out: Version[] = [];
  for (const id of everyone) { const v = peakOf(id); if (v) out.push(v); }
  for (const id of contracted.get(FIRST)!) if (!everyone.has(id) && stats.get(FIRST)![id]) out.push({ ...version(id, FIRST, FIRST, FIRST, false), whole: true });
  const legend = legends();
  return out.map(v => {
    const l = legend.get(v.id);
    if (!l) {
      const up = CONFIG.internationalStanding ? internationalLift(v.rating, peaks[v.id]?.intl) : 0;
      return up ? { ...v, intl: up, rating: v.rating + up } : v;
    }
    const lift = legendLift(v.line?.n ?? 0, l.earned);
    return { ...v, legend: { why: l.why, lift, record: v.rating }, rating: legendRating(v.rating, lift) };
  });
}

function asOfPool(Y: number): Version[] {
  const out: Version[] = [];
  const after = stats.get(Y + 1)!, before = stats.get(Y)!;
  const ids = new Set<string>();
  for (const [id, l] of Object.entries(after)) if (l.m && l.last === Y) ids.add(id);
  for (const id of ids) out.push(version(id, Y + 1, Y, Y, true));
  const dir = join(SEASONS, String(Y));
  const pool = new Map(read<PoolPlayer[]>(dir, 'pool.json').map(p => [p.id, p]));
  const retained = new Map(read<TeamSeason[]>(dir, 'teams.json').flatMap(t => t.retained.map(r => [r.id, r] as const)));
  const minPrice = read<{ rules: Rules }>(dir, 'season.json').rules.minPlayerPriceLakh;
  for (const id of contracted.get(Y)!) {
    if (ids.has(id)) continue;
    if (before[id]) { out.push(version(id, Y, Y, Y, true)); continue; }
    // no T20 record at all: the rating the register implied that year, as in the season replays
    const w = asIn(id, Y), p = pool.get(id);
    const rating = p ? priorRating(p, minPrice) : retained.get(id)?.ratingEstimate ?? 50;
    out.push({ id, S: Y, role: w.role, status: w.status, from: Y, to: Y, asOf: true, rating });
  }
  return out;
}

// ---------- auction order and base prices ----------

/**
 * Base prices in tiers by all-time rating, as shares of the pool from the top: the best 5% at ₹2 Cr, then
 * ₹1.5 Cr, ₹1 Cr, ₹75 L and ₹50 L, and the bottom 40% at the ₹30 L minimum, so every pool, however small,
 * has enough players a franchise down to its last lakh can still buy. Equal ratings share a tier.
 */
const TIERS: [share: number, lakh: number][] = [[0.05, 200], [0.15, 150], [0.3, 100], [0.45, 75], [0.6, 50], [1, 30]];
function basePrices(list: Version[]): Map<string, number> {
  const sorted = list.slice().sort((a, b) => b.rating - a.rating);
  const out = new Map<string, number>();
  sorted.forEach((v, i) => {
    const prev = sorted[i - 1];
    out.set(v.id, prev && prev.rating === v.rating ? out.get(prev.id)! : TIERS.find(([share]) => i < share * sorted.length)![1]);
  });
  return out;
}

const CODE: Record<Role, string> = { BAT: 'BA', AR: 'AL', WK: 'WK', PACE: 'FA', SPIN: 'SP' };
const ORDER: Role[] = ['BAT', 'AR', 'WK', 'PACE', 'SPIN'];
const MARQUEE = 12, SET = 10, USET = 16;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Like a mega auction: two marquee sets, then capped players in sets by role (batters, all-rounders, keepers, fast bowlers, spinners, again), then the uncapped. Within a set the order is shuffled. */
function sets(list: Version[]): { v: Version; set: string }[] {
  const byRating = list.slice().sort((a, b) => b.rating - a.rating || a.id.localeCompare(b.id));
  const out: { v: Version; set: string }[] = [];
  const marquee = byRating.slice(0, MARQUEE);
  const rest = byRating.slice(MARQUEE);
  const chunks = (vs: Version[], size: number) => { const c: Version[][] = []; for (let i = 0; i < vs.length; i += size) c.push(vs.slice(i, i + size)); return c; };
  const shuffled = (vs: Version[], salt: string) => vs.slice().sort((a, b) => hash(salt + a.id) - hash(salt + b.id));
  chunks(marquee, MARQUEE / 2).forEach((c, i) => shuffled(c, `M${i}`).forEach(v => out.push({ v, set: `M${i + 1}` })));
  for (const [capped, size, pre] of [[true, SET, ''], [false, USET, 'U']] as const) {
    const groups = ORDER.map(r => chunks(rest.filter(v => v.role === r && (v.status === 'capped') === capped), size));
    for (let round = 0; groups.some(g => g[round]); round++) {
      ORDER.forEach((r, k) => {
        const c = groups[k]![round];
        if (c) shuffled(c, `${pre}${r}${round}`).forEach(v => out.push({ v, set: `${pre}${CODE[r]}${round + 1}` }));
      });
    }
  }
  return out;
}

// ---------- writing ----------

const modern = read<SimFile>(SEASONS, String(MODERN), 'sim.json');
const modernSeason = read<{ rules: Rules }>(SEASONS, String(MODERN), 'season.json');
const modernTeams = read<TeamSeason[]>(SEASONS, String(MODERN), 'teams.json');

function write(key: string, year: number | null, list: Version[]) {
  const id = draftId(year);
  const dir = join(OUT, key);
  mkdirSync(dir, { recursive: true });
  const j = (x: unknown) => JSON.stringify(x, null, 2) + '\n';
  const rules: Rules = { ...modernSeason.rules, squadMax: DRAFT_DEFAULTS.squad, squadMin: DRAFT_DEFAULTS.squad, overseasMax: DRAFT_DEFAULTS.overseas, overseasInXIMax: DRAFT_DEFAULTS.overseasXI, rtmCards: 0, acceleratedRound: true, reserveLakh: 50 };
  delete rules.rtm;
  const ordered = sets(list);
  const base = basePrices(list);
  const pool: PoolPlayer[] = ordered.map(({ v, set }, i) => {
    const w = latest(v.id), then = asIn(v.id, v.S); // the nation he had then: Unmukt Chand was Indian until 2021
    return {
      id: v.id, lot: i + 1, set, name: w.name, country: then.country, overseas: then.overseas, role: v.role, status: v.status,
      basePriceLakh: base.get(v.id)!, // pre: his line is from going into that season (he has none after it)
      ver: { ...(v.asOf ? { from: v.to, to: v.to, asOf: true as const } : { from: v.from, to: v.to }), ...(v.whole ? { whole: true as const } : {}), ...(v.S === v.to ? { pre: true as const } : {}) },
      ...(v.legend ? { legend: v.legend.why, ...(v.legend.lift < 1 ? { legendLift: v.legend.lift } : {}) } : {}),
      ...(v.intl ? { intlLift: v.intl } : {}),
    };
  });
  const st: Record<string, PlayerStats> = {}, tt: Record<string, unknown> = {};
  for (const { v } of ordered) {
    if (!v.line) continue;
    const { teams: _, ...line } = v.line;
    const teams = currentTeams(v.line);
    const up = v.legend ? legendSkills(v.role, v.legend.record, v.legend.lift, line) : null; // legends play like their rating
    st[v.id] = { ...line, ...(up && (up.bat !== line.bat || up.bowl !== line.bowl) ? { sim: [up.bat, up.bowl] as [number, number] } : {}), ...(teams ? { teams } : {}) };
    const t = v.t20 ?? t20.get(v.S)?.[v.id];
    if (t) tt[v.id] = t;
  }
  const label = year ? `As of ${year}` : 'At their peak';
  writeFileSync(join(dir, 'season.json'), j({
    season: id, type: 'mega', auctionDate: '2026-12-22', venue: 'All-time draft', rules,
    sources: {
      notes: [
        year
          ? `Everyone under an IPL contract in ${year}, as they were then: the IPL record and all-T20 skills at the end of the ${year} season (going into ${year} for those who didn't play it).`
          : 'Every player with an IPL match in our data, at his best three years in a row of T20 cricket anywhere (at least 300 balls faced or 240 bowled), or over his whole career when he has no such run.',
        'Players who retired before the IPL began are not in the pool.',
        `The season is played with ${MODERN} scoring at neutral grounds: 14 league games each, then the playoffs.`,
      ],
    },
  }));
  writeFileSync(join(dir, 'teams.json'), j(modernTeams.map(t => ({ id: t.id, name: t.name, colors: t.colors, purseLakh: DRAFT_DEFAULTS.purseLakh, retained: [] }))));
  writeFileSync(join(dir, 'pool.json'), j(pool));
  writeFileSync(join(dir, 'results.json'), '[]\n');
  const grounds = Object.values(modern.home ?? {});
  const sim: SimFile = {
    season: id, impactPlayer: true, format: modern.format, neutral: grounds, playoffs: modern.playoffs,
    scoring: { firstInnings: modern.scoring!.firstInnings, shift: modern.scoring!.shift, note: `the ${MODERN} run environment` },
    notes: [`All-time draft: every game uses ${MODERN} scoring, and league games rotate over today's ten home grounds with no home advantage.`],
  };
  writeFileSync(join(dir, 'sim.json'), j(sim));
  writeFileSync(join(dir, 'stats.json'), JSON.stringify(st) + '\n');
  writeFileSync(join(dir, 't20.json'), JSON.stringify(tt) + '\n');
  writeFileSync(join(dir, 'bundle.ts'), `// The all-time draft, ${label.toLowerCase()}: one chunk, loaded on demand by src/data/load.ts. Built by npm run data:draft.
import season from './season.json';
import teams from './teams.json';
import pool from './pool.json';
import results from './results.json';
import sim from './sim.json';
import stats from './stats.json';
import type { SeasonFiles } from '../../../src/data/load';

export default { season, teams, pool, results, sim, stats } as unknown as SeasonFiles;
`);
  const purse = DRAFT_DEFAULTS.purseLakh * modernTeams.length;
  return {
    season: id, type: 'mega', auctionDate: '2026-12-22', venue: 'All-time draft',
    teams: modernTeams.map(t => ({ id: t.id, name: t.name, colors: t.colors })),
    pool: pool.length, sold: 0, purseLakh: purse, retained: 0, rtm: false, impactPlayer: true, soldOnly: false,
    blurb: year ? `Everyone who was in the IPL in ${year}, as they were that season.` : 'Every IPL player at his best three years. Build the all-time XI.',
  };
}

rmSync(OUT, { recursive: true, force: true });
const catalog = [write('peak', null, peakPool())];
for (const Y of DRAFT_YEARS) catalog.push(write(String(Y), Y, asOfPool(Y)));
writeFileSync(join(OUT, 'index.json'), JSON.stringify(catalog, null, 2) + '\n');
for (const c of catalog) console.log(`  ${c.season}: ${c.pool} players`);
const top = read<PoolPlayer[]>(OUT, 'peak', 'pool.json').slice(0, 12).map(p => `${p.name} (${p.ver!.from}–${p.ver!.to})`);
console.log(`marquee: ${top.join(', ')}`);
