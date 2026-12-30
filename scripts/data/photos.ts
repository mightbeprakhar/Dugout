// Finds freely licensed photos of the players, several each where we can, with the date each was taken.
//
// 1. Who: data/players/wikidata.json gives each player's Wikidata item, matched by his ESPNcricinfo id, and the
//    item his names and his Commons category.
// 2. Files: everything in his Commons category and its sub-categories, a search of Commons for his full name, the
//    files in his Wikipedia article and his item's image; then Openverse (Flickr) for players still without one.
// 3. Which are his: photo-rules.ts. The file is in his category, or its title or description names him in a
//    cricket context; never one that could be another player's, and only under a free licence.
// 4. Faces: face-api's detector (it finds faces, it doesn't recognise anyone) runs in headless Chromium. A photo
//    must show exactly one face, big enough to crop a 4:5 head and shoulders around.
//
// Output: public/players/<id>/<year>.webp (at most 25 KB; one photo a year), data/photos/manifest.json (author, licence,
// source, date and why it's his, for every photo) and data/photos/index.json (the dates only, bundled with the game).
// A photo that's in the manifest stays until it's rejected, so a run only adds. data/photos/rejected.json lists the
// files never to use again (the Reject button on /credits/review writes it).
//
// Wikimedia limits anonymous clients: one request at a time, waiting as long as it asks, and every answer is kept in
// .cache/photos, so a run that's stopped carries on where it was. Openverse allows an anonymous client 10 searches a
// day; OPENVERSE_CLIENT_ID and OPENVERSE_CLIENT_SECRET (from its API) raise that.
//
// Usage: npm run data:photos -- [--only id,id] [--find] [--prune] [--refresh] [--offline] [--gap ms] [--openverse N]
//   --find: stop after listing the candidates; --prune: no network, only drop rejected (and switched-off NC) photos;
//   --openverse N: at most N searches (0 = none)
// data/photos/overrides.json fixes the rest: { "<id>": { "skip": true } | { "qid": "Q..." } | { "files": ["File:..."] } }
//   (files: his for certain, whatever the rules say of the title; say why in "why")

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { OWN, manifestFiles, type Permission } from '../../src/lib/photoStore';
import { FREE, NON_COMMERCIAL, cricketContext, fullNames, itemFor, photoKey, plain, spread, taken, whose, type Cricketer, type FileInfo, type Person } from './photo-rules';

const ROOT = join(import.meta.dirname, '..', '..');
const SEASONS = join(ROOT, 'data', 'seasons');
const OUT_IMG = join(ROOT, 'public', 'players');
const OUT_DATA = join(ROOT, 'data', 'photos');
const CACHE = join(ROOT, '.cache', 'photos');
const UA = 'cricket-photo-credits/1.0 (freely licensed photos; one request at a time) node/22';
const W = 300, H = 375; // 4:5 head and shoulders
const MAX_BYTES = 25_000;
/** Photos kept per player, and files tried for one year before giving up on it. */
const PER_PLAYER = 6, TRIES = 3;

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const ONLY = flag('--only')?.split(',');
const REFRESH = args.includes('--refresh');
const OFFLINE = args.includes('--offline');
/** Pause between image downloads (ms). The image server blocks bursts from busy shared addresses; a quiet one can go faster. */
const IMAGE_GAP = Number(flag('--gap') ?? 8000);
const OPENVERSE = Number(flag('--openverse') ?? 10);
const UNTIL = Date.now() + Number(flag('--minutes') ?? 1e6) * 60_000; // stops in time to write down what it has
const late = () => Date.now() > UNTIL;

type Player = { id: string; name: string; country: string; notable?: boolean; /** First and last season we have him in. */ seasons: [number, number] };
type Override = { qid?: string; files?: string[]; skip?: boolean; why?: string };
export interface Photo {
  year: number;
  /** As precise as we know: 2009, 2009-01 or 2009-01-25. */
  date: string;
  /** Nothing says when it was taken: this is the day it was uploaded. */
  guess?: true;
  /** Non-commercial licence: data/photos/config.json switches these off. */
  nc?: true;
  file: string;
  artist: string;
  license: string;
  licenseUrl?: string;
  source?: string;
  /** Why it's him: in his Commons category, on his Wikidata item, named in the title or description, checked by hand (overrides.json), or added on the review page by somebody with permission to use it. */
  by: 'category' | 'item' | 'name' | 'hand' | 'own';
  /** Cropped before the one-face rule: the next run fetches the original and checks it. */
  unchecked?: true;
}
type Manifest = Record<string, { name: string; photos: Photo[] }>;
interface Candidate extends FileInfo { thumb: string; artist: string; license: string; licenseUrl?: string; source: string; date: string; guess?: true; nc?: true; by: Photo['by'] }

/** Country unknown, but not India. */
const OVERSEAS = '?';

function players(): Player[] {
  const all = new Map<string, Player>();
  const years = readdirSync(SEASONS).filter(d => /^\d{4}$/.test(d)).sort().reverse();
  const read = <T,>(y: string, f: string) => JSON.parse(readFileSync(join(SEASONS, y, f), 'utf8')) as T;
  for (const y of years) {
    for (const p of read<(Player & { status?: string })[]>(y, 'pool.json')) {
      if (!p.name) continue;
      const q = all.get(p.id);
      if (q) q.seasons[0] = +y; // newest season first
      if (!q) all.set(p.id, { id: p.id, name: p.name, country: p.country ?? OVERSEAS, notable: p.status === 'capped', seasons: [+y, +y] });
      else { if (q.country === OVERSEAS && p.country) q.country = p.country; if (p.status === 'capped') q.notable = true; }
    }
    // Retained players carry no country, only whether they're overseas; being retained makes them notable.
    for (const p of read<{ retained: (Player & { overseas?: boolean })[] }[]>(y, 'teams.json').flatMap(t => t.retained)) {
      const q = all.get(p.id);
      if (q) { q.notable = true; q.seasons[0] = +y; }
      else if (p.name) all.set(p.id, { id: p.id, name: p.name, country: p.overseas ? OVERSEAS : 'India', notable: true, seasons: [+y, +y] });
    }
  }
  // Base price of a crore or more (pre-auction: never the sale price, which would give big buys a photo).
  for (const y of years) for (const p of read<{ id: string; basePriceLakh: number }[]>(y, 'pool.json')) {
    const q = all.get(p.id);
    if (q && p.basePriceLakh >= 100) q.notable = true;
  }
  return [...all.values()].sort((a, b) => a.id.localeCompare(b.id));
}

// ---------- polite http with a disk cache ----------

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const readJson = <T,>(f: string, or: T): T => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as T : or);
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const lastCall = new Map<string, number>();
let requests = 0;
class Gone extends Error {}
const cacheFile = (url: string) => join(CACHE, createHash('sha1').update(url).digest('hex'));
async function get(url: string, { json = true, gap = 3000, patience = 40, headers = {} as Record<string, string> } = {}): Promise<Buffer> {
  const file = cacheFile(url);
  if (!REFRESH && existsSync(file)) return readFileSync(file);
  if (OFFLINE) throw new Gone(`not cached (offline): ${url}`);
  const host = new URL(url).host;
  for (let attempt = 0; ; attempt++) {
    const wait = (lastCall.get(host) ?? 0) + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall.set(host, Date.now());
    requests++;
    const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers } }).catch(e => e as Error);
    let why = '', retryAfter = 0;
    if (res instanceof Error) why = res.message;
    else {
      const buf = Buffer.from(await res.arrayBuffer());
      if (res.ok && (!json || buf[0] === 0x7b /* { */)) {
        const err = json ? JSON.parse(buf.toString('utf8')).error : null;
        if (!err) { writeFileSync(file, buf); return buf; }
        why = String(err.code);
        if (!['maxlag', 'ratelimited', 'cirrussearch-too-busy-error', 'cirrussearch-too-busy'].includes(why)) throw new Gone(`${why}: ${err.info ?? ''} ${url}`);
      } else if ([400, 401, 403, 404, 410, 414].includes(res.status)) throw new Gone(`${res.status} ${url}`);
      else why = String(res.status);
      retryAfter = Number(res.headers.get('retry-after')) || 0;
    }
    if (attempt % 5 === 4) log(`waiting for ${host}: ${why}, asked ${attempt + 1} times`);
    if (attempt >= patience) throw new Error(`gave up: ${why} ${url}`);
    // as long as it asks, and a little longer each time it keeps refusing
    await sleep(Math.max(retryAfter * 1000 + 1000, Math.min(60_000, 5000 * (attempt + 1))));
  }
}
const api = async (host: string, params: Record<string, string>) =>
  JSON.parse((await get(`https://${host}/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', ...params })}`)).toString('utf8'));
const COMMONS = 'commons.wikimedia.org';
const log = (s: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${s} (${requests} requests)`);

// ---------- who ----------

type Entity = { id: string; labels?: { en?: { value: string } }; aliases?: { en?: { value: string }[] }; claims?: Record<string, { mainsnak: { datavalue?: { value: unknown } } }[]>; sitelinks?: Record<string, { title: string }> };
const claimStr = (e: Entity, p: string) => (e.claims?.[p] ?? []).map(c => c.mainsnak.datavalue?.value).filter((v): v is string => typeof v === 'string');

interface Who extends Person { player: Player; born?: string; article?: string; image?: string }

/** Every male cricketer on Wikidata who goes by one of these names, pictured or not (a namesake makes it a guess), by plain name. */
async function cricketersNamed(names: string[]): Promise<Map<string, Cricketer[]>> {
  const found = new Map<string, Cricketer>(); // item and the name it matched
  for (const batch of chunks([...new Set(names)].sort(), 60)) {
    const query = `SELECT ?i ?name ?born ?country ?espn WHERE {
      VALUES ?name { ${batch.map(n => `${JSON.stringify(n)}@en`).join(' ')} }
      ?i rdfs:label|skos:altLabel ?name; wdt:P106 wd:Q12299841.
      FILTER NOT EXISTS { ?i wdt:P21 wd:Q6581072 }
      OPTIONAL { ?i wdt:P569 ?born } OPTIONAL { ?i wdt:P2697 ?espn } OPTIONAL { ?i wdt:P27 ?c. ?c rdfs:label ?country. FILTER(LANG(?country) = "en") } }`;
    const r = JSON.parse((await get(`https://query.wikidata.org/sparql?${new URLSearchParams({ query, format: 'json' })}`, { patience: 8 })).toString('utf8')) as { results: { bindings: Record<string, { value: string }>[] } };
    for (const b of r.results.bindings) {
      const qid = b.i!.value.split('/').pop()!, key = `${qid} ${b.name!.value}`, had = found.get(key);
      const countries = new Set([...(had?.country?.split('; ') ?? []), ...(b.country ? [b.country.value] : [])]);
      found.set(key, { qid, name: b.name!.value, country: [...countries].join('; ') || undefined, born: had?.born ?? b.born?.value.slice(0, 10), espn: had?.espn ?? b.espn?.value });
    }
  }
  const out = new Map<string, Cricketer[]>();
  for (const c of found.values()) for (const n of fullNames([c.name])) out.set(n, [...(out.get(n) ?? []), c]);
  log(`${names.length} players with no item of their own: ${new Set([...found.values()].map(c => c.qid)).size} cricketers go by their names`);
  return out;
}

async function everyone(list: Player[], overrides: Record<string, Override>): Promise<Who[]> {
  const qids = readJson<Record<string, string>>(join(ROOT, 'data/players/wikidata.json'), {});
  const born = readJson<{ players: Record<string, { born: string }> }>(join(ROOT, 'data/players/born.json'), { players: {} }).players;
  const linked = readJson<Record<string, string>>(join(ROOT, 'data/players/cricsheet.json'), {});
  // no item by his ESPNcricinfo id: the only cricketer of his name, if the country fits
  const byName: Record<string, Cricketer> = {}, rest = list.filter(p => !qids[p.id] && !overrides[p.id]?.qid);
  const cricketers = rest.length ? await cricketersNamed(rest.map(p => p.name)) : new Map<string, Cricketer[]>();
  for (const p of rest) { const c = itemFor({ names: fullNames([p.name]), country: p.country, linked: p.id in linked, seasons: p.seasons }, cricketers); if (c) { byName[p.id] = c; console.log(`  by name: ${p.id} (${p.country}) = ${c.qid} ${c.name}, ${c.country}, ${c.born?.slice(0, 4) ?? '?'}`); } }
  const of = (p: Player) => overrides[p.id]?.qid ?? qids[p.id] ?? byName[p.id]?.qid;
  const items = new Map<string, Entity>();
  for (const batch of chunks([...new Set(list.filter(p => !ONLY || ONLY.includes(p.id)).map(of).filter((q): q is string => !!q))].sort(), 50)) {
    const r = await api('www.wikidata.org', { action: 'wbgetentities', ids: batch.join('|'), props: 'claims|labels|aliases|sitelinks', languages: 'en', sitefilter: 'enwiki|commonswiki' });
    for (const e of Object.values(r.entities ?? {}) as Entity[]) items.set(e.id, e);
  }
  return list.map(player => {
    const e = items.get(of(player) ?? '');
    const link = e?.sitelinks?.commonswiki?.title;
    return {
      player, id: player.id, born: born[player.id]?.born ?? byName[player.id]?.born,
      names: fullNames([player.name, ...(e ? [e.labels?.en?.value ?? '', ...(e.aliases?.en ?? []).map(a => a.value), e.sitelinks?.enwiki?.title ?? ''] : [])]),
      categories: [...new Set([...(e ? claimStr(e, 'P373') : []), ...(link?.startsWith('Category:') ? [link.slice(9)] : [])])],
      article: e?.sitelinks?.enwiki?.title, image: e ? claimStr(e, 'P18')[0] : undefined, qid: e?.id,
    };
  });
}

// ---------- files on Commons ----------

/** Every title a Commons search finds (500 a request). */
async function search(srsearch: string, ns: number, most = 1500): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; offset < most; offset += 500) {
    const r = await api(COMMONS, { list: 'search', srnamespace: String(ns), srlimit: '500', srprop: '', srinfo: '', srsearch, ...(offset ? { sroffset: String(offset) } : {}) });
    out.push(...(r.query?.search ?? []).map((x: { title: string }) => x.title));
    if (!r.continue) break;
  }
  return out;
}
/** Terms joined into as few searches as fit Commons' limit of 300 characters. */
function packed(terms: string[], join: (xs: string[]) => string, most = 290): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  for (const t of terms) {
    if (cur.length && join([...cur, t]).length > most) { out.push(join(cur)); cur = []; }
    cur.push(t);
  }
  if (cur.length) out.push(join(cur));
  return out;
}
const inCategories = (xs: string[]) => `incategory:"${xs.join('|')}"`;
const quoted = (s: string) => `"${s.replace(/["|]/g, ' ')}"`;

const text = (html?: string) => (html ?? '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
type Raw = FileInfo & Pick<Candidate, 'thumb' | 'artist' | 'license' | 'licenseUrl' | 'source' | 'nc'> & { original?: string; uploaded: string };

/** What Commons says of each file: licence, author, description, categories, dates. Files we can't use are left out. */
async function fileInfos(titles: string[]): Promise<Map<string, Raw>> {
  const out = new Map<string, Raw>();
  // an address may be some 8,000 characters long, and fifty long names don't fit in one
  const fits = (xs: string[]): string[][] => (xs.length > 1 && encodeURIComponent(xs.join('|')).length > 6500 ? [...fits(xs.slice(0, xs.length >> 1)), ...fits(xs.slice(xs.length >> 1))] : [xs]);
  const batches = chunks([...new Set(titles)].sort(), 50).flatMap(fits);
  for (const [i, batch] of batches.entries()) {
    const r = await api(COMMONS, { titles: batch.join('|'), prop: 'imageinfo', iiprop: 'url|size|mime|timestamp|extmetadata', iiurlwidth: '960', iiextmetadatalanguage: 'en' });
    for (const pg of r.query?.pages ?? []) {
      const ii = pg.imageinfo?.[0];
      if (!ii || !/image\/(jpeg|png|webp)/.test(ii.mime) || ii.width < 150 || ii.height < 150) continue;
      const m = ii.extmetadata ?? {};
      const license = text(m.LicenseShortName?.value);
      if (!FREE.test(license) || /fair use|non-free/i.test(`${license} ${text(m.UsageTerms?.value)}`)) continue;
      out.set(pg.title, {
        title: pg.title, description: text(m.ImageDescription?.value).slice(0, 1500), categories: String(m.Categories?.value ?? '').split('|').filter(Boolean),
        thumb: String(ii.thumburl ?? ii.url).replace('://thumb.wikimedia.org/', '://upload.wikimedia.org/').replace(/\?.*$/, ''),
        artist: (text(m.Artist?.value) || text(m.Credit?.value) || 'Unknown').slice(0, 160),
        license, licenseUrl: text(m.LicenseUrl?.value) || undefined, source: ii.descriptionurl,
        original: `${m.DateTimeOriginal?.value ?? ''}`.replace(/<[^>]*datetime="([^"]+)"[^>]*>/, ' $1 ').replace(/<[^>]*>/g, ' ').trim(), uploaded: ii.timestamp,
      });
    }
    if (i % 50 === 49) log(`file details: ${i + 1} of ${batches.length} requests`);
  }
  return out;
}

/** Candidates for each player, from Commons. */
async function commons(everybody: Who[]): Promise<{ found: Map<string, Candidate[]>; refused: string[] }> {
  const people = everybody.filter(p => !ONLY || ONLY.includes(p.id)); // ask about these; a file may still be another player's
  const titles = new Set<string>();
  // his category and what's under it ("Dale Steyn in 2010")
  const ofCat = new Map<string, Who>();
  for (const p of people) for (const c of p.categories) ofCat.set(c, p);
  // pages of categories: one request for the sub-categories of fifty, then the files of all of them
  const cats = [...ofCat.keys()].sort();
  for (const batch of chunks(cats, 50)) {
    const subs = await search(inCategories(batch), 14, 500);
    for (const part of chunks(subs, 50)) {
      const r = await api(COMMONS, { titles: part.join('|'), prop: 'categories', cllimit: 'max' });
      for (const pg of r.query?.pages ?? []) {
        const parents = new Set(((pg.categories ?? []) as { title: string }[]).map(c => ofCat.get(c.title.slice(9))).filter((p): p is Who => !!p));
        const sub = pg.title.slice(9) as string;
        const [p] = parents;
        // "Dale Steyn in 2010", not "Sakshi Dhoni" or "Stadiums named after ..."
        if (parents.size === 1 && !ofCat.has(sub) && p!.names.some(n => ` ${plain(sub)} `.includes(` ${n} `)) && !/famil|wife|fans|statue|autograph|video|house|film/i.test(sub)) { p!.categories.push(sub); ofCat.set(sub, p!); }
      }
    }
  }
  log(`${cats.length} players' categories, ${ofCat.size - cats.length} sub-categories`);
  for (const batch of chunks([...ofCat.keys()].sort(), 40)) for (const t of await search(inCategories(batch), 6, 5000)) titles.add(t);
  log(`${titles.size} files in their categories`);
  // the files in his Wikipedia article
  for (const batch of chunks(people.map(p => p.article).filter((a): a is string => !!a).sort(), 50)) {
    let more: Record<string, string> = {};
    do {
      const r = await api('en.wikipedia.org', { titles: batch.join('|'), prop: 'images', imlimit: 'max', ...more });
      for (const pg of r.query?.pages ?? []) for (const f of pg.images ?? []) if (/\.(jpe?g|png|webp)$/i.test(f.title)) titles.add(f.title);
      more = r.continue ?? null;
    } while (more);
  }
  for (const p of people) if (p.image) titles.add(`File:${p.image.replace(/_/g, ' ')}`);
  log(`${titles.size} with their Wikipedia articles' files`);
  // his name anywhere on a Commons file page
  const names = [...new Set(people.map(p => p.player.name.replace(/\(.*?\)/g, '').trim()).filter(n => n.includes(' ')))].sort();
  const queries = packed(names.map(quoted), xs => xs.join(' OR '));
  for (const [i, q] of queries.entries()) {
    for (const t of await search(q, 6)) if (/\.(jpe?g|png|webp)$/i.test(t)) titles.add(t);
    if (i % 10 === 9) log(`name searches: ${i + 1} of ${queries.length}, ${titles.size} files`);
  }

  // files whose structured data says he's in them: which of them, by each file's statement
  const depicts = new Map<string, string[]>();
  const items = people.map(p => p.qid).filter((q): q is string => !!q).sort();
  const pages = new Map<string, string>(); // "M123" → title
  for (const batch of packed(items.map(q => `P180=${q}`), xs => `haswbstatement:${xs.join('|')}`)) {
    const r = await api(COMMONS, { generator: 'search', gsrnamespace: '6', gsrlimit: '500', gsrsearch: `haswbstatement:${batch.replace('haswbstatement:', '')}`, prop: 'info' });
    for (const pg of r.query?.pages ?? []) if (/\.(jpe?g|png|webp)$/i.test(pg.title)) pages.set(`M${pg.pageid}`, pg.title);
  }
  const ours = new Set(items);
  for (const ids of chunks([...pages.keys()].sort(), 50)) {
    const r = await api(COMMONS, { action: 'wbgetentities', ids: ids.join('|'), props: 'claims' });
    for (const e of Object.values(r.entities ?? {}) as { id: string; statements?: Record<string, { mainsnak: { datavalue?: { value: { id: string } } } }[]> }[]) {
      const who = (Array.isArray(e.statements) ? [] : e.statements?.P180 ?? []).map(s => s.mainsnak.datavalue?.value.id).filter((q): q is string => !!q && ours.has(q));
      const t = pages.get(e.id);
      if (t && who.length) { depicts.set(t, who); titles.add(t); }
    }
  }
  log(`${depicts.size} files said to show one of them`);

  const infos = await fileInfos([...titles].filter(t => /\.(jpe?g|png|webp)$/i.test(t)));
  const byId = new Map(people.map(p => [p.id, p]));
  const found = new Map<string, Candidate[]>(), refused: string[] = [];
  for (const g of infos.values()) {
    const f: Raw = depicts.has(g.title) ? { ...g, depicts: depicts.get(g.title) } : g;
    const w = whose(f, everybody);
    if (typeof w === 'string') { if (w !== 'names no player') refused.push(`${f.title}: ${w} | ${f.description.slice(0, 120)}`); continue; }
    const p = byId.get(w.id);
    if (!p) continue;
    const c = candidate(f, w.by, p);
    if (c) found.set(w.id, [...(found.get(w.id) ?? []), c]); else refused.push(`${f.title}: no date that fits ${w.id}`);
  }
  return { found, refused };
}
function candidate(f: Raw, by: Photo['by'], p: Who): Candidate | null {
  const t = taken(f, p.born);
  if (!t) return null;
  const { original: _o, uploaded: _u, ...rest } = f;
  return { ...rest, ...t, by };
}

// ---------- Openverse ----------

const OV = 'https://api.openverse.org/v1';
const LICENCE: Record<string, string> = { cc0: 'CC0', pdm: 'Public domain', by: 'CC BY', 'by-sa': 'CC BY-SA', 'by-nc': 'CC BY-NC', 'by-nc-sa': 'CC BY-NC-SA' };

/** Flickr's freely licensed photos through Openverse, for players still without one. One name a search: it has no "or". */
async function openverse(people: Who[], everybody: Who[]): Promise<{ found: Map<string, Candidate[]>; refused: string[] }> {
  const found = new Map<string, Candidate[]>(), refused: string[] = [];
  if (OPENVERSE <= 0) return { found, refused };
  const headers: Record<string, string> = {};
  const { OPENVERSE_CLIENT_ID: id, OPENVERSE_CLIENT_SECRET: secret } = process.env;
  if (id && secret && !OFFLINE) {
    const r = await fetch(`${OV}/auth_tokens/token/`, { method: 'POST', headers: { 'User-Agent': UA }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: id, client_secret: secret }) });
    if (r.ok) headers.Authorization = `Bearer ${(await r.json() as { access_token: string }).access_token}`; else log(`Openverse sign-in failed: ${r.status}`);
  }
  const byId = new Map(people.map(p => [p.id, p]));
  // notable players first
  const names = [...people].sort((a, b) => Number(!!b.player.notable) - Number(!!a.player.notable) || a.id.localeCompare(b.id)).map(p => p.player.name).filter(n => n.includes(' '));
  const queries = names.map(n => `${quoted(n)} cricket`);
  let asked = 0, results = 0; // what's cached is free: each run gets further down the list
  for (const [i, q] of queries.entries()) {
    let r: { results: Record<string, any>[] }; // eslint-disable-line @typescript-eslint/no-explicit-any
    const url = `${OV}/images/?${new URLSearchParams({ q, license: Object.keys(LICENCE).join(','), source: 'flickr', page_size: '20' })}`;
    if (!existsSync(cacheFile(url)) && ++asked > OPENVERSE) { log(`Openverse: ${i} of ${queries.length} searches done, the rest next time`); break; }
    try { r = JSON.parse((await get(url, { headers, patience: 1 })).toString('utf8')); }
    catch (e) { log(`Openverse stopped after ${i} searches: ${(e as Error).message.slice(0, 80)}`); break; }
    results += r.results.length;
    for (const x of r.results) {
      const license = `${LICENCE[x.license] ?? '?'} ${x.license_version ?? ''}`.trim();
      const nc = NON_COMMERCIAL.test(license);
      if (!nc && !FREE.test(license)) continue;
      const f: Raw = {
        title: `File:${x.title ?? ''}`, tags: true, description: ['cricket', ...((x.tags ?? []) as { name: string }[]).map(t => t.name)].join(', '), // the search asked for cricket, in the page's text if not its tags
        categories: [],
        thumb: `${OV}/images/${x.id}/thumb/?full_size=true`, artist: String(x.creator ?? 'Unknown'), license, licenseUrl: x.license_url, source: x.foreign_landing_url, uploaded: x.indexed_on ?? new Date().toISOString(), ...(nc ? { nc: true as const } : {}),
      };
      const w = whose(f, everybody);
      const p = typeof w === 'string' ? undefined : byId.get(w.id);
      if (typeof w === 'string' || !p) { refused.push(`openverse ${x.foreign_landing_url} "${x.title}": ${typeof w === 'string' ? w : 'has a photo already'}`); continue; }
      const c = candidate(f, 'name', p);
      if (c) found.set(p.id, [...(found.get(p.id) ?? []), { ...c, title: `openverse:${x.id}` }]);
    }
  }
  log(`Openverse: ${results} results, ${[...found.values()].flat().length} photos of ${found.size} players`);
  for (const l of refused.slice(0, 80)) console.log(`  ${l.slice(0, 200)}`);
  return { found, refused };
}

// ---------- crop ----------

type Box = { x: number; y: number; w: number; h: number; score: number };

/**
 * Face detection (face-api's SSD MobileNet, bundled weights) runs in headless Chromium, where it is
 * built to run. One browser for the whole run.
 */
async function faceFinder() {
  const { chromium } = await import('playwright');
  const FA = join(ROOT, 'node_modules', '@vladmandic', 'face-api');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.route('http://models.local/**', r => r.fulfill({ body: readFileSync(join(FA, 'model', new URL(r.request().url()).pathname.slice(1))) }));
  await page.goto('about:blank');
  await page.addScriptTag({ path: join(FA, 'dist', 'face-api.js') });
  await page.evaluate(async () => {
    const fa = (globalThis as unknown as { faceapi: any }).faceapi; // eslint-disable-line @typescript-eslint/no-explicit-any
    await fa.tf.setBackend('webgl').catch(() => fa.tf.setBackend('cpu'));
    await fa.nets.ssdMobilenetv1.loadFromUri('http://models.local/');
  });
  return {
    /** A closer look, for a face too small to find in the whole picture: each part of it on its own. Specks in the crowd don't count as faces. */
    async near(buf: Buffer): Promise<{ faces: Box[]; width: number; height: number }> {
      const whole = await this.faces(buf);
      if (whole.faces.filter(f => f.score >= 0.6).length) return whole;
      const up = await sharp(buf).rotate().toBuffer(), all: Box[] = [];
      const w = Math.round(whole.width / 2), h = Math.round(whole.height / 2);
      for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1]) {
        const left = Math.floor((whole.width - w) * fx), top = Math.floor((whole.height - h) * fy);
        const part = await this.faces(await sharp(up).extract({ left, top, width: w, height: h }).toBuffer());
        for (const f of part.faces) if (f.score >= 0.6) {
          const b = { ...f, x: f.x + left, y: f.y + top };
          const twin = all.findIndex(a => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.4 * Math.min(a.w, b.w) && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.4 * Math.min(a.h, b.h));
          if (twin < 0) all.push(b); else if (b.score > all[twin]!.score) all[twin] = b;
        }
      }
      const most = Math.max(0, ...all.map(f => f.w));
      return { ...whole, faces: all.filter(f => f.w >= most / 3) };
    },
    async faces(buf: Buffer): Promise<{ faces: Box[]; width: number; height: number }> {
      const png = await sharp(buf).rotate().png().toBuffer();
      return page.evaluate(async (src: string) => {
        const fa = (globalThis as unknown as { faceapi: any }).faceapi; // eslint-disable-line @typescript-eslint/no-explicit-any
        const img = new Image();
        img.src = src;
        await img.decode();
        const found = await fa.detectAllFaces(img, new fa.SsdMobilenetv1Options({ minConfidence: 0.5 }));
        return {
          width: img.naturalWidth, height: img.naturalHeight,
          faces: found.map((d: { score: number; box: { x: number; y: number; width: number; height: number } }) => ({ x: d.box.x, y: d.box.y, w: d.box.width, h: d.box.height, score: d.score })),
        };
      }, `data:image/png;base64,${png.toString('base64')}`);
    },
    close: () => browser.close(),
  };
}

const MIN_FACE = 48; // px of face width in the 960px source: the crop is 3 face-widths, so at least ~150px before it's scaled to the card

/** Where to crop: head and shoulders around the only face, or why the photo won't do. */
function frameFor(faces: Box[], width: number, height: number): { left: number; top: number; width: number; height: number } | string {
  const clear = faces.filter(f => f.score >= 0.6).sort((a, b) => b.w - a.w);
  const f = clear[0];
  if (!f) return 'no face';
  if (clear.length > 1) return `${clear.length} faces`;
  if (f.w < MIN_FACE) return `face too small (${Math.round(f.w)}px)`;
  let w = f.w * 3, h = w * H / W;
  if (w > width) { w = width; h = w * H / W; }
  if (h > height) { h = height; w = h * W / H; }
  const left = Math.min(Math.max(0, f.x + f.w / 2 - w / 2), width - w);
  const top = Math.min(Math.max(0, f.y - 0.6 * f.h), height - h);
  return { left: Math.round(left), top: Math.round(top), width: Math.floor(w), height: Math.floor(h) };
}

async function encode(src: Buffer, frame: { left: number; top: number; width: number; height: number }): Promise<Buffer> {
  const img = await sharp(await sharp(src).rotate().toBuffer()).extract(frame).resize(W, H, { fit: 'cover' }).toBuffer();
  for (let q = 76; ; q -= 6) {
    const out = await sharp(img).webp({ quality: q }).toBuffer();
    if (out.length <= MAX_BYTES || q <= 30) return out;
  }
}

// ---------- main ----------

const save = (f: string, x: unknown) => writeFileSync(join(OUT_DATA, f), `${JSON.stringify(x, null, 1)}\n`);
/** The manifest, and the small file the game bundles: { id: [200901, 2015, …] }, year or year and month, oldest first, minus if non-commercial (src/lib/photos.ts). */
function write(m: Manifest) {
  const f = manifestFiles(m);
  writeFileSync(join(OUT_DATA, 'manifest.json'), f.manifest);
  writeFileSync(join(OUT_DATA, 'index.json'), f.index);
}

/** Who has a photo, of the players in some auctions' lists. */
function coverage(m: Manifest) {
  for (const y of [2011, 2018, 2022, 2025, 2027]) {
    const pool = JSON.parse(readFileSync(join(SEASONS, String(y), 'pool.json'), 'utf8')) as { id: string; status: string }[];
    const share = (s: string) => { const l = pool.filter(p => p.status === s), n = l.filter(p => m[p.id]?.photos.length).length; return `${s} ${n} of ${l.length} (${Math.round((100 * n) / l.length)}%)`; };
    console.log(`  ${y}: ${share('capped')}, ${share('uncapped')}`);
  }
}

async function main() {
  for (const d of [OUT_IMG, OUT_DATA, CACHE]) mkdirSync(d, { recursive: true });
  const overrides = readJson<Record<string, Override>>(join(OUT_DATA, 'overrides.json'), {});
  const rejected = new Set(readJson<string[]>(join(OUT_DATA, 'rejected.json'), []).map(photoKey));
  const { nonCommercial } = readJson(join(OUT_DATA, 'config.json'), { nonCommercial: true });
  const manifest = readJson<Manifest>(join(OUT_DATA, 'manifest.json'), {});
  const allPlayers = players();
  const known = new Set(allPlayers.map(p => p.id));
  const allowed = (file: string, nc?: boolean) => !rejected.has(photoKey(file)) && (nonCommercial || !nc);
  const path = (id: string, year: number) => join(OUT_IMG, id, `${year}.webp`);

  // what's rejected, switched off, skipped or gone from the pools goes first
  for (const [id, m] of Object.entries(manifest)) m.photos = known.has(id) && !overrides[id]?.skip ? m.photos.filter(p => allowed(p.file, p.nc) && existsSync(path(id, p.year))) : [];
  const tidy = () => {
    write(manifest);
    const files = new Set(Object.values(manifest).flatMap(m => m.photos.map(p => p.file)));
    if (existsSync(join(OUT_DATA, 'permissions.json'))) save('permissions.json', Object.fromEntries(Object.entries(readJson<Record<string, Permission>>(join(OUT_DATA, 'permissions.json'), {})).filter(([f]) => files.has(f))));
    for (const d of readdirSync(OUT_IMG, { withFileTypes: true })) {
      const keep = new Set(manifest[d.name]?.photos.map(p => `${p.year}.webp`));
      if (!d.isDirectory() || !keep.size) { rmSync(join(OUT_IMG, d.name), { recursive: true }); continue; }
      for (const f of readdirSync(join(OUT_IMG, d.name))) if (!keep.has(f)) rmSync(join(OUT_IMG, d.name, f));
    }
  };
  const count = () => { const x = Object.values(manifest).filter(m => m.photos.length); return `${x.reduce((s, m) => s + m.photos.length, 0)} photos of ${x.length} of ${allPlayers.length} players`; };
  if (args.includes('--prune')) { tidy(); log(count()); coverage(manifest); return; }

  const people = await everyone(allPlayers, overrides);
  log(`${people.length} players, ${people.filter(p => p.categories.length).length} with a Commons category`);
  const { found, refused } = await commons(people);
  for (const p of people) {
    const files = overrides[p.id]?.files;
    if (!files) continue;
    const mine = [...(await fileInfos(files)).values()].map(f => candidate(f, 'hand', p)).filter((c): c is Candidate => !!c);
    found.set(p.id, [...mine, ...(found.get(p.id) ?? []).filter(c => !files.includes(c.title))]);
  }
  log(`Commons: ${[...found.values()].flat().length} files of ${found.size} players`);
  save('../../.cache/photos/candidates.json', Object.fromEntries([...found].sort(([a], [b]) => (a < b ? -1 : 1))));
  if (args.includes('--find')) { writeFileSync(join(CACHE, 'refused.txt'), refused.sort().join('\n')); return; }

  // what the rules no longer give him, or date to another year, goes too
  for (const p of people) {
    const m = manifest[p.id];
    if (m && (!ONLY || ONLY.includes(p.id))) m.photos = m.photos.filter(x => x.file.startsWith('openverse:') || x.file.startsWith(OWN) || found.get(p.id)?.some(c => c.title === x.file && +c.date.slice(0, 4) === x.year));
  }

  const finder = await faceFinder();
  const misses: string[] = [];
  const used = new Set(Object.values(manifest).flatMap(m => m.photos.map(p => photoKey(p.file)))); // a crop and its original are one photo
  const outcome = new Map<string, string>(Object.entries(readJson<Record<string, string>>(join(CACHE, 'outcomes.json'), {}))); // files that failed before, and why
  let broken = 0;
  function keep(p: Who, c: Candidate, out: Buffer) {
    const year = +c.date.slice(0, 4);
    mkdirSync(dirname(path(p.id, year)), { recursive: true });
    writeFileSync(path(p.id, year), out);
    used.add(photoKey(c.title));
    const m = (manifest[p.id] ??= { name: p.player.name, photos: [] });
    m.photos = [...m.photos.filter(x => x.year !== year), { year, date: c.date, ...(c.guess ? { guess: true as const } : {}), ...(c.nc ? { nc: true as const } : {}), file: c.title, artist: c.artist, license: c.license, licenseUrl: c.licenseUrl, source: c.source, by: c.by }];
  }
  /** Fills one year of one player from the best file that passes. */
  async function fill(p: Who, year: number, cands: Candidate[]): Promise<boolean> {
    let tried = 0;
    for (const c of cands.filter(x => +x.date.slice(0, 4) === year).sort((a, b) => score(b, p) - score(a, p))) {
      if (tried >= TRIES) break;
      if (used.has(photoKey(c.title))) continue;
      const why = outcome.get(c.title);
      if (why) { misses.push(`${p.id} ${year}: ${c.title}: ${why}`); tried++; continue; }
      try {
        const src = await get(c.thumb, { json: false, gap: c.title.startsWith('openverse:') ? 1500 : IMAGE_GAP });
        broken = 0;
        const { faces, width, height } = await finder.faces(src);
        const frame = frameFor(faces, width, height);
        if (typeof frame === 'string') { outcome.set(c.title, frame); misses.push(`${p.id} ${year}: ${c.title}: ${frame}`); tried++; continue; }
        const out = await encode(src, frame);
        keep(p, c, out);
        return true;
        // one file that won't load is a miss; several in a row, and the server or the network is gone
      } catch (e) { if (!(e instanceof Gone) && ++broken > 4) throw e; misses.push(`${p.id} ${year}: ${c.title}: ${(e as Error).message}`); }
    }
    return false;
  }
  const wanted = people.filter(p => (!ONLY || ONLY.includes(p.id)) && !overrides[p.id]?.skip);
  const usable = (id: string) => (found.get(id) ?? []).filter(c => allowed(c.title, c.nc));
  let done = 0;
  const step = () => { if (++done % 20 === 0) { write(manifest); writeFileSync(join(CACHE, 'outcomes.json'), JSON.stringify(Object.fromEntries(outcome))); log(`${done} tried: ${count()}`); } };

  /** Holds the old crops to the one-face rule, from the original. */
  async function recheck() {
    for (const p of wanted) for (const x of manifest[p.id]?.photos.filter(q => q.unchecked) ?? []) {
      const c = found.get(p.id)?.find(f => f.title === x.file);
      if (!c || late()) continue;
      try {
        const src = await get(c.thumb, { json: false, gap: IMAGE_GAP });
        const { faces, width, height } = await finder.faces(src);
        const frame = frameFor(faces, width, height);
        if (typeof frame === 'string') { outcome.set(c.title, frame); manifest[p.id]!.photos = manifest[p.id]!.photos.filter(q => q !== x); used.delete(photoKey(x.file)); continue; }
        writeFileSync(path(p.id, x.year), await encode(src, frame));
        delete x.unchecked;
      } catch (e) { if (!(e instanceof Gone) && ++broken > 4) throw e; misses.push(`${p.id} ${x.year}: ${c.title}: ${(e as Error).message}`); }
      step();
    }
  }

  /** Years still worth filling: spread over his career, leaving out the ones he has. */
  const plan = (p: Who, n: number, failed: Set<number>) => {
    const have = (manifest[p.id]?.photos ?? []).map(x => x.year);
    const years = usable(p.id).map(c => +c.date.slice(0, 4)).filter(y => !failed.has(y));
    return have.length >= n ? [] : spread([...have, ...years], n).filter(y => !have.includes(y)).slice(0, n - have.length);
  };
  // a first photo for everyone, then the rest, so a run that's stopped has covered the most players
  const failed = new Map<string, Set<number>>(wanted.map(p => [p.id, new Set()]));
  for (let n = 1; n <= PER_PLAYER; n++) {
    for (const p of wanted) {
      const bad = failed.get(p.id)!;
      for (let years = plan(p, n, bad); years.length && !late(); years = plan(p, n, bad)) { if (!(await fill(p, years[0]!, usable(p.id)))) bad.add(years[0]!); step(); }
    }
    write(manifest);
    log(`round ${n}: ${count()}`);
    if (n === 1) { await recheck(); write(manifest); log(`checked the old crops: ${count()}`); }
  }

  // whoever has none yet: the files that failed for want of a face, larger and in parts
  for (const p of wanted) if (!manifest[p.id]?.photos.length) for (const c of usable(p.id).sort((a, b) => score(b, p) - score(a, p))) {
    if (late() || used.has(photoKey(c.title)) || outcome.has(`near:${c.title}`) || !/^(no face|face too small)/.test(outcome.get(c.title) ?? '')) continue;
    try {
      const src = await get(c.thumb.replace(/\/960px-/, '/1920px-'), { json: false, gap: IMAGE_GAP }).catch(e => { if (e instanceof Gone) return get(c.thumb, { json: false, gap: IMAGE_GAP }); throw e; });
      const { faces, width, height } = await finder.near(src);
      const frame = frameFor(faces, width, height);
      step();
      if (typeof frame === 'string') { outcome.set(`near:${c.title}`, frame); misses.push(`${p.id}: closer look at ${c.title}: ${frame}`); continue; }
      keep(p, c, await encode(src, frame));
      break;
    } catch (e) { if (!(e instanceof Gone) && ++broken > 4) throw e; misses.push(`${p.id}: ${c.title}: ${(e as Error).message}`); }
  }
  write(manifest);
  log(`closer look: ${count()}`);

  // Openverse for whoever has none
  const without = wanted.filter(p => !manifest[p.id]?.photos.some(x => !x.file.startsWith('openverse:')));
  const ov = late() ? { found: new Map<string, Candidate[]>(), refused: [] } : await openverse(without, people);
  refused.push(...ov.refused);
  for (const p of without) if (!manifest[p.id]?.photos.length) for (const y of spread((ov.found.get(p.id) ?? []).filter(c => allowed(c.title, c.nc)).map(c => +c.date.slice(0, 4)), PER_PLAYER)) { await fill(p, y, ov.found.get(p.id)!.filter(c => allowed(c.title, c.nc))); step(); }

  await finder.close();
  tidy();
  writeFileSync(join(CACHE, 'outcomes.json'), JSON.stringify(Object.fromEntries(outcome)));
  // for a look by hand: files that name a player who has no photo
  for (const l of refused) if (!l.startsWith('openverse')) { const t = ` ${plain(l)} `; const p = without.find(q => q.names.some(n => t.includes(` ${n} `))); if (p) console.log(`  refused, ${p.id}: ${l.slice(0, 220)}`); }
  writeFileSync(join(CACHE, 'refused.txt'), `${refused.sort().join('\n')}\n`);
  writeFileSync(join(CACHE, 'misses.txt'), `${[...misses, ...wanted.filter(p => !manifest[p.id]?.photos.length && !found.has(p.id)).map(p => `${p.id}: no file`)].sort().join('\n')}\n`);
  coverage(manifest);
  log(`${count()}. Why the others have none: .cache/photos/misses.txt and refused.txt`);
}
/** Best first: checked by hand, his name in the title, his category, already a crop, a real date; then cricket over a suit. */
function score(c: Candidate, p: Who): number {
  const t = plain(c.title);
  return (c.by === 'hand' ? 20 : 0) + (p.names.some(n => ` ${t} `.includes(` ${n} `)) ? 4 : 0) + (c.by === 'category' || c.by === 'item' ? 3 : 0) + (/crop/i.test(c.title) ? 2 : 0) + (c.guess ? 0 : 2) + (cricketContext(c) ? 1 : 0)
    + (p.image && plain(`File:${p.image}`) === t ? 2 : 0) - (/\b(bat(s|ting)?|bowl(s|ing)?|run up|delivery|shot|field(ing)?)\b/.test(t) ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
