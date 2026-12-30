// Writes the photo files: public/players/<id>/<year>.webp, manifest.json (credits), index.json (dates, for the game)
// and permissions.json (who let us use a photo we were given). Server and scripts only.

import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PhotoCredit } from './photoCredits';

export type Manifest = Record<string, { name: string; photos: PhotoCredit[] }>;
/** Photos we were given carry this instead of a licence, and a file name that starts with OWN. */
export const PERMISSION = 'Used with permission', OWN = 'own:';
export interface Permission { from: string; how: string; added: string }
export const CARD = { w: 300, h: 375, bytes: 25_000 };
/** The narrowest crop worth enlarging to a card. */
export const MIN_CROP = 150;

const json = (x: unknown) => `${JSON.stringify(x, null, 1)}\n`;
/** The two files the manifest is kept in, players and years in order. index: { id: [200901, 2015, …] }, minus if non-commercial (src/lib/photos.ts). */
export function manifestFiles<M extends Record<string, { name: string; photos: { year: number; date: string; nc?: boolean }[] }>>(m: M): { manifest: string; index: string } {
  const sorted = Object.entries(m).filter(([, x]) => x.photos.length).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, x]) => [id, { name: x.name, photos: [...x.photos].sort((a, b) => a.year - b.year) }] as const);
  return {
    manifest: json(Object.fromEntries(sorted)),
    index: `{\n${sorted.map(([id, x]) => `${JSON.stringify(id)}:${JSON.stringify(x.photos.map(p => Number(p.date.slice(0, 7).replace('-', '')) * (p.nc ? -1 : 1)))}`).join(',\n')}\n}\n`,
  };
}

export interface KnownPlayer { id: string; name: string; country: string; from: number; to: number }
/** Everyone in any season's pool or retained squads, by name. */
export async function knownPlayers(root: string): Promise<KnownPlayer[]> {
  const dir = join(/* turbopackIgnore: true */ root, 'data/seasons'), all = new Map<string, KnownPlayer>();
  const read = async <T,>(y: string, f: string) => JSON.parse(await readFile(join(/* turbopackIgnore: true */ dir, y, f), 'utf8')) as T;
  type P = { id: string; name?: string; country?: string; overseas?: boolean };
  for (const y of (await readdir(dir)).filter(d => /^\d{4}$/.test(d)).sort().reverse()) {
    const teams = await read<{ retained: P[] }[]>(y, 'teams.json');
    for (const p of [...await read<P[]>(y, 'pool.json'), ...teams.flatMap(t => t.retained)]) {
      if (!p.name) continue;
      const had = all.get(p.id), country = p.country ?? (p.overseas === false ? 'India' : '');
      if (had) { had.from = +y; had.country ||= country; } else all.set(p.id, { id: p.id, name: p.name, country, from: +y, to: +y });
    }
  }
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export interface NewPhoto { id: string; date: string; artist: string; from: string; how: string; source: string; nc: boolean; replace: boolean; image: Buffer }
/** What's wrong with it, in words for the person adding it. */
export class Refused extends Error { constructor(readonly status: number, message: string) { super(message); } }

const line = (x: unknown, max: number) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** Reads the form. Throws Refused. */
export function readForm(b: Record<string, unknown>, now = new Date()): NewPhoto {
  const date = line(b.date, 10), today = now.toISOString().slice(0, 10);
  const real = /^\d{4}(-\d{2}(-\d{2})?)?$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().startsWith(date);
  if (!real) throw new Refused(400, 'When was it taken? Give a year (2018), a month (2018-04) or a day (2018-04-07).');
  if (date < '1985' || date > today) throw new Refused(400, 'That date can\'t be right: use the day the photo was taken.');
  const artist = line(b.artist, 160), how = line(b.how, 400), mine = b.mine === true, source = line(b.source, 500);
  if (!artist) throw new Refused(400, 'Who took it? Their name goes on the credits page.');
  if (!mine && !how) throw new Refused(400, 'Say how they gave permission, such as "email, 3 December 2026".');
  if (b.sure !== true) throw new Refused(400, 'Tick the box to confirm the photo is really him and yours to use.');
  if (source && !/^https?:\/\/[^\s/]+\.[^\s]+$/.test(source)) throw new Refused(400, 'The link has to start with https://');
  const m = typeof b.image === 'string' ? b.image.match(/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/) : null;
  if (!m) throw new Refused(400, 'Choose a photo first.');
  return { id: line(b.id, 80), date, artist, from: mine ? artist : line(b.from, 160) || artist, how: mine ? 'Took the photo and gave it to Dugout' : how, source, nc: b.nc === true, replace: b.replace === true, image: Buffer.from(m[1]!, 'base64') };
}

let last: Promise<unknown> = Promise.resolve(); // one write at a time
/** Puts a photo we were given on a player's card: cropped already, shrunk here, with its credit and its permission. */
export function addPhoto(root: string, p: NewPhoto, now = new Date()): Promise<PhotoCredit> {
  const run = last.then(() => add(root, p, now));
  last = run.catch(() => {});
  return run;
}
async function add(root: string, p: NewPhoto, now: Date): Promise<PhotoCredit> {
  const player = (await knownPlayers(root)).find(x => x.id === p.id);
  if (!player) throw new Refused(400, 'Choose the player from the list.');
  const at = (f: string) => join(/* turbopackIgnore: true */ root, f);
  const load = async <T,>(f: string, or: T) => { try { return JSON.parse(await readFile(at(f), 'utf8')) as T; } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return or; throw e; } };
  const save = async (f: string, x: string | Buffer) => { await writeFile(at(`${f}.tmp`), x); await rename(at(`${f}.tmp`), at(f)); };
  const manifest = await load<Manifest>('data/photos/manifest.json', {}), permissions = await load<Record<string, Permission>>('data/photos/permissions.json', {});
  const year = Number(p.date.slice(0, 4)), entry = (manifest[p.id] ??= { name: player.name, photos: [] });
  const old = entry.photos.find(x => x.year === year);
  if (old && !p.replace) throw new Refused(409, `${player.name} already has a ${year} photo. Tick "Replace" to use this one instead.`);

  const { default: sharp } = await import('sharp');
  let small: Buffer, sum: string;
  try {
    const img = sharp(p.image, { limitInputPixels: 25_000_000 }), { width = 0, height = 0 } = await img.metadata();
    if (width < MIN_CROP || Math.abs(width / height - CARD.w / CARD.h) > 0.02) throw new Refused(400, 'The framed part is too small. Zoom out, or use a larger photo.');
    // re-encoding also drops whatever the camera wrote in the file, such as where it was taken
    const card = await img.resize(CARD.w, CARD.h, { fit: 'cover' }).png().toBuffer();
    let q = 80;
    do { small = await sharp(card).webp({ quality: q }).toBuffer(); q -= 8; } while (small.length > CARD.bytes && q > 0);
    sum = createHash('sha256').update(card).digest('hex').slice(0, 10);
  } catch (e) { if (e instanceof Refused) throw e; throw new Refused(400, 'That file isn\'t a photo we can read. Save it as a JPEG and try again.'); }
  if (small.length > CARD.bytes) throw new Refused(400, 'That photo won\'t shrink enough for a card. Try another crop.');

  // the sum keeps a second photo from the same day apart from a first one that was rejected
  const photo: PhotoCredit = { year, date: p.date, ...(p.nc ? { nc: true } : {}), file: `${OWN}${p.id}/${p.date}/${sum}`, artist: p.artist, license: PERMISSION, ...(p.source ? { source: p.source } : {}), by: 'own' };
  const twin = Object.values(manifest).some(m => m.photos.some(x => x !== old && x.file.startsWith(OWN) && x.file.endsWith(`/${sum}`)));
  if (twin) throw new Refused(409, 'This photo is already on a card.');
  if (old) delete permissions[old.file];
  permissions[photo.file] = { from: p.from, how: p.how, added: now.toISOString().slice(0, 10) };
  entry.photos = [...entry.photos.filter(x => x !== old), photo];
  const files = manifestFiles(manifest);
  await mkdir(at(`public/players/${p.id}`), { recursive: true });
  await save(`public/players/${p.id}/${year}.webp`, small);
  await save('data/photos/permissions.json', json(Object.fromEntries(Object.entries(permissions).sort(([a], [b]) => (a < b ? -1 : 1)))));
  await save('data/photos/index.json', files.index);
  await save('data/photos/manifest.json', files.manifest);
  return photo;
}
