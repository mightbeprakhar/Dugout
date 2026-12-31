import type { Metadata } from 'next';
import { Shell } from '../../components/fantasy/Shell';

export const metadata: Metadata = { title: 'Fantasy · Dugout', description: 'Dugout Fantasy for the IPL. Free to play. No money, no prizes.' };

export default function FantasyLayout({ children }: { children: React.ReactNode }) {
  return <Shell>{children}</Shell>;
}
