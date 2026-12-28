// Writes a photo's file name to data/photos/rejected.json, so the photo script never uses it again (or takes it out).
// Same door as the review page. It needs a checkout to write to, so on a host with a read-only disk it says so.

import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { photoCredits } from '../../../../lib/photoCredits';
import { mayReview } from '../../../../lib/reviewAccess';

let last: Promise<unknown> = Promise.resolve(); // one write at a time

export async function POST(request: Request) {
  const no = (status: number, error: string) => Response.json({ error }, { status });
  // JSON only: another site's form can't send it without the browser asking this server first
  if (!request.headers.get('content-type')?.startsWith('application/json')) return no(415, 'send JSON');
  const body = await request.json().catch(() => null) as { file?: unknown; reject?: unknown; key?: unknown } | null;
  if (!mayReview(request.headers.get('host'), typeof body?.key === 'string' ? body.key : null)) return no(404, 'not found');
  const file = body?.file;
  if (typeof file !== 'string' || !photoCredits().some(p => p.photos.some(x => x.file === file))) return no(400, 'no such photo');

  const path = join(process.cwd(), 'data/photos/rejected.json');
  const write = last.then(async () => {
    const list = new Set(JSON.parse(await readFile(path, 'utf8')) as string[]);
    if (body?.reject === false) list.delete(file); else list.add(file);
    await writeFile(`${path}.tmp`, `${JSON.stringify([...list].sort(), null, 1)}\n`);
    await rename(`${path}.tmp`, path);
    return list.size;
  });
  last = write.catch(() => {});
  try { return Response.json({ rejected: await write }); }
  catch (e) { return no(500, `couldn't write rejected.json (${(e as NodeJS.ErrnoException).code ?? 'error'}): run the site from a checkout`); }
}
