// Players' dates of birth, from Wikidata (CC0): npm run data:born -- <sources-dir>
//
// Nobody is looked up by name. data/players/cricsheet.json (written by `npm run data:ratings`) says which Cricsheet
// person each player's record belongs to, Cricsheet's register (t20/people.csv, https://cricsheet.org/register/)
// gives that person's ESPNcricinfo id, and Wikidata lists items by it (P2697). Players with no T20 record have no
// Cricsheet id here and get no date: nothing in the ratings would read it.
//
// A date counts only if the item is a cricketer's with our ESPNcricinfo id on it (born-rules.ts accept), Wikidata has
// it to the day, the player's English Wikipedia article doesn't give another (about one item in twenty has a wrong
// date) and the item's name isn't clearly someone else's (people.ts clash). Where an item has several, the
// preferred one; if they disagree with none preferred, none. No date beats a wrong one.
// data/players/born-overrides.json holds dates checked by hand, which win. Any other date that makes a player
// younger than 14 or older than 40 at his first T20, or 46 or more at his last auction, fails the run and nothing
// is written: find out what's wrong (the item's date, or whose record he has: people.ts), then override or pin him.
//
// Output, data/players/born.json: `players` (our ids), and `others`, the archive's other regulars by Cricsheet id,
// who are only used to measure how players age (scripts/fit-age.ts). And data/players/wikidata.json, our id → his
// Wikidata item, which photos.ts reads.
//
// Wikimedia limits anonymous clients: one request at a time, waiting as long as it asks. Answers are cached in
// .cache/born, so a rerun only asks for what's missing.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { accept, articleDate, best, bornOf, type BornEntry, type Entity, implausible, type OverridesFile } from './born-rules';
import { clash } from './people';
import { readCsv } from './sources';
import { COMPS, readT20 } from './t20';

const SRC = process.argv[2];
if (!SRC) throw new Error('usage: npm run data:born -- <sources-dir>');
const ROOT = join(import.meta.dirname, '../..'), DATA = join(ROOT, 'data'), CACHE = join(ROOT, '.cache/born');
mkdirSync(CACHE, { recursive: true });
const read = <T,>(p: string): T => JSON.parse(readFileSync(join(DATA, p), 'utf8')) as T;
const UA = 'cricket-born-dates/1.0 (data script; one request at a time) node/22';
/** Others in the archive with this many T20s are looked up too. */
const REGULAR = 50;
/** Cricinfo ids per search: a search is limited to 300 characters. */
const PER_SEARCH = 18;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let last = 0, asked = 0;
async function api(params: Record<string, string>, host = 'www.wikidata.org'): Promise<Record<string, unknown>> {
  const url = `https://${host}/w/api.php?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`;
  const file = join(CACHE, createHash('sha1').update(url).digest('hex'));
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  for (let attempt = 0; attempt < 12; attempt++) {
    await sleep(Math.max(0, last + 1500 - Date.now()));
    const res = await fetch(url, { headers: { 'User-Agent': UA } }).catch(e => e as Error);
    last = Date.now(); asked++;
    if (!(res instanceof Error) && res.ok) {
      const body = JSON.parse(await res.text()) as Record<string, unknown>;
      if (!body.error) { writeFileSync(file, JSON.stringify(body)); return body; }
    }
    const wait = res instanceof Error ? 0 : Number(res.headers.get('retry-after')) || 0;
    await sleep(Math.min(120_000, Math.max(wait * 1000 + 500, 3000 * 1.6 ** attempt)));
  }
  throw new Error(`Wikimedia kept refusing: ${url}`);
}
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

// who to look up
const ours = read<Record<string, string>>('players/cricsheet.json');
const people = new Map(readCsv(join(SRC, 't20', 'people.csv')).map(r => [r.identifier!, r]));
const t20 = readT20(join(SRC, 't20'));
const mine = new Set(Object.values(ours));
const others = [...t20.people].filter(([id, l]) => !mine.has(id) && l.length >= REGULAR).map(([id]) => id);
const infoIds = (id: string) => ['key_cricinfo', 'key_cricinfo_2', 'key_cricinfo_3'].map(k => people.get(id)?.[k]).filter((x): x is string => !!x);
const want = new Map<string, string>(); // Cricinfo id → Cricsheet id
for (const id of [...mine, ...others]) for (const c of infoIds(id)) want.set(c, id);

// items by Cricinfo id: ids.json has each one looked up before and what was found, so a rerun asks only about new ones
const cached = <T,>(f: string): T | null => (existsSync(join(CACHE, f)) ? JSON.parse(readFileSync(join(CACHE, f), 'utf8')) as T : null);
const known = cached<Record<string, string[]>>('ids.json') ?? {};
const fresh = [...want.keys()].filter(c => !known[c]), hits = new Set<string>();
const searches = chunks(fresh, PER_SEARCH);
for (const [i, ids] of searches.entries()) {
  const r = await api({ action: 'query', list: 'search', srlimit: '50', srprop: '', srsearch: `haswbstatement:${ids.map(x => `P2697=${x}`).join('|')}` });
  for (const h of (r.query as { search: { title: string }[] }).search) hits.add(h.title);
  if (i % 20 === 19) console.log(`  searched ${i + 1} of ${searches.length}, ${hits.size} items`);
}
const items = new Map<string, Entity>();
const qids = [...new Set([...hits, ...[...want.keys()].flatMap(c => known[c] ?? [])])];
for (const q of qids) { const e = cached<Entity>(`${q}.json`); if (e) items.set(q, e); }
for (const ids of chunks(qids.filter(q => !items.has(q)), 50)) {
  const r = await api({ action: 'wbgetentities', ids: ids.join('|'), props: 'claims|labels|aliases', languages: 'en|mul' });
  for (const e of Object.values(r.entities as Record<string, Entity>)) { items.set(e.id, e); writeFileSync(join(CACHE, `${e.id}.json`), JSON.stringify(e)); }
}
for (const c of fresh) known[c] = [];
for (const q of hits) for (const v of best(items.get(q)?.claims?.P2697)) if (known[String(v)] && fresh.includes(String(v))) known[String(v)]!.push(q);
writeFileSync(join(CACHE, 'ids.json'), JSON.stringify(known));
// what their English Wikipedia articles say, to check the items' dates against: null for no article, or none with a date
const wiki = cached<Record<string, string | null>>('wikipedia.json') ?? {};
for (const ids of chunks([...items.keys()].filter(q => wiki[q] === undefined), 50)) {
  const r = await api({ action: 'wbgetentities', ids: ids.join('|'), props: 'sitelinks', sitefilter: 'enwiki' });
  const of = new Map(Object.values(r.entities as Record<string, Entity>).flatMap(e => (e.sitelinks?.enwiki ? [[e.sitelinks.enwiki.title, e.id] as const] : [])));
  for (const q of ids) wiki[q] = null;
  if (of.size) {
    const a = await api({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', rvsection: '0', titles: [...of.keys()].join('|') }, 'en.wikipedia.org');
    for (const p of (a.query as { pages: { title: string; revisions?: { slots: { main: { content: string } } }[] }[] }).pages) if (of.has(p.title) && p.revisions) wiki[of.get(p.title)!] = articleDate(p.revisions[0]!.slots.main.content);
  }
  writeFileSync(join(CACHE, 'wikipedia.json'), JSON.stringify(wiki));
}
console.log(`${asked} requests, ${items.size} items, ${[...items.keys()].filter(q => wiki[q]).length} with a date in their Wikipedia article`);

// names, and the auction date of the last season he's listed in (in the pool, or kept by a team)
const seen = new Map<string, { name: string; last?: string }>();
for (const y of read<{ season: number }[]>('seasons/index.json').map(s => s.season).sort((a, b) => a - b)) {
  const date = read<{ auctionDate: string }>(`seasons/${y}/season.json`).auctionDate;
  if (existsSync(join(DATA, `seasons/${y}/squads.json`))) for (const t of Object.values(read<{ teams: Record<string, { players: { id: string; name: string }[] }> }>(`seasons/${y}/squads.json`).teams)) for (const p of t.players) if (!seen.has(p.id)) seen.set(p.id, { name: p.name });
  const listed = [...read<{ id: string; name: string }[]>(`seasons/${y}/pool.json`), ...read<{ retained: { id: string; name: string }[] }[]>(`seasons/${y}/teams.json`).flatMap(t => t.retained)];
  for (const p of listed) seen.set(p.id, { name: p.name, last: date });
}

interface Hit { born: string; qid: string; names: string[] }
const found = new Map<string, Hit[]>(); // by Cricsheet id
for (const e of items.values()) {
  const born = bornOf(e);
  if (!born) continue;
  const names = [...Object.values(e.labels ?? {}).map(l => l.value), ...Object.values(e.aliases ?? {}).flat().map(a => a.value)];
  for (const id of new Set(best(e.claims?.P2697).map(v => want.get(String(v))))) if (id && accept(e, infoIds(id))) found.set(id, [...(found.get(id) ?? []), { born, qid: e.id, names }]);
}
const oneDate = (hits: Hit[]) => new Set(hits.map(h => h.born)).size === 1;
const firstT20 = (cs: string) => t20.people.get(cs)!.reduce((d, l) => (l.date < d ? l.date : d), '9999');

const overrides = read<OverridesFile>('players/born-overrides.json').players;
for (const id of Object.keys(overrides)) if (!ours[id]) throw new Error(`born-overrides.json: no player ${id} with a T20 record`);
const out: Record<string, BornEntry> = {}, dropped: string[] = [], none: string[] = [], wrong: string[] = [], disagree: string[] = [];
for (const [id, cs] of Object.entries(ours)) {
  const s = seen.get(id), t = firstT20(cs), hits = found.get(cs) ?? [], o = overrides[id];
  if (!s) continue;
  if (o) { out[id] = { born: o.born, t20: t, source: o.source }; continue; }
  if (!hits.length) { none.push(s.name); continue; }
  const h = hits[0]!;
  if (!oneDate(hits)) { dropped.push(`${s.name}: items disagree (${hits.map(x => `${x.qid} ${x.born}`).join(', ')})`); continue; }
  if (clash(s.name, h.names)) { dropped.push(`${s.name}: ${h.qid} is ${h.names.join(' / ')}`); continue; }
  if (wiki[h.qid] && wiki[h.qid] !== h.born) { disagree.push(`${id}: ${h.qid} ${h.born}, Wikipedia ${wiki[h.qid]}`); continue; }
  const bad = implausible(h.born, t, s.last);
  if (bad) wrong.push(`${id}: born ${h.born} (${h.qid}), ${bad}`);
  out[id] = { born: h.born, t20: t, qid: h.qid };
}
const rest: Record<string, string> = {};
let differ = 0;
for (const id of others.sort()) {
  const hits = found.get(id) ?? [];
  if (!oneDate(hits)) continue;
  if (hits.some(h => wiki[h.qid] && wiki[h.qid] !== h.born)) { differ++; continue; }
  const bad = implausible(hits[0]!.born, firstT20(id));
  if (bad) dropped.push(`${hits[0]!.names[0]} (${id}, not ours): born ${hits[0]!.born}, ${bad}`); else rest[id] = hits[0]!.born;
}
// whose Wikidata item is whose, for the photos (photos.ts): the one cricketer's item with his ESPNcricinfo id
const itemOf = new Map<string, Set<string>>();
for (const e of items.values()) for (const id of new Set(best(e.claims?.P2697).map(v => want.get(String(v))))) if (id && accept(e, infoIds(id))) itemOf.set(id, (itemOf.get(id) ?? new Set()).add(e.id));
const qidOf = Object.fromEntries(Object.entries(ours).flatMap(([id, cs]) => { const q = [...(itemOf.get(cs) ?? [])]; return q.length === 1 ? [[id, q[0]!]] : []; }));

if (wrong.length) {
  console.error(`born.json not written. ${wrong.length} dates of birth can't be right:\n  ${wrong.join('\n  ')}\nCheck each by hand: a date in data/players/born-overrides.json with its source, or a pin in people.ts if he has another man's record.`);
  process.exit(1);
}

writeFileSync(join(DATA, 'players/born.json'), `${JSON.stringify({
  about: 'Dates of birth (YYYY-MM-DD) from Wikidata, property P569, from items of cricketers with the same ESPNcricinfo player id (P2697) as ours. players: our ids, with the Wikidata item each date is from (or, for the ones in born-overrides.json, the source it was checked on) and t20, the date of his first T20 in the Cricsheet files. others: other regulars in the T20 archive, by Cricsheet id, used only to measure ageing. Written by npm run data:born (scripts/data/born.ts).',
  source: 'https://www.wikidata.org', license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', fetched: new Date().toISOString().slice(0, 10),
  players: Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1))), others: rest,
}, null, 1)}\n`);
writeFileSync(join(DATA, 'players/wikidata.json'), `${JSON.stringify(qidOf, null, 1)}\n`);
console.log(`${Object.keys(out).length} of ${Object.keys(ours).length} players with a T20 record have a date of birth; ${Object.keys(rest).length} of ${others.length} others in ${COMPS.length} competitions`);
console.log(`dropped ${dropped.length}:\n  ${dropped.join('\n  ')}`);
console.log(`no age, because Wikidata and Wikipedia disagree, ${disagree.length} (check them and add them to born-overrides.json), and ${differ} of the others:\n  ${disagree.join('\n  ')}`);
console.log(`not on Wikidata, or no date to the day: ${none.length}`);
