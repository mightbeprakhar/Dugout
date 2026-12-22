// Finds a freely licensed photo for every player in every season, from Wikimedia Commons.
//
// 1. Resolve players to Wikidata items in batches of 50 through English Wikipedia titles
//    ("Name", "Name (cricketer)", "Name (Indian cricketer)"), following redirects. Players left over
//    get a slower one-by-one Wikidata search.
// 2. Keep an item only if it is a cricketer from the player's country, born after 1960; two equally
//    good namesakes means no photo rather than the wrong face.
// 3. Take the item's image (P18), or the article's free lead image, and keep it only if Commons says
//    it is under a free licence (CC0, CC BY, CC BY-SA, public domain or India's GODL).
// 4. Find the face (face-api in headless Chromium) and crop a 4:5 head-and-shoulders frame around it;
//    no clear face, a tiny one or a group shot means no photo. Save public/players/<id>.webp and record
//    photographer, licence and source in data/photos/credits.json for the credits page.
//    No match: the illustrated card.
//
// Wikimedia rate-limits anonymous clients, so requests go one at a time with a gap, back off on 429,
// and every good response is cached in .cache/photos (re-runs are quick).
//
// Usage: npm run data:photos -- [--only id,id] [--limit N] [--refresh] [--search all] [--offline] [--gap ms]
// Fix a wrong match in data/photos/overrides.json:
//   { "<id>": { "qid": "Q..." } | { "file": "File:..." } | { "skip": true } | { "face": false } | { "top": 0.1 } }
//   (face: false / top: crop without face detection, from that fraction of the height)

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import sharp from 'sharp';

const ROOT = join(import.meta.dirname, '..', '..');
const SEASONS = join(ROOT, 'data', 'seasons');
const OUT_IMG = join(ROOT, 'public', 'players');
const OUT_DATA = join(ROOT, 'data', 'photos');
const CACHE = join(ROOT, '.cache', 'photos');
const UA = 'DugoutPhotos/1.0 (https://github.com/mightbeprakhar/dugout; freely licensed player photos, one request at a time) node/22';
const W = 300, H = 375; // 4:5 head and shoulders

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const ONLY = flag('--only')?.split(',');
const LIMIT = Number(flag('--limit') ?? Infinity);
const REFRESH = args.includes('--refresh');
/** Use only what's already in the cache: no network (to rebuild crops, or finish after a block). */
const OFFLINE = args.includes('--offline');
/** Pause between image downloads (ms). The image server blocks bursts from busy shared addresses; a quiet one can go faster. */
const IMAGE_GAP = Number(flag('--gap') ?? 8000);

type Player = { id: string; name: string; country: string; notable?: boolean };
type Override = { qid?: string; file?: string; skip?: boolean; top?: number; face?: false };
type Credit = { name: string; artist: string; license: string; licenseUrl?: string; source: string; qid: string };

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
      if (!q) all.set(p.id, { id: p.id, name: p.name, country: p.country ?? OVERSEAS, notable: p.status === 'capped' });
      else { if (q.country === OVERSEAS && p.country) q.country = p.country; if (p.status === 'capped') q.notable = true; }
    }
    // Retained players carry no country, only whether they're overseas; being retained makes them notable.
    for (const p of read<{ retained: (Player & { overseas?: boolean })[] }[]>(y, 'teams.json').flatMap(t => t.retained)) {
      const q = all.get(p.id);
      if (q) q.notable = true;
      else if (p.name) all.set(p.id, { id: p.id, name: p.name, country: p.overseas ? OVERSEAS : 'India', notable: true });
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
let lastCall = 0;
let requests = 0;
async function get(url: string, { json = true, gap = 1100 } = {}): Promise<Buffer> {
  const file = join(CACHE, createHash('sha1').update(url).digest('hex'));
  if (!REFRESH && existsSync(file)) return readFileSync(file);
  if (OFFLINE) throw new Error(`not cached (offline): ${url}`);
  let ask = url;
  for (let attempt = 0; ; attempt++) {
    const wait = lastCall + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    requests++;
    const res = await fetch(ask, { headers: { 'User-Agent': UA, 'Api-User-Agent': UA } }).catch(e => e as Error);
    let retryAfter = 0, code = '';
    if (!(res instanceof Error)) {
      const buf = Buffer.from(await res.arrayBuffer());
      const looksOk = res.ok && (!json || buf[0] === 0x7b /* { */);
      if (looksOk) {
        const body = json ? JSON.parse(buf.toString('utf8')) : null;
        if (!body?.error) { writeFileSync(file, buf); return buf; }
        // busy, not wrong: wait it out (Wikidata's maxlag can last minutes; search reports too-busy)
        code = String(body.error.code);
        if (!['maxlag', 'ratelimited', 'cirrussearch-too-busy'].includes(code)) throw new Error(`${code} ${url}`);
        // maxlag asks Wikidata to refuse us while its replicas lag; that can last hours, and we
        // only read, so after two refusals ask without it
        if (code === 'maxlag' && attempt >= 1) ask = ask.replace(/([?&])maxlag=\d+&?/, '$1').replace(/[?&]$/, '');
      } else if (res.status === 404) throw new Error(`404 ${url}`);
      else if (res.ok) code = `200 but not JSON: ${JSON.stringify(buf.subarray(0, 80).toString('utf8'))}`;
      retryAfter = Number(res.headers.get('retry-after')) || 0;
    }
    const why = res instanceof Error ? res.message : code || res.status;
    if (attempt >= 10) throw new Error(`gave up: ${why} ${url}`);
    console.warn(`  retry ${attempt + 1} after ${why} from ${new URL(url).host}`);
    // The image server blocks bursts for a while: back off harder there.
    const floor = json ? 2000 : 30000;
    await sleep(Math.min(120_000, Math.max(retryAfter * 1000, floor * 2 ** attempt)));
  }
}
const api = async (host: string, params: Record<string, string>) => {
  const q = new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params });
  return JSON.parse((await get(`https://${host}/w/api.php?${q}`)).toString('utf8'));
};
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

// ---------- matching ----------

const CRICKETER = 'Q12299841';
// Countries of citizenship that count for each team (West Indies players are citizens of their islands).
const CITIZEN: Record<string, string[]> = {
  India: ['Q668'], Australia: ['Q408'], England: ['Q145', 'Q21', 'Q174193'], 'South Africa': ['Q258'], 'New Zealand': ['Q664'],
  'West Indies': ['Q766', 'Q754', 'Q244', 'Q734', 'Q781', 'Q760', 'Q769', 'Q763', 'Q757', 'Q784', 'Q145'],
  'Sri Lanka': ['Q854'], Afghanistan: ['Q889'], USA: ['Q30'], Zimbabwe: ['Q954'], Bangladesh: ['Q902'], Netherlands: ['Q55', 'Q29999'],
  Ireland: ['Q27'], Scotland: ['Q22', 'Q145'], Nepal: ['Q837'], Namibia: ['Q1030'], Canada: ['Q16'], Pakistan: ['Q843'], UAE: ['Q878'],
  Singapore: ['Q334'], Kenya: ['Q114'],
};
// How descriptions and article titles name the country ("Indian cricketer").
const ADJ: Record<string, string[]> = {
  India: ['indian'], Australia: ['australian'], England: ['english', 'british'], 'South Africa': ['south african'],
  'New Zealand': ['new zealand'], 'West Indies': ['west indian', 'jamaican', 'trinidad', 'barbad', 'guyan', 'antigu', 'saint lucian', 'grenad', 'kittitian', 'vincentian', 'dominican'],
  'Sri Lanka': ['sri lankan'], Afghanistan: ['afghan'], USA: ['american'], Zimbabwe: ['zimbabwe'], Bangladesh: ['bangladesh'],
  Netherlands: ['dutch'], Ireland: ['irish'], Scotland: ['scottish'], Nepal: ['nepal'], Namibia: ['namibian'], Canada: ['canadian'],
  Pakistan: ['pakistan'], UAE: ['emirati'], Singapore: ['singapore'], Kenya: ['kenyan'],
};
const TITLE_ADJ: Record<string, string> = {
  India: 'Indian', Australia: 'Australian', England: 'English', 'South Africa': 'South African', 'New Zealand': 'New Zealand',
  'West Indies': 'West Indian', 'Sri Lanka': 'Sri Lankan', Afghanistan: 'Afghan', Bangladesh: 'Bangladeshi', Zimbabwe: 'Zimbabwean',
};

type Snak = { mainsnak: { datavalue?: { value: unknown } } };
type Entity = { id: string; missing?: string; labels?: { en?: { value: string } }; descriptions?: { en?: { value: string } }; claims?: Record<string, Snak[]>; sitelinks?: { enwiki?: { title: string } } };
const claimIds = (e: Entity, p: string) => (e.claims?.[p] ?? []).map(c => (c.mainsnak.datavalue?.value as { id?: string } | undefined)?.id).filter(Boolean) as string[];
const claimStr = (e: Entity, p: string) => (e.claims?.[p] ?? []).map(c => c.mainsnak.datavalue?.value).filter((v): v is string => typeof v === 'string');
const born = (e: Entity) => {
  const t = (e.claims?.P569?.[0]?.mainsnak.datavalue?.value as { time?: string } | undefined)?.time;
  return t ? Number(t.slice(1, 5)) : null;
};

const entityCache = new Map<string, Entity>();
async function entities(ids: string[]): Promise<Entity[]> {
  const need = [...new Set(ids)].filter(id => !entityCache.has(id));
  for (const batch of chunks(need, 50)) {
    const r = await api('www.wikidata.org', { action: 'wbgetentities', ids: batch.join('|'), props: 'claims|descriptions|sitelinks|labels', languages: 'en', sitefilter: 'enwiki' });
    for (const e of Object.values(r.entities ?? {}) as Entity[]) if (!e.missing) entityCache.set(e.id, slim(e));
  }
  return ids.map(id => entityCache.get(id)).filter((e): e is Entity => !!e);
}
// Only the claims we read, so the in-memory cache stays small.
const slim = (e: Entity): Entity => ({ ...e, claims: Object.fromEntries(['P18', 'P27', 'P106', 'P569', 'P2697'].map(p => [p, e.claims?.[p] ?? []])) });

function fits(e: Entity, p: Player): number {
  const desc = (e.descriptions?.en?.value ?? '').toLowerCase();
  const title = (e.sitelinks?.enwiki?.title ?? '').toLowerCase();
  if (!claimIds(e, 'P106').includes(CRICKETER) && !desc.includes('cricket')) return 0;
  const b = born(e);
  if (b !== null && (b < 1960 || b > 2010)) return 0;
  if (p.country === OVERSEAS) {
    const indian = claimIds(e, 'P27').includes('Q668') || desc.includes('indian');
    return indian ? 0 : 1 + (claimStr(e, 'P2697').length ? 1 : 0) + (e.sitelinks?.enwiki ? 1 : 0);
  }
  const citizen = claimIds(e, 'P27').some(c => (CITIZEN[p.country] ?? []).includes(c));
  const adj = (ADJ[p.country] ?? [p.country.toLowerCase()]).some(a => desc.includes(a) || title.includes(a));
  if (!citizen && !adj) return 0;
  return 1 + (claimStr(e, 'P2697').length ? 1 : 0) + (e.sitelinks?.enwiki ? 1 : 0) + (citizen && adj ? 1 : 0);
}
const plain = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z ]/g, ' ');
/** The item's name has the player's surname, so a search hit for another cricketer isn't taken. */
function sameName(e: Entity, p: Player): boolean {
  const surname = plain(p.name).trim().split(/\s+/).at(-1) ?? '';
  const names = [e.sitelinks?.enwiki?.title, e.labels?.en?.value].filter(Boolean).map(n => ` ${plain(n!)} `);
  return surname.length > 1 && names.some(n => n.includes(` ${surname} `));
}

function pick(es: Entity[], p: Player): Entity | null {
  const uniq = [...new Map(es.map(e => [e.id, e])).values()].filter(e => sameName(e, p));
  const scored = uniq.map(e => ({ e, s: fits(e, p) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
  if (!scored.length) return null;
  if (scored.length > 1 && scored[1]!.s === scored[0]!.s) return null; // equally good namesakes: leave him illustrated
  return scored[0]!.e;
}

/** Wikipedia title → { Wikidata id, free lead image }, following redirects, 50 titles a call. */
async function resolveTitles(titles: string[]) {
  const out = new Map<string, { qid?: string; image?: string }>();
  for (const batch of chunks([...new Set(titles)], 50)) {
    const r = await api('en.wikipedia.org', { action: 'query', titles: batch.join('|'), redirects: '1', prop: 'pageprops', ppprop: 'wikibase_item|page_image_free|disambiguation' });
    const norm = new Map<string, string>();
    for (const n of r.query?.normalized ?? []) norm.set(n.from, n.to);
    const redir = new Map<string, string>();
    for (const n of r.query?.redirects ?? []) redir.set(n.from, n.to);
    const pages = new Map<string, { qid?: string; image?: string; disamb: boolean }>();
    for (const pg of r.query?.pages ?? []) if (!pg.missing) pages.set(pg.title, { qid: pg.pageprops?.wikibase_item, image: pg.pageprops?.page_image_free, disamb: pg.pageprops?.disambiguation !== undefined });
    for (const t of batch) {
      let x = norm.get(t) ?? t;
      x = redir.get(x) ?? x;
      const pg = pages.get(x);
      if (pg && !pg.disamb && pg.qid) out.set(t, { qid: pg.qid, image: pg.image });
    }
  }
  return out;
}

const titlesFor = (p: Player) => {
  const adj = TITLE_ADJ[p.country];
  return [p.name, `${p.name} (cricketer)`, ...(adj ? [`${p.name} (${adj} cricketer)`] : [])];
};

/** Wikipedia's full-text search ("Name cricketer"): one request, returning Wikidata ids and free lead images. */
async function search(p: Player) {
  const r = await api('en.wikipedia.org', { action: 'query', generator: 'search', gsrsearch: `${p.name} cricketer`, gsrlimit: '4', prop: 'pageprops', ppprop: 'wikibase_item|page_image_free' });
  return ((r.query?.pages ?? []) as { pageprops?: { wikibase_item?: string; page_image_free?: string } }[])
    .map(pg => ({ qid: pg.pageprops?.wikibase_item, image: pg.pageprops?.page_image_free }))
    .filter((x): x is { qid: string; image: string | undefined } => !!x.qid);
}

// ---------- licence ----------

const FREE = /^(cc0|cc[ -]by(-sa)?([ -][0-9.]+.*)?|public domain|pd\b.*|attribution(-sharealike)?\b.*|godl[- ]india)$/i;
const text = (html?: string) => (html ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();
type Info = { thumb: string; artist: string; license: string; licenseUrl?: string; source: string };

/** Commons file → licence and a 960px thumbnail, 50 files a call. Non-free files are left out. */
async function imageInfos(files: string[]): Promise<Map<string, Info>> {
  const out = new Map<string, Info>();
  for (const batch of chunks([...new Set(files)], 50)) {
    const r = await api('en.wikipedia.org', { action: 'query', titles: batch.join('|'), prop: 'imageinfo', iiprop: 'url|extmetadata|mime', iiurlwidth: '960' });
    const norm = new Map<string, string>();
    for (const n of r.query?.normalized ?? []) norm.set(n.to, n.from);
    for (const pg of r.query?.pages ?? []) {
      const ii = pg.imageinfo?.[0];
      if (!ii || !/image\/(jpeg|png|webp)/.test(ii.mime)) continue;
      const m = ii.extmetadata ?? {};
      const license = text(m.LicenseShortName?.value);
      if (!FREE.test(license) || /fair use|non-free/i.test(`${license} ${text(m.UsageTerms?.value)}`)) continue;
      const info = {
        // Thumbnails are served from upload.wikimedia.org under the same path.
        thumb: (ii.thumburl as string).replace('://thumb.wikimedia.org/', '://upload.wikimedia.org/').replace(/\?.*$/, ''),
        artist: (text(m.Artist?.value) || text(m.Credit?.value) || 'Unknown').slice(0, 160),
        license, licenseUrl: text(m.LicenseUrl?.value) || undefined,
        source: ii.descriptionurl as string,
      };
      out.set(pg.title, info);
      const asked = norm.get(pg.title);
      if (asked) out.set(asked, info);
    }
  }
  return out;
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

/** Where to crop: head and shoulders around the one clear face, or why the photo won't do. */
function frameFor(faces: Box[], width: number, height: number): { left: number; top: number; width: number; height: number } | string {
  const clear = faces.filter(f => f.score >= 0.6).sort((a, b) => b.w - a.w);
  const f = clear[0];
  if (!f) return 'no clear face';
  if (f.w < MIN_FACE) return `face too small (${Math.round(f.w)}px)`;
  if (clear[1] && clear[1].w >= 0.7 * f.w) return 'several faces';
  let w = f.w * 3, h = w * H / W;
  if (w > width) { w = width; h = w * H / W; }
  if (h > height) { h = height; w = h * W / H; }
  const left = Math.min(Math.max(0, f.x + f.w / 2 - w / 2), width - w);
  const top = Math.min(Math.max(0, f.y - 0.6 * f.h), height - h);
  return { left: Math.round(left), top: Math.round(top), width: Math.round(w), height: Math.round(h) };
}

/** Fallback crop without a face (override face: false): upper part of tall photos, then sharp's attention. */
async function plainCrop(buf: Buffer, top?: number): Promise<Buffer> {
  let img = sharp(buf).rotate();
  const { width = 0, height = 0 } = await img.metadata();
  if (top !== undefined || height > width * 1.3) {
    const h = Math.min(height, Math.round(width * 1.25));
    const y = Math.max(0, Math.min(height - h, Math.round((top ?? 0.04) * height)));
    img = sharp(await img.extract({ left: 0, top: y, width, height: h }).toBuffer());
  }
  return img.resize(W, H, { fit: 'cover', position: sharp.strategy.attention }).webp({ quality: 74 }).toBuffer();
}

// ---------- main ----------

async function main() {
  mkdirSync(OUT_IMG, { recursive: true });
  mkdirSync(OUT_DATA, { recursive: true });
  mkdirSync(CACHE, { recursive: true });
  const overridesFile = join(OUT_DATA, 'overrides.json');
  const overrides: Record<string, Override> = existsSync(overridesFile) ? JSON.parse(readFileSync(overridesFile, 'utf8')) : {};
  const creditsFile = join(OUT_DATA, 'credits.json');
  const credits: Record<string, Credit> = existsSync(creditsFile) && ONLY ? JSON.parse(readFileSync(creditsFile, 'utf8')) : {};
  const everyone = players();
  const list = everyone.filter(p => !ONLY || ONLY.includes(p.id)).filter(p => !overrides[p.id]?.skip).slice(0, LIMIT);
  const misses: string[] = [];
  const log = (s: string) => console.log(`${s} (${requests} requests so far)`);

  // 1. Wikipedia titles → Wikidata, in batches.
  const byTitle = await resolveTitles(list.filter(p => !overrides[p.id]?.qid && !overrides[p.id]?.file).flatMap(titlesFor));
  await entities([...byTitle.values()].map(x => x.qid!).concat(list.map(p => overrides[p.id]?.qid).filter((q): q is string => !!q)));
  const match = new Map<string, { e: Entity; leadImage?: string }>();
  const left: Player[] = [];
  for (const p of list) {
    const o = overrides[p.id];
    if (o?.file) continue;
    if (o?.qid) { const e = entityCache.get(o.qid); if (e) match.set(p.id, { e }); continue; }
    const cands = titlesFor(p).map(t => byTitle.get(t)).filter((x): x is { qid?: string; image?: string } => !!x);
    const e = pick(cands.map(c => entityCache.get(c.qid!)).filter((x): x is Entity => !!x), p);
    if (e) match.set(p.id, { e, leadImage: cands.find(c => c.qid === e.id)?.image });
    else left.push(p);
  }
  log(`titles matched ${match.size} of ${list.length}; ${left.length} left`);

  // 2. Search for the rest, one request each: by default only notable players (capped, retained or sold
  //    for a crore or more), since uncapped unknowns almost never have a free photo. --search all for everyone.
  const searchAll = flag('--search') === 'all';
  const toSearch = left.filter(p => searchAll || p.notable);
  for (const p of left) if (!toSearch.includes(p)) misses.push(`${p.id}: no Wikipedia title match (not searched)`);
  const found = new Map<string, { qid: string; image?: string }[]>();
  let n = 0;
  for (const p of toSearch) {
    try { found.set(p.id, await search(p)); } catch (err) { misses.push(`${p.id}: ${(err as Error).message}`); }
    if (++n % 50 === 0) log(`searched ${n}/${toSearch.length}`);
  }
  await entities([...found.values()].flat().map(x => x.qid));
  for (const [id, cands] of found) {
    const p = list.find(x => x.id === id)!;
    const e = pick(cands.map(c => entityCache.get(c.qid)).filter((x): x is Entity => !!x), p);
    if (e) match.set(id, { e, leadImage: cands.find(c => c.qid === e.id)?.image });
    else misses.push(`${id}: no Wikidata match`);
  }

  // One Wikidata entry is one person: when two players matched the same one (two Amit Mishras, Karan and
  // Karn Sharma), keep it only for the single notable one, else for neither. Overrides decide the rest.
  const byQid = new Map<string, string[]>();
  for (const [id, m] of match) if (!overrides[id]?.qid) byQid.set(m.e.id, [...(byQid.get(m.e.id) ?? []), id]);
  for (const [qid, ids] of byQid) {
    if (ids.length < 2) continue;
    const notable = ids.filter(id => list.find(p => p.id === id)?.notable);
    for (const id of ids) {
      if (notable.length === 1 && id === notable[0]) continue;
      match.delete(id);
      misses.push(`${id}: ${qid} also matched ${ids.filter(x => x !== id).join(', ')}`);
    }
  }

  // 3. Licences, in batches.
  const fileOf = new Map<string, string>();
  for (const p of list) {
    const o = overrides[p.id];
    if (o?.file) { fileOf.set(p.id, o.file); continue; }
    const m = match.get(p.id);
    if (!m) continue;
    const img = claimStr(m.e, 'P18')[0] ?? m.leadImage;
    if (img) fileOf.set(p.id, `File:${img.replace(/_/g, ' ')}`);
    else misses.push(`${p.id}: ${m.e.id} has no image`);
  }
  const infos = await imageInfos([...fileOf.values()]);
  log(`${infos.size} freely licensed files for ${fileOf.size} players with an image`);

  // 4. Download, find the face, crop. Credits are written as we go, so a run that is stopped keeps what it saved.
  const writeCredits = () => {
    const sorted = Object.fromEntries(Object.entries(credits).sort(([a], [b]) => a.localeCompare(b)));
    writeFileSync(creditsFile, JSON.stringify(sorted, null, 1) + '\n');
    writeFileSync(join(OUT_DATA, 'ids.json'), JSON.stringify(Object.keys(sorted)) + '\n');
    return sorted;
  };
  const finder = await faceFinder();
  let saved = 0;
  for (const p of list) {
    delete credits[p.id];
    const file = fileOf.get(p.id);
    if (!file) continue;
    const info = infos.get(file);
    if (!info) { misses.push(`${p.id}: ${file} not freely licensed`); continue; }
    try {
      const o = overrides[p.id] ?? {};
      const src = await get(info.thumb, { json: false, gap: IMAGE_GAP });
      let out: Buffer;
      if (o.face === false || o.top !== undefined) out = await plainCrop(src, o.top);
      else {
        const { faces, width, height } = await finder.faces(src);
        const frame = frameFor(faces, width, height);
        if (typeof frame === 'string') { misses.push(`${p.id}: ${file}: ${frame}`); continue; }
        out = await sharp(src).rotate().extract(frame).resize(W, H, { fit: 'cover' }).webp({ quality: 76 }).toBuffer();
      }
      writeFileSync(join(OUT_IMG, `${p.id}.webp`), out);
      credits[p.id] = { name: p.name, artist: info.artist, license: info.license, licenseUrl: info.licenseUrl, source: info.source, qid: match.get(p.id)?.e.id ?? '' };
      if (++saved % 10 === 0) { writeCredits(); log(`saved ${saved}`); }
    } catch (err) { misses.push(`${p.id}: ${(err as Error).message}`); }
  }
  await finder.close();

  // Photos of players no longer credited (a skip override, say) go too.
  if (!ONLY) for (const f of readdirSync(OUT_IMG)) if (f.endsWith('.webp') && !credits[f.slice(0, -5)]) rmSync(join(OUT_IMG, f));
  const sorted = writeCredits();
  writeFileSync(join(CACHE, 'misses.txt'), misses.sort().join('\n') + '\n');
  log(`${saved} photos saved; ${Object.keys(sorted).length} of ${everyone.length} players have one. Misses in .cache/photos/misses.txt`);
}

main().catch(e => { console.error(e); process.exit(1); });
