// Players' dates of birth, from Wikidata (CC0): npm run data:born -- <sources-dir>
//
// Nobody is looked up by name. data/players/cricsheet.json (written by `npm run data:ratings`) says which Cricsheet
// person each player's record belongs to, Cricsheet's register (t20/people.csv, https://cricsheet.org/register/)
// gives that person's ESPNcricinfo id, and Wikidata lists items by it (P2697). Players with no T20 record have no
// Cricsheet id here and get no date: nothing in the ratings would read it.
//
// A date counts only if Wikidata has it to the day, the item's name isn't clearly someone else's (people.ts clash)
// and he'd have been 14 to 55 in the seasons we have him in. Where an item has several, the preferred one; if they
// disagree with none preferred, none.
//
// Output, data/players/born.json: `players` (our ids), and `others`, the archive's other regulars by Cricsheet id,
// who are only used to measure how players age (scripts/fit-age.ts).
//
// Wikimedia limits anonymous clients: one request at a time, waiting as long as it asks. Answers are cached in
// .cache/born, so a rerun only asks for what's missing.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
async function api(params: Record<string, string>): Promise<Record<string, unknown>> {
  const url = `https://www.wikidata.org/w/api.php?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`;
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
  throw new Error(`Wikidata kept refusing: ${url}`);
}
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

interface Claim { rank: string; mainsnak: { datavalue?: { value: unknown } } }
interface Entity { id: string; labels?: Record<string, { value: string }>; aliases?: Record<string, { value: string }[]>; claims?: Record<string, Claim[]> }
const best = (cs: Claim[] | undefined) => { const xs = (cs ?? []).filter(c => c.rank !== 'deprecated' && c.mainsnak.datavalue), p = xs.filter(c => c.rank === 'preferred'); return p.length ? p : xs; };
/** His date of birth to the day, if the item has just one. */
function bornOf(e: Entity): string | null {
  const days = new Set(best(e.claims?.P569).map(c => c.mainsnak.datavalue!.value as { time: string; precision: number }).filter(v => v.precision >= 11).map(v => v.time.slice(1, 11)));
  return days.size === 1 ? [...days][0]! : null;
}

// who to look up
const ours = read<Record<string, string>>('players/cricsheet.json');
const people = new Map(readCsv(join(SRC, 't20', 'people.csv')).map(r => [r.identifier!, r]));
const t20 = readT20(join(SRC, 't20'));
const mine = new Set(Object.values(ours));
const others = [...t20.people].filter(([id, l]) => !mine.has(id) && l.length >= REGULAR).map(([id]) => id);
const infoIds = (id: string) => ['key_cricinfo', 'key_cricinfo_2', 'key_cricinfo_3'].map(k => people.get(id)?.[k]).filter((x): x is string => !!x);
const want = new Map<string, string>(); // Cricinfo id → Cricsheet id
for (const id of [...mine, ...others]) for (const c of infoIds(id)) want.set(c, id);

// items by Cricinfo id
const qids = new Set<string>();
const searches = chunks([...want.keys()], PER_SEARCH);
for (const [i, ids] of searches.entries()) {
  const r = await api({ action: 'query', list: 'search', srlimit: '50', srprop: '', srsearch: `haswbstatement:${ids.map(x => `P2697=${x}`).join('|')}` });
  for (const h of (r.query as { search: { title: string }[] }).search) qids.add(h.title);
  if (i % 20 === 19) console.log(`  searched ${i + 1} of ${searches.length}, ${qids.size} items`);
}
const items = new Map<string, Entity>();
for (const ids of chunks([...qids], 50)) {
  const r = await api({ action: 'wbgetentities', ids: ids.join('|'), props: 'claims|labels|aliases', languages: 'en|mul' });
  for (const e of Object.values(r.entities as Record<string, Entity>)) items.set(e.id, e);
}
console.log(`${asked} requests, ${items.size} items`);

// first and last seasons we have him in, and names
const seen = new Map<string, { name: string; from: number; to: number }>();
const note = (id: string, name: string, y: number) => { const s = seen.get(id); if (s) { s.from = Math.min(s.from, y); s.to = Math.max(s.to, y); } else seen.set(id, { name, from: y, to: y }); };
for (const { season: y } of read<{ season: number }[]>('seasons/index.json')) {
  for (const p of read<{ id: string; name: string }[]>(`seasons/${y}/pool.json`)) note(p.id, p.name, y);
  for (const t of read<{ retained: { id: string; name: string }[] }[]>(`seasons/${y}/teams.json`)) for (const p of t.retained) note(p.id, p.name, y);
  if (existsSync(join(DATA, `seasons/${y}/squads.json`))) for (const t of Object.values(read<{ teams: Record<string, { players: { id: string; name: string }[] }> }>(`seasons/${y}/squads.json`).teams)) for (const p of t.players) note(p.id, p.name, y);
}

const found = new Map<string, { born: string; qid: string; names: string[] }[]>(); // by Cricsheet id
const dated = (e: Entity) => { const born = bornOf(e); return born ? { born, qid: e.id, names: [...Object.values(e.labels ?? {}).map(l => l.value), ...Object.values(e.aliases ?? {}).flat().map(a => a.value)] } : null; };
for (const e of items.values()) {
  const d = dated(e);
  if (d) for (const c of best(e.claims?.P2697)) { const id = want.get(String(c.mainsnak.datavalue!.value)); if (id && !found.get(id)?.some(x => x.qid === d.qid)) found.set(id, [...(found.get(id) ?? []), d]); }
}
const age = (born: string, y: number) => y - Number(born.slice(0, 4));
const out: Record<string, { born: string; qid: string }> = {}, dropped: string[] = [], none: string[] = [];
const take = (id: string, hits: { born: string; qid: string; names: string[] }[]) => {
  const s = seen.get(id);
  if (!s) return;
  if (new Set(hits.map(h => h.born)).size !== 1) { (hits.length ? dropped : none).push(hits.length ? `${s.name}: items disagree (${hits.map(h => `${h.qid} ${h.born}`).join(', ')})` : s.name); return; }
  const h = hits[0]!;
  if (age(h.born, s.from) < 14 || age(h.born, s.to) > 55) dropped.push(`${s.name}: born ${h.born}?`);
  else if (clash(s.name, h.names)) dropped.push(`${s.name}: ${h.qid} is ${h.names.join(' / ')}`);
  else out[id] = { born: h.born, qid: h.qid };
};
for (const [id, cs] of Object.entries(ours)) take(id, found.get(cs) ?? []);
const rest = Object.fromEntries(others.flatMap(id => { const h = found.get(id); return h && new Set(h.map(x => x.born)).size === 1 ? [[id, h[0]!.born]] : []; }).sort());

writeFileSync(join(DATA, 'players/born.json'), `${JSON.stringify({
  about: 'Dates of birth (YYYY-MM-DD) from Wikidata, property P569, found by ESPNcricinfo player id (P2697). players: our ids, with the Wikidata item each date is from. others: other regulars in the T20 archive, by Cricsheet id, used only to measure ageing. Written by npm run data:born (scripts/data/born.ts).',
  source: 'https://www.wikidata.org', license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', fetched: new Date().toISOString().slice(0, 10),
  players: Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1))), others: rest,
}, null, 1)}\n`);
console.log(`${Object.keys(out).length} of ${Object.keys(ours).length} players with a T20 record have a date of birth; ${Object.keys(rest).length} of ${others.length} others in ${COMPS.length} competitions`);
console.log(`dropped ${dropped.length}:\n  ${dropped.join('\n  ')}`);
console.log(`not on Wikidata, or no date to the day: ${none.length}`);
