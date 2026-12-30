// Photo credits: every player photo is a freely licensed file from Wikimedia Commons or Openverse, cropped and resized.

import type { Metadata } from 'next';
import { Backdrop } from '../../components/Backdrop';
import { BTable, Footer, HeaderBar, Wordmark } from '../../components/ui';
import { photoCredits } from '../../lib/photoCredits';

export const metadata: Metadata = { title: 'Photo credits · Dugout' };
const LINK = 'underline decoration-frame underline-offset-2 hover:text-white';

export default function Credits() {
  const list = photoCredits();
  const photos = list.flatMap(x => x.photos);
  const nc = photos.some(p => p.nc), openverse = photos.some(p => p.file.startsWith('openverse:')), given = photos.some(p => p.by === 'own');
  return (
    <div className="flex min-h-dvh flex-col">
      <Backdrop />
      <HeaderBar home={<Wordmark href="/" label="Dugout home" />} sub={['Indian Premier League', 'Photo credits']} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 lg:py-10">
        <h1 className="text-[44px] font-bold leading-none lg:text-[58px]">Photo credits</h1>
        <p className="copy mt-4 max-w-2xl text-[15px] text-fg-2">
          Player photos come from Wikimedia Commons{openverse && ' and, through Openverse, Flickr'} under free licences (CC0, Creative Commons Attribution, Attribution-ShareAlike, India&apos;s Government Open Data Licence, or public domain).
          {nc && ' A few may be used only because Dugout is free and earns nothing.'}
          {given && ' Others are used with the photographer\'s permission, as marked below; those are not free to reuse.'}
          {' '}We crop and resize them to fit the player card; the changed versions of licensed photos keep the original licence. An auction shows each player&apos;s photo from around that time.
          Players without a photo we may use get one of our own illustrations. Team colours and short names stand in for logos, which belong to the franchises.
          Dugout is a fan-made game, not affiliated with the IPL, the BCCI or any player.
        </p>
        <p className="mt-3 text-sm font-semibold text-cyan">{photos.length} photos of {list.length} players</p>
        <BTable className="mt-5" cols="minmax(0,1fr)" head={['Player · photos · licences']} alignLast={false}>
          {list.map(({ id, name, photos }) => (
            <div key={id} id={id} className="brow py-2.5" style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${40 + photos.length * 60}px` }}>
              <div className="min-w-0 text-sm">
                <div className="text-base font-bold">{name}</div>
                {photos.map(p => (
                  <div key={p.year} className="mt-1.5 flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/players/${id}/${p.year}.webp`} alt="" width={40} height={50} loading="lazy" decoding="async" className="h-[50px] w-10 flex-none object-cover" />
                    <div className="copy min-w-0 text-fg-2 [overflow-wrap:anywhere]">
                      {p.source ? <a href={p.source} className={LINK} rel="noreferrer" target="_blank">{p.guess ? `Photo, uploaded ${p.year}` : `Photo, ${p.year}`}</a> : `Photo, ${p.year}`}
                      {' by '}{p.artist}{', '}
                      {p.licenseUrl ? <a href={p.licenseUrl} className={LINK} rel="noreferrer" target="_blank">{p.license}</a> : p.by === 'own' ? 'used with permission' : p.license}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </BTable>
      </main>
      <Footer />
    </div>
  );
}
