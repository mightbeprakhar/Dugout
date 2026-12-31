'use client';
import { useSearchParams } from 'next/navigation';
import { MatchPage } from '../../../components/fantasy/Match';

// inside the layout's Suspense boundary (components/fantasy/Shell.tsx)
export default function Page() { return <MatchPage id={useSearchParams().get('m') ?? ''} />; }
