// Last season's squads and this season's retention rules, for the retention round.
//
//   npm run data:squads -- <sources-dir> [2009,2010,...]
//
// For every season from 2009 on, writes data/seasons/<y>/squads.json: each franchise's squad at the
// end of the season before, with each player's contract salary (lakh), role, overseas flag and
// capped status as of this auction, and what really happened to him (kept, released, traded, left).
// It also writes the season's retention rules into season.json (retention) and its notes.
// Seasons given: only their files are written; the contracts behind them are always worked out from 2008 on.
// Run it again after any change to a pool's status or role (status.ts, identity.ts): squads.json copies both.
//
// Contracts: the previous season's auction price for players it bought; for retained players, their
// retention price where the auction ledger has it, else the salary they were already on. Prices
// before 2014 were in US dollars and are converted at each auction's rate (build-seasons.ts).
//
// Reads data/seasons (already unified by build-seasons and fill-countries) and the auction ledger.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PoolPlayer, RealResult, RetentionRules, Role, SeasonData, SquadPlayer, Status, TeamSeason, TeamSquad } from '../../src/engine/types';
import { pickCosts } from '../../src/engine/retention';
import { franchiseOf, norm, readCsv, slug } from './sources';
import { CANON } from './identity';
import { CAPS, capStatus, LISTED_FROM } from './status';

const SRC = process.argv[2];
if (!SRC) { console.error('usage: tsx scripts/data/build-squads.ts <sources-dir> [seasons]'); process.exit(1); }
const ONLY = process.argv[3]?.split(',').map(Number);
const OUT = join(import.meta.dirname, '../../data/seasons');
const LEDGER_FILE = join(SRC, 'Akshitha133_ipl-moneyball/data/ipl_auction_cleaned_v2.csv');

/** Rupees per US dollar on auction day, as in build-seasons.ts. */
const USD: Record<number, number> = { 2008: 40, 2009: 49, 2010: 46, 2011: 45, 2012: 49, 2013: 54 };
const usd = (y: number, dollars: number) => Math.round((dollars * USD[y]!) / 1e5);

const WIKI = (y: number) => `en.wikipedia.org/wiki/List_of_${y}_Indian_Premier_League_personnel_changes`;

/** Retention rules by season, each figure with its source. Mini auctions: kept players stay on their contracts. */
const RULES: Record<number, { rules: RetentionRules; source: string; notes: string[] }> = {
  2011: {
    rules: { kind: 'mega', capLakh: usd(2011, 9e6), maxRetain: 4, slabs: { any: [1.8e6, 1.3e6, 0.9e6, 0.5e6].map(d => usd(2011, d)) }, cost: 'slab' },
    source: 'US$9 million purse (ESPNcricinfo, "The playing field at the player auction"); retention deductions of US$1.8m / 1.3m / 0.9m / 0.5m in pick order, as the auction ledger records them (Mumbai: Tendulkar 1.8m, Harbhajan 1.3m, Pollard 0.9m, Malinga 0.5m), from ' + WIKI(2011),
    notes: ['2011 retentions: up to four players, US$1.8m, 1.3m, 0.9m and 0.5m off the US$9m purse in pick order. No RTM.'],
  },
  2014: {
    rules: { kind: 'mega', capLakh: 6000, maxRetain: 5, maxCappedIndian: 4, slabs: { any: [1250, 950, 750, 550, 400] }, uncappedLakh: 400, cost: 'slab', rtmByRetained: [3, 2, 2, 1] },
    source: '₹60 Cr budget, retention prices 12.5 / 9.5 / 7.5 / 5.5 / 4 Cr and RTM cards per team (' + WIKI(2014) + '); up to five retentions, at most four capped Indians, three RTM cards for none retained, one for three or more (ESPNcricinfo, "IPL franchises allowed to retain up to five players", 24 Dec 2013)',
    notes: [
      '2014 retentions: up to five (at most four capped Indians) at 12.5 / 9.5 / 7.5 / 5.5 / 4 Cr in pick order, an uncapped player 4 Cr. RTM cards: three if none retained, two for one or two, one for three or more.',
      'Wikipedia lists Rajasthan’s deduction as ₹37.5 Cr though its five prices add up to ₹39 Cr; we follow the ₹21 Cr purse.',
    ],
  },
  2018: {
    rules: { kind: 'mega', capLakh: 8000, maxRetain: 3, maxCappedIndian: 3, maxOverseas: 2, maxUncapped: 2, slabs: { 1: [1250], 2: [1250, 850], 3: [1500, 1100, 700] }, uncappedLakh: 300, cost: 'max', rtmByRetained: [3, 3, 3, 2] },
    source: 'IPL player policies declared for 2018 season (iplt20.com, 6 Dec 2017): ₹80 Cr salary cap; up to five players by retention and RTM together, at most three of either; 15 / 11 / 7 Cr for three retentions, 12.5 / 8.5 for two, 12.5 for one, 3 Cr for an uncapped player; at most three capped Indians, two overseas, two uncapped',
    notes: ['2018 retentions: up to three, then RTM cards up to five in all (at most three RTMs). A player retained above his slab (Kohli, ₹17 Cr) costs what he was paid.'],
  },
  2022: {
    rules: { kind: 'mega', capLakh: 9000, maxRetain: 4, maxIndian: 3, maxOverseas: 2, maxUncapped: 2, slabs: { 1: [1400], 2: [1400, 1000], 3: [1500, 1100, 700], 4: [1600, 1200, 800, 600] }, slabsBy: 'capped', uncappedLakh: 400, cost: 'max' },
    source: 'VIVO IPL 2022 Player Retention (iplt20.com) and ESPNcricinfo, "IPL 2022 auction purse swells to INR 90 crore": ₹90 Cr purse; up to four retentions (at most three Indians, two overseas, two uncapped); 16 / 12 / 8 / 6 Cr for four, 15 / 11 / 7 for three, 14 / 10 for two, 14 for one; 4 Cr for an uncapped player. No RTM.',
    notes: ['2022 retentions: up to four; capped players cost 16 / 12 / 8 / 6 Cr (four capped), 15 / 11 / 7 (three), 14 / 10 (two), 14 (one), uncapped 4 Cr each (Punjab: Agarwal 14 + Arshdeep 4 = 18 Cr; Rajasthan: Samson 14 + Buttler 10 + Jaiswal 4 = 28 Cr). No RTM cards. Gujarat Titans and Lucknow Super Giants were new and kept their three draft picks.'],
  },
  2025: {
    rules: { kind: 'mega', capLakh: 12000, maxRetain: 6, maxCapped: 5, maxUncapped: 2, slabs: { any: [1800, 1400, 1100, 1800, 1400] }, uncappedLakh: 400, cost: 'agreed', rtmByRetained: [6, 5, 4, 3, 2, 1, 0], rtmUncappedOnlyAtCapped: 5 },
    source: 'ESPNcricinfo, "IPL mega auction: Six retentions, RTM back, Impact Player to stay" (28 Sep 2024): ₹120 Cr purse; six retentions and RTMs combined, at most five capped and two uncapped; 18 / 14 / 11 Cr for the first three capped, 18 / 14 for the fourth and fifth; 4 Cr for an uncapped player. Real retention prices from iplt20.com (31 Oct 2024).',
    notes: ['2025 retentions: up to six, with RTM cards for the rest. A player who was really retained costs what he really signed for (Klaasen ₹23 Cr); anyone else costs the slab for his pick.'],
  },
};
/** Official caps for mini auctions, where a source states one. */
const MINI_CAP: Record<number, { lakh: number; source: string }> = {
  2015: { lakh: 6300, source: WIKI(2015) },
  2016: { lakh: 6600, source: WIKI(2016) },
  2017: { lakh: 6600, source: WIKI(2017) },
  2019: { lakh: 8200, source: 'iplt20.com, IPL player policies declared for 2018 season (82 Cr for 2019)' },
  2020: { lakh: 8500, source: 'iplt20.com, IPL player policies declared for 2018 season (85 Cr for 2020)' },
  2021: { lakh: 8500, source: WIKI(2021) },
  2024: { lakh: 10000, source: 'Wisden, "IPL auction 2024: budget and purse available for each team" (₹100 Cr)' },
  2026: { lakh: 12500, source: WIKI(2026) },
};

// ---------- data ----------

interface Season {
  season: number; type: 'mini' | 'mega';
  teams: TeamSeason[]; pool: PoolPlayer[]; results: RealResult[]; rules: SeasonData['rules'];
  seasonFile: Record<string, unknown> & { auctionDate: string; sources: Record<string, unknown> & { notes?: string[] } };
}
const years = Array.from({ length: 20 }, (_, i) => 2008 + i);
const read = <T,>(y: number, f: string): T => JSON.parse(readFileSync(join(OUT, String(y), f), 'utf8')) as T;
const seasons = new Map<number, Season>();
for (const y of years) {
  const sf = read<Season['seasonFile'] & { type: 'mini' | 'mega'; rules: Season['rules'] }>(y, 'season.json');
  seasons.set(y, { season: y, type: sf.type, teams: read(y, 'teams.json'), pool: read(y, 'pool.json'), results: read(y, 'results.json'), rules: sf.rules, seasonFile: sf });
}

// Who each player is, season by season (name, role, overseas, country, capped status).
interface Facts { name: string; role: Role; overseas: boolean; country?: string; status?: Status }
const facts = new Map<string, Map<number, Facts>>();
const learn = (id: string, y: number, f: Facts) => { let m = facts.get(id); if (!m) facts.set(id, m = new Map()); m.set(y, { ...m.get(y), ...f }); };
for (const s of seasons.values()) {
  for (const t of s.teams) for (const r of t.retained) learn(r.id, s.season, { name: r.name, role: r.role, overseas: r.overseas, country: r.country });
  for (const p of s.pool) learn(p.id, s.season, { name: p.name, role: p.role, overseas: p.overseas, country: p.country, status: p.status });
}
const factsAt = (id: string, y: number): Facts | undefined => {
  const m = facts.get(id);
  if (!m) return undefined;
  if (m.has(y)) return m.get(y);
  const ys = [...m.keys()].sort((a, b) => Math.abs(a - y) - Math.abs(b - y) || a - b);
  return m.get(ys[0]!);
};

// ---------- the ledger: retention and trade prices ----------

const ledger = readCsv(LEDGER_FILE);
const idByName = new Map<string, string>();
for (const [id, m] of facts) for (const f of m.values()) idByName.set(norm(f.name), id);
const ledgerId = (name: string): string | undefined => {
  const c = CANON.get(slug(name))?.id;
  if (c && facts.has(c)) return c;
  if (facts.has(slug(name))) return slug(name);
  return idByName.get(norm(name));
};
/** Retention or pre-auction trade price per season, by player id: { lakh, team }. */
const keepPrice = new Map<number, Map<string, { lakh: number; team: string }>>();
let ledgerMissed = 0;
for (const r of ledger) {
  const y = Number(r.ipl_season);
  if (!['RETAINED', 'TRADED', 'DRAFTED'].includes(r.player_status ?? '')) continue;
  const price = Number(r.final_price);
  if (!price) continue;
  const id = ledgerId(r.player_name ?? '');
  if (!id) { ledgerMissed++; continue; }
  const lakh = r.currency === 'USD' ? usd(y, price) : Math.round(price / 1e5);
  let m = keepPrice.get(y);
  if (!m) keepPrice.set(y, m = new Map());
  m.set(id, { lakh, team: r.team_code_raw ?? '' });
}

// ---------- contracts, season by season ----------

interface Contract { team: string; salaryLakh: number; est?: true }
/** The books at the end of each season's auction: player id -> contract. */
const books = new Map<number, Map<string, Contract>>();
let estimated = 0;
for (const y of years) {
  const s = seasons.get(y)!;
  const book = new Map<string, Contract>();
  const last = (id: string): Contract | undefined => { for (let k = y - 1; k >= 2008; k--) { const c = books.get(k)?.get(id); if (c) return c; } return undefined; };
  for (const t of s.teams) for (const r of t.retained) {
    const known = keepPrice.get(y)?.get(r.id)?.lakh ?? last(r.id)?.salaryLakh;
    if (known != null) book.set(r.id, { team: t.id, salaryLakh: known });
    else book.set(r.id, { team: t.id, salaryLakh: s.rules.minPlayerPriceLakh, est: true });
  }
  for (const r of s.results) book.set(r.playerId, { team: r.team, salaryLakh: r.priceLakh });
  books.set(y, book);
}

// ---------- squads ----------

/** The season and team a franchise's squad comes from: usually last season; CSK and RR in 2018 from 2015; SRH in 2013 took over Deccan's. */
function source(y: number, team: string): { season: number; team: string } | null {
  if (y === 2013 && team === 'SRH') return { season: 2012, team: 'DCH' };
  for (let k = y - 1; k >= 2008; k--) {
    const t = seasons.get(k)!.teams.find(x => franchiseOf(x.id) === franchiseOf(team));
    if (t) return k === y - 1 || (y === 2018 && k === 2015) ? { season: k, team: t.id } : null;
  }
  return null;
}

/** Capped status our sources get wrong or can't tell, with the reason. */
const STATUS: { id: string; season: number; status: Status; why: string }[] = [
  { id: 'rishabh-pant', season: 2018, status: 'capped', why: 'T20I debut for India on 1 Feb 2017' },
  { id: 'venkatesh-iyer', season: 2022, status: 'capped', why: 'T20I debut for India on 17 Nov 2021, before the retention deadline; KKR’s 34 Cr deduction (12 + 8 + 8 + 6) fits four capped players' },
];

function statusOf(id: string, y: number, f: Facts | undefined, retainLakh: number | undefined, salaryLakh: number | undefined, rules?: RetentionRules): { status: Status; guessed: boolean } {
  const fixed = STATUS.find(x => x.id === id && x.season === y);
  if (fixed) return { status: fixed.status, guessed: false };
  const known = capStatus(id, y, seasons.get(y)!.seasonFile.auctionDate);
  if (known) return { status: known, guessed: false };
  const m = facts.get(id);
  const now = m?.get(y)?.status;
  if (now) return { status: now, guessed: false };
  if (f?.overseas) return { status: 'capped', guessed: false };
  if (rules?.uncappedLakh && retainLakh === rules.uncappedLakh) return { status: 'uncapped', guessed: false };
  const seen = [...(m ?? new Map<number, Facts>())].filter(([, x]) => x.status);
  const before = seen.filter(([k]) => k < y).sort((a, b) => b[0] - a[0])[0];
  const after = seen.filter(([k]) => k > y).sort((a, b) => a[0] - b[0])[0];
  const pay = Math.max(retainLakh ?? 0, salaryLakh ?? 0);
  if (before?.[1].status === 'capped' && !(y >= 2025 && after?.[1].status === 'uncapped')) return { status: 'capped', guessed: false };
  if (after?.[1].status === 'uncapped') return { status: 'uncapped', guessed: false };
  // Uncapped at an auction a year or two ago: most likely still uncapped, unless he's been paid like a capped player since.
  if (before && (y - before[0] <= 2 || pay < 600)) return { status: before[1].status!, guessed: true };
  if (pay >= 600) return { status: 'capped', guessed: true };
  if (after?.[1].status === 'capped') return { status: pay >= 300 ? 'capped' : 'uncapped', guessed: true };
  return { status: (retainLakh ?? 0) >= 300 ? 'capped' : 'uncapped', guessed: true };
}

const summary: string[] = [];
// 2008 has no last season: an empty file keeps every bundle the same shape.
if (!ONLY || ONLY.includes(2008)) {
  writeFileSync(join(OUT, '2008', 'squads.json'), JSON.stringify({ season: 2008, teams: {} }) + '\n');
  addToBundle(2008);
}
for (const y of years.slice(1).filter(y => !ONLY || ONLY.includes(y))) {
  const s = seasons.get(y)!;
  const R = RULES[y];
  const rules: RetentionRules = s.type === 'mega' ? R?.rules ?? { kind: 'mega' } : { kind: 'mini', ...(MINI_CAP[y] ? { capLakh: MINI_CAP[y]!.lakh } : {}) };
  const keptBy = new Map<string, string>();
  for (const t of s.teams) for (const r of t.retained) keptBy.set(r.id, t.id);
  const inPool = new Set(s.pool.map(p => p.id));
  const teams: Record<string, TeamSquad> = {};
  let est = 0, guessed = 0, dated = 0, players = 0, newTeams: string[] = [];
  for (const t of s.teams) {
    const from = source(y, t.id);
    if (!from) { newTeams.push(t.id); continue; }
    const book = books.get(from.season)!;
    const ids = [...book].filter(([, c]) => c.team === from.team).map(([id]) => id);
    for (const r of t.retained) if (!ids.includes(r.id)) ids.push(r.id);
    const retainedOrder = t.retained.map(r => r.id);
    const list: SquadPlayer[] = ids.map(id => {
      const f = factsAt(id, y)!;
      const c = book.get(id) ?? (() => { for (let k = y - 1; k >= 2008; k--) { const x = books.get(k)?.get(id); if (x) return x; } return undefined; })();
      const kp = keepPrice.get(y)?.get(id);
      const realKept = keptBy.get(id) === t.id;
      const retainLakh = realKept ? kp?.lakh : undefined;
      // A player traded in costs his new contract; anyone else his salary for the season gone.
      const tradedIn = realKept && book.get(id)?.team !== from.team;
      const salary = tradedIn && kp ? kp.lakh : c?.salaryLakh;
      const st = statusOf(id, y, f, retainLakh, salary, rules);
      if (st.guessed) guessed++;
      if (CAPS[id] && y < LISTED_FROM) dated++;
      const isEst = salary == null || (!tradedIn && c?.est);
      if (isEst) est++;
      const real: SquadPlayer['real'] = realKept ? 'kept' : keptBy.has(id) ? 'traded' : inPool.has(id) ? 'released' : 'left';
      return {
        id, name: f.name, ...(f.country ? { country: f.country } : {}), role: f.role, overseas: f.overseas, status: st.status,
        salaryLakh: salary ?? seasons.get(from.season)!.rules.minPlayerPriceLakh,
        ...(isEst ? { est: true as const } : {}),
        real, ...(real === 'traded' ? { to: keptBy.get(id)! } : {}),
        ...(retainLakh != null ? { retainLakh } : {}),
      };
    });
    // Real pick order: highest retention price first, then the order of the retained list.
    // Mega auctions: a player our sources keep with the team but with no retention price (when the season has them) was not a real retention.
    if (s.type === 'mega' && keepPrice.get(y)?.size) for (const p of list) if (p.real === 'kept' && p.retainLakh == null) p.free = true;
    const kept = list.filter(p => p.real === 'kept').sort((a, b) => (b.retainLakh ?? 0) - (a.retainLakh ?? 0) || retainedOrder.indexOf(a.id) - retainedOrder.indexOf(b.id));
    if (s.type === 'mega') kept.forEach((p, i) => { p.order = i; });
    const order: Record<SquadPlayer['real'], number> = { kept: 0, released: 1, traded: 2, left: 3 };
    list.sort((a, b) => order[a.real] - order[b.real] || (a.order ?? 0) - (b.order ?? 0) || b.salaryLakh - a.salaryLakh || a.name.localeCompare(b.name));
    const sq: TeamSquad = { fromSeason: from.season, capLakh: 0, players: list };
    const probe = { retention: { rules, teams: { [t.id]: sq } } } as unknown as SeasonData;
    const realCost = pickCosts(probe, t.id, kept.map(p => p.id)).reduce((a, b) => a + b, 0);
    sq.capLakh = t.purseLakh + realCost;
    teams[t.id] = sq;
    players += list.length;
  }
  estimated += est;

  const caps = Object.entries(teams).map(([id, t]) => `${id} ₹${(t.capLakh / 100).toFixed(2)} Cr`).join(', ');
  const notes = [
    ...(R?.notes ?? (s.type === 'mini' ? [`${y} retentions (mini auction): a kept player stays on his contract salary, which comes off the cap; no limit but the squad rules.`] : [])),
    `Retention round squads: each franchise’s ${y - 1} squad${y === 2018 ? ' (Chennai and Rajasthan: their 2015 squads, back from suspension)' : ''} at the end of the ${y - 1} auction, with that auction’s prices and retained players’ contracts (auction ledger; Wikipedia personnel lists).`,
    `Each team’s working cap is its real purse plus what its real retentions cost under these rules, so keeping the real players gives the real purse: ${caps}.${rules.capLakh ? ` The official cap was ₹${rules.capLakh / 100} Cr.` : ' Our sources give no official cap for this season.'}`,
    ...(est ? [`Retention round gaps: ${est} of ${players} contract salaries are not in our sources and are set at the minimum price; ${guessed} capped/uncapped statuses are guessed from salary.`] : guessed ? [`Retention round gaps: ${guessed} capped/uncapped statuses are guessed from salary.`] : []),
    ...(dated ? [`Retention round statuses: ${dated} come from the date of the player’s first international (Wikipedia, or Cricsheet scorecards), each with its source in scripts/data/status.ts.`] : []),
    ...(newTeams.length ? [`New this season, with no squad to retain from: ${newTeams.join(', ')} (they keep their real picks).`] : []),
    'Players traded before the auction show on their old team but can only be kept by the team that traded for them; players not in this auction at all (retired, injured or unlisted) cannot be released into it. Ages are not in our sources, so the AI’s own retention choices go on rating, role and salary.',
  ];
  writeFileSync(join(OUT, String(y), 'squads.json'), JSON.stringify({ season: y, teams }, null, 1) + '\n');
  const sf = s.seasonFile;
  const prevNotes = (sf.sources.notes ?? []).filter(n => !/^(\d{4} retentions|Retention round|Each team’s working cap|New this season, with no squad|Players traded before the auction show)/.test(n) && !/^Wikipedia lists Rajasthan/.test(n));
  sf.retention = rules;
  sf.sources = { ...sf.sources, retentions: R?.source ?? MINI_CAP[y]?.source ?? sf.sources.retentions ?? 'Auction ledger (retained and traded players with prices)', notes: [...prevNotes, ...notes] };
  if (!R && !MINI_CAP[y] && sf.sources.retentions === undefined) delete sf.sources.retentions;
  writeFileSync(join(OUT, String(y), 'season.json'), JSON.stringify(sf, null, 2) + '\n');
  addToBundle(y);
  summary.push(`${y}: ${Object.keys(teams).length} squads, ${players} players, ${est} salaries estimated, ${guessed} statuses guessed`);
}
console.log(summary.join('\n'));

function addToBundle(y: number) {
  const bundle = join(OUT, String(y), 'bundle.ts');
  const b = readFileSync(bundle, 'utf8');
  if (!b.includes('squads')) writeFileSync(bundle, b.replace("import stats from './stats.json';", "import stats from './stats.json';\nimport squads from './squads.json';").replace('{ season, teams, pool, results, sim, stats }', '{ season, teams, pool, results, sim, stats, squads }'));
}
console.log(`ledger rows with no player: ${ledgerMissed}; contracts estimated across all books: ${estimated}`);
