// Photo credits: every player photo is a freely licensed file from Wikimedia Commons, cropped and resized.

import type { Metadata } from 'next';
import { Backdrop } from '../../components/Backdrop';
import { BTable, Footer, HeaderBar, Wordmark } from '../../components/ui';
import credits from '../../../data/photos/credits.json';

export const metadata: Metadata = { title: 'Photo credits · Dugout' };

type Credit = { name: string; artist: string; license: string; licenseUrl?: string; source: string };

export default function Credits() {
  const list = Object.entries(credits as Record<string, Credit>).sort((a, b) => a[1].name.localeCompare(b[1].name));
  return (
    <div className="flex min-h-dvh flex-col">
      <Backdrop />
      <HeaderBar home={<Wordmark href="/" label="Dugout home" />} sub={['Indian Premier League', 'Photo credits']} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 lg:py-10">
        <h1 className="text-[44px] font-bold leading-none lg:text-[58px]">Photo credits</h1>
        <p className="copy mt-4 max-w-2xl text-[15px] text-fg-2">
          Player photos come from Wikimedia Commons under free licences (CC0, Creative Commons Attribution, Attribution-ShareAlike, India&apos;s Government Open Data Licence, or public domain),
          found through each player&apos;s Wikidata entry. We crop and resize them to fit the player card; the changed versions keep the original licence.
          Players without a freely licensed photo get one of our own illustrations. Team colours and short names stand in for logos, which belong to the franchises.
          Dugout is a fan-made game, not affiliated with the IPL, the BCCI or any player.
        </p>
        <p className="mt-3 text-sm font-semibold text-cyan">{list.length} photos</p>
        <BTable className="mt-5" cols="40px minmax(0,1fr)" head={['', 'Player · photo · licence']} alignLast={false}>
          {list.map(([id, c]) => (
            <div key={id} id={id} className="brow gap-x-4 py-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/players/${id}.webp`} alt="" width={40} height={50} loading="lazy" className="h-[50px] w-10 flex-none object-cover" />
              <div className="min-w-0 text-sm">
                <div className="text-base font-bold">{c.name}</div>
                <div className="copy text-fg-2">
                  <a href={c.source} className="underline decoration-frame underline-offset-2 hover:text-white" rel="noreferrer" target="_blank">Photo</a>
                  {' by '}{c.artist}{', '}
                  {c.licenseUrl
                    ? <a href={c.licenseUrl} className="underline decoration-frame underline-offset-2 hover:text-white" rel="noreferrer" target="_blank">{c.license}</a>
                    : c.license}
                </div>
              </div>
            </div>
          ))}
        </BTable>
      </main>
      <Footer />
    </div>
  );
}
