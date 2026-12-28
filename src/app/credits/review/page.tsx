// Dev only: every player photo with his name and the year, and a Reject button. Not linked from anywhere, and a 404
// unless it's `next dev` on this computer or ?key= matches PHOTO_REVIEW_KEY.

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { photoCredits } from '../../../lib/photoCredits';
import { mayReview } from '../../../lib/reviewAccess';
import { Review } from './Review';
import rejected from '../../../../data/photos/rejected.json';

export const metadata: Metadata = { title: 'Review photos · Dugout', robots: { index: false, follow: false } };

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ [k: string]: string | string[] | undefined }> }) {
  const { key } = await searchParams;
  const k = typeof key === 'string' ? key : null;
  if (!mayReview((await headers()).get('host'), k)) notFound();
  return <Review players={photoCredits()} secret={k} rejected={rejected} />;
}
