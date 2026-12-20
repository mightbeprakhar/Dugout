// Photo credits: every player photo is a freely licensed file from Wikimedia Commons, cropped and resized.

import type { Metadata } from 'next';
import Link from 'next/link';
import credits from '../../../data/photos/credits.json';

export const metadata: Metadata = { title: 'Photo credits · Dugout' };

type Credit = { name: string; artist: string; license: string; licenseUrl?: string; source: string };

export default function Credits() {
  const list = Object.entries(credits as Record<string, Credit>).sort((a, b) => a[1].name.localeCompare(b[1].name));
  return (
    <main className="mx-auto max-w-3xl px-5 py-10 sm:py-14">
      <Link href="/" className="font-display text-xl font-extrabold uppercase tracking-wide text-spot">← Dugout</Link>
      <h1 className="font-display mt-6 text-5xl font-extrabold uppercase leading-none text-spot">Photo credits</h1>
      <p className="mt-4 max-w-2xl text-sm leading-relaxed text-mute">
        Player photos come from Wikimedia Commons under free licences (CC0, Creative Commons Attribution, Attribution-ShareAlike, India&apos;s Government Open Data Licence, or public domain),
        found through each player&apos;s Wikidata entry. We crop and resize them to fit the player card; the changed versions keep the original licence.
        Players without a freely licensed photo get one of our own illustrations. Team colours and short names stand in for logos, which belong to the franchises.
        Dugout is a fan-made game, not affiliated with the IPL, the BCCI or any player.
      </p>
      <p className="mt-3 text-sm text-mute">{list.length} photos.</p>
      <ul className="mt-6 divide-y divide-line border-y border-line">
        {list.map(([id, c]) => (
          <li key={id} id={id} className="flex items-center gap-4 py-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/players/${id}.webp`} alt="" width={40} height={50} loading="lazy" className="h-[50px] w-10 flex-none rounded-md object-cover" />
            <div className="min-w-0 text-sm">
              <div className="font-semibold">{c.name}</div>
              <div className="text-mute">
                <a href={c.source} className="underline decoration-line underline-offset-2 hover:text-spot" rel="noreferrer" target="_blank">Photo</a>
                {' by '}{c.artist}{', '}
                {c.licenseUrl
                  ? <a href={c.licenseUrl} className="underline decoration-line underline-offset-2 hover:text-spot" rel="noreferrer" target="_blank">{c.license}</a>
                  : c.license}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}
