// Dev only: every player photo with his name and the year, a Reject button, and a form to add a photo we were given. Not linked from anywhere, and a 404
// unless it's `next dev` on this computer or ?key= matches PHOTO_REVIEW_KEY.

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { photoCredits } from '../../../lib/photoCredits';
import { knownPlayers } from '../../../lib/photoStore';
import { mayReview } from '../../../lib/reviewAccess';
import { Review } from './Review';
import rejected from '../../../../data/photos/rejected.json';

export const metadata: Metadata = { title: 'Review photos · Dugout', robots: { index: false, follow: false } };

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ [k: string]: string | string[] | undefined }> }) {
  const { key } = await searchParams;
  const k = typeof key === 'string' ? key : null;
  if (!mayReview((await headers()).get('host'), k)) notFound();
  const credits = photoCredits(), years = new Map(credits.map(p => [p.id, p.photos.map(x => x.year)]));
  // a deployed site hasn't the season files on disk: nobody to add a photo for, and nowhere to put it
  const everyone = await knownPlayers(process.cwd()).catch(() => []);
  return <Review players={credits} everyone={everyone.map(p => ({ ...p, years: years.get(p.id) ?? [] }))} secret={k} rejected={rejected} />;
}
