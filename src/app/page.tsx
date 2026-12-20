'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Backdrop } from '../components/Backdrop';
import { Button, Footer, FramePanel, HeaderBar, SectionTitle, Wordmark } from '../components/ui';
import { teamInk } from '../lib/teamInk';
import { hasLocalSave } from '../client/useLocalRoom';
import { SeasonPicker } from '../components/SeasonPicker';
import { getSeasonMeta, latestSeason } from '../data/load';
import { newRoomCode } from '../lib/identity';

export default function Home() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [resume, setResume] = useState(false);
  const [season, setSeason] = useState(latestSeason);
  const meta = getSeasonMeta(season);
  const q = season === latestSeason ? '' : `season=${season}`;
  useEffect(() => setResume(hasLocalSave()), []);

  const join = (e: React.FormEvent) => {
    e.preventDefault();
    const c = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (c.length >= 4) router.push(`/room/${c}`);
  };

  const date = new Date(meta.auctionDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  return (
    <div className="relative flex min-h-dvh flex-col">
      <Backdrop />
      <HeaderBar home={<Wordmark />} sub={['Indian Premier League', 'Auction simulator']}>
        <Link href="/credits" className="grid min-h-11 place-items-center px-2 text-sm font-semibold text-fg-2 hover:text-white">Photo credits</Link>
      </HeaderBar>
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-6 pt-8 lg:px-8 lg:pt-12">
        <section className="max-w-[900px]">
          <p className="text-sm font-semibold text-cyan lg:text-[15px]">{meta.venue} · {date}</p>
          <h1 className="mt-2 text-[44px] font-bold leading-[0.95] lg:text-[72px]">The IPL {meta.season} auction</h1>
          <p className="copy mt-4 max-w-[60ch] text-lg text-fg-2">
            Run the real auction again with your friends. {meta.soldOnly ? `All ${meta.pool} players who were sold` : `${meta.pool} players`}, {meta.teams.length} franchises with their real {meta.type === 'mega' ? 'retentions' : 'squads'} and purses, and AI war rooms that bid like the real ones did.
          </p>
        </section>

        {/* the franchises of the picked season */}
        <div className="btable mt-6 max-w-[900px]" style={{ ['--cols' as string]: `repeat(${meta.teams.length},minmax(0,1fr))` }} aria-label={`${meta.teams.length} franchises`} role="list">
          <div className="brow !grid-cols-5 !px-0 text-center sm:!grid-cols-[var(--cols)] [&>span]:h-11 sm:[&>span]:h-12">
            {meta.teams.map(t => (
              <span key={`${season}-${t.id}`} role="listitem" title={t.name} className="relative flex items-center justify-center text-[15px] font-bold lg:text-lg" style={{ color: teamInk(t.colors.primary) }}>
                {t.id}<span aria-hidden="true" className="absolute inset-x-1 bottom-0 h-[3px]" style={{ background: t.colors.primary }} />
              </span>
            ))}
          </div>
        </div>

        <section className="mt-10" aria-label="Pick an auction">
          <SectionTitle title="Replay any auction" sub={`IPL ${meta.season} picked`} className="mb-3" />
          <SeasonPicker value={season} onChange={setSeason} />
        </section>

        <section className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-6" aria-label="Start playing">
          <div className="grid content-start gap-3">
            {resume && (
              <Link href="/play?resume=1" className="flex min-h-14 items-center justify-between border-[1.5px] border-cyan px-5 text-lg font-bold text-cyan hover:bg-[rgb(41_182_255/0.1)]">
                Resume your saved auction <span aria-hidden="true">›</span>
              </Link>
            )}
            <Link href={`/play${q ? `?${q}` : ''}`} className="chamfer flex min-h-[72px] items-center justify-between gap-3 bg-blue px-6 text-[30px] font-bold hover:bg-[#2b82e8]">
              Play solo
              <span className="text-sm font-semibold text-white">You vs {meta.teams.length - 1} AI teams</span>
            </Link>
            <Link href={`/play?shared=1${q ? `&${q}` : ''}`} className="flex min-h-16 items-center justify-between gap-3 border-[1.5px] border-frame px-5 text-lg font-bold hover:bg-[rgb(41_182_255/0.1)]">
              <span>Pass and play<span className="hidden sm:inline"> on one screen</span></span>
              <span className="flex-none text-sm font-semibold text-fg-2"><span className="sm:hidden">One screen · </span>Up to 3 players</span>
            </Link>
          </div>
          <FramePanel className="grid content-start gap-3 p-5">
            <SectionTitle title="Play online" size="md" />
            <p className="copy -mt-1 text-[15px] text-fg-2">Everyone joins from their own phone. Empty seats go to the AI.</p>
            <Button variant="primary" className="min-h-12 text-lg" onClick={() => router.push(`/room/${newRoomCode()}${q ? `?${q}` : ''}`)}>
              Create a room
            </Button>
            <form onSubmit={join} className="flex gap-2">
              <input
                value={code}
                onChange={e => setCode(e.target.value.toUpperCase())}
                placeholder="Room code"
                aria-label="Room code"
                maxLength={8}
                autoCapitalize="characters"
                autoComplete="off"
                className="min-h-12 min-w-0 flex-1 border-[1.5px] border-frame bg-slot px-4 text-lg font-bold tracking-[0.2em] placeholder:font-semibold placeholder:tracking-[0.04em]"
              />
              <Button type="submit" variant="secondary" disabled={code.trim().length < 4} className="min-h-12 px-5">Join</Button>
            </form>
          </FramePanel>
        </section>
      </main>

      <Footer>
        <span className="copy max-w-[90ch] text-[13px] text-muted">
          A fan-made game, not affiliated with the IPL or BCCI. Player photos are freely licensed from Wikimedia Commons (<Link href="/credits" className="underline underline-offset-2 hover:text-white">photo credits</Link>); players without one get our own illustration. Teams appear as colours and short names.
          Player form in the season simulator comes from Cricsheet&apos;s open ball-by-ball data.
        </span>
      </Footer>
    </div>
  );
}
