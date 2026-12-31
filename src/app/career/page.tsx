'use client';
// Career mode: /career lists the saves, ?slot=1 plays one, ?slot=1&new=1 starts one, ?slot=1&view=history is its Career page.

import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { Loading } from '../../components/Loading';
import { Slots } from '../../components/career/Slots';
import { slotOf, writeSlot } from '../../career/save';

// the front page only lists the saves; the game itself loads when one is opened
const CareerHub = dynamic(() => import('../../components/career/Hub').then(m => m.CareerHub), { ssr: false, loading: () => <Loading /> });
const NewCareer = dynamic(() => import('../../components/career/NewCareer').then(m => m.NewCareer), { ssr: false, loading: () => <Loading /> });

export default function CareerPage() {
  return <Suspense><Career /></Suspense>;
}

function Career() {
  const params = useSearchParams(), router = useRouter();
  const slot = slotOf(params.get('slot'));
  const home = () => router.push('/career');
  if (!slot) return <Slots onOpen={n => router.push(`/career?slot=${n}`)} onHistory={n => router.push(`/career?slot=${n}&view=history`)} onNew={n => router.push(`/career?slot=${n}&new=1`)} />;
  if (params.get('new')) return <NewCareer onExit={home} onCreate={c => {
    if (!writeSlot(localStorage, slot, { career: c })) throw new Error('storage');
    router.replace(`/career?slot=${slot}`);
  }} />;
  return (
    <CareerHub key={slot} slot={slot} history={params.get('view') === 'history'} onExit={home}
      onHistory={on => router.push(`/career?slot=${slot}${on ? '&view=history' : ''}`)} />
  );
}
