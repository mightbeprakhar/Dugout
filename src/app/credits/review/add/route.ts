// Adds a photo somebody gave us, from the form on the review page. Same door as the page, and like Reject it needs a
// checkout to write to.

import { mayReview } from '../../../../lib/reviewAccess';
import { Refused, addPhoto, readForm } from '../../../../lib/photoStore';

const MAX = 6_000_000; // the page sends a crop, not the original

export async function POST(request: Request) {
  const no = (status: number, error: string) => Response.json({ error }, { status });
  // JSON only: another site's form can't send it without the browser asking this server first
  if (!request.headers.get('content-type')?.startsWith('application/json')) return no(415, 'Send JSON.');
  if (Number(request.headers.get('content-length')) > MAX) return no(413, 'That photo is too big.');
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!mayReview(request.headers.get('host'), typeof body?.key === 'string' ? body.key : null)) return no(404, 'Not found.');
  try { return Response.json({ photo: await addPhoto(process.cwd(), readForm(body ?? {})) }); }
  catch (e) {
    if (e instanceof Refused) return no(e.status, e.message);
    return no(500, `Couldn't save it (${(e as NodeJS.ErrnoException).code ?? 'error'}): run the site from a checkout with npm run dev.`);
  }
}
