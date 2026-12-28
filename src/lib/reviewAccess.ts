// Who may open /credits/review and reject photos: `next dev` on this computer, or whoever has PHOTO_REVIEW_KEY.

import { timingSafeEqual } from 'node:crypto';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * The Host header is the visitor's to choose, so it only counts under `next dev`, which never serves the public
 * site. A deployed site needs the key.
 */
export function mayReview(host: string | null, key: string | null | undefined, env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV === 'development' && LOCAL.test(host ?? '')) return true;
  const want = env.PHOTO_REVIEW_KEY;
  if (!want || !key) return false;
  const a = Buffer.from(key), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}
