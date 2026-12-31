// The fantasy feed's back office: not linked from anywhere, and a 404 unless it's `next dev` on this computer or
// ?key= matches PHOTO_REVIEW_KEY, as /credits/review. Every action also needs the Worker's own secret,
// FANTASY_ADMIN_KEY, typed in on the page.

import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { FeedAdmin } from '../../../components/fantasy/Admin';
import { mayReview } from '../../../lib/reviewAccess';

export const metadata: Metadata = { title: 'Fantasy feed · Dugout', robots: { index: false, follow: false } };

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ [k: string]: string | string[] | undefined }> }) {
  const { key } = await searchParams;
  if (!mayReview((await headers()).get('host'), typeof key === 'string' ? key : null)) notFound();
  return <FeedAdmin />;
}
