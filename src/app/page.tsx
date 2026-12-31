'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Backdrop } from '../components/Backdrop';
import { Button, Footer, FramePanel, HeaderBar, SectionTitle, Wordmark } from '../components/ui';
import { teamInk } from '../lib/teamInk';
import { hasLocalSave } from '../client/localSave';
import { QuietLink } from '../components/QuietLink';
import { SeasonPicker } from '../components/SeasonPicker';
import { getSeasonMeta, latestSeason } from '../data/catalog';
import { newRoomCode } from '../lib/identity';
import { LiveRooms } from '../components/LiveRooms';
import { VisibilityChoice } from '../components/TwoChoice';
import type { Visibility } from '../room/protocol';
import { DRAFT_DEFAULTS, DRAFT_PEAK, isDraft } from '../data/draft';
import { money } from '../lib/format';

/** Fantasy (/fantasy) is finished but not announced: its card stays off this page until this is true. */
const SHOW_FANTASY = false;

export default function Home() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [resume, setResume] = useState(false);
  const [season, setSeason] = useState(latestSeason);
  const [visibility, setVisibility] = useState<Visibility>('private');
  const meta = getSeasonMeta(season);
  const q = season === latestSeason ? '' : `season=${season}`;
  const all = isDraft(season);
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
        <QuietLink href="/credits" className="grid min-h-11 place-items-center px-2 text-sm font-semibold text-fg-2 hover:text-white">Photo credits</QuietLink>
      </HeaderBar>
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pb-6 pt-8 lg:px-8 lg:pt-12">
        <section className="max-w-[900px]">
          <p className="text-sm font-semibold text-cyan lg:text-[15px]">{all ? 'Every IPL player, 2008–2026 · Today’s ten franchises' : `${meta.venue} · ${date}`}</p>
          <h1 className="mt-2 text-[44px] font-bold leading-[0.95] lg:text-[72px]">{all ? 'The all-time draft' : `The IPL ${meta.season} auction`}</h1>
          <p className="copy mt-4 max-w-[60ch] text-lg text-fg-2">
            {all
              ? `${meta.pool} players at their best three years, ${meta.teams.length} franchises with empty squads and ${money(DRAFT_DEFAULTS.purseLakh)} each. Build the all-time XI with your friends, then a season played with today’s scoring decides who got it right.`
              : <>Run the real auction again with your friends. {meta.soldOnly ? `All ${meta.pool} players who were sold` : `${meta.pool} players`}, {meta.teams.length} franchises with their real {season === 2008 ? 'early signings' : meta.type === 'mega' ? 'retentions' : 'squads'} and purses, and AI war rooms that bid like the real ones did.</>}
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

        {!all && (
          <button type="button" onClick={() => setSeason(DRAFT_PEAK)} className="frame mt-6 flex w-full max-w-[900px] items-center justify-between gap-4 bg-[rgb(41_182_255/0.08)] p-4 text-left hover:bg-[rgb(24_36_96/0.9)] lg:p-5">
            <span className="min-w-0">
              <span className="block text-[26px] font-bold leading-none lg:text-[32px]">All-time draft</span>
              <span className="copy mt-1.5 block text-[15px] text-fg-2">Every IPL player from 2008 to 2026, at his peak or as he was in any season. Today’s ten franchises, empty squads: build the all-time XI.</span>
            </span>
            <span aria-hidden="true" className="flex-none pr-2 text-3xl font-bold text-cyan">›</span>
          </button>
        )}

        <QuietLink href="/career" className="frame mt-3 flex w-full max-w-[900px] items-center justify-between gap-4 bg-[rgb(41_182_255/0.08)] p-4 hover:bg-[rgb(24_36_96/0.9)] lg:p-5">
          <span className="min-w-0">
            <span className="block text-[26px] font-bold leading-none lg:text-[32px]">Career</span>
            <span className="copy mt-1.5 block text-[15px] text-fg-2">Run one franchise season after season: retentions, auction, season, repeat. Start in any year since 2008.</span>
          </span>
          <span aria-hidden="true" className="flex-none pr-2 text-3xl font-bold text-cyan">›</span>
        </QuietLink>

        {SHOW_FANTASY && <QuietLink href="/fantasy" className="frame mt-3 flex w-full max-w-[900px] items-center justify-between gap-4 bg-[rgb(41_182_255/0.08)] p-4 hover:bg-[rgb(24_36_96/0.9)] lg:p-5">
          <span className="min-w-0">
            <span className="block text-[26px] font-bold leading-none lg:text-[32px]">Fantasy</span>
            <span className="copy mt-1.5 block text-[15px] text-fg-2">IPL 2027: a team for every match, one squad for the season, or an auction league with friends. Practise now on a replay of IPL 2026. Free to play. No money, no prizes.</span>
          </span>
          <span aria-hidden="true" className="flex-none pr-2 text-3xl font-bold text-cyan">›</span>
        </QuietLink>}

        <section className="mt-10" aria-label="Pick an auction">
          <SectionTitle title="Replay any auction" sub={all ? 'All-time draft picked' : `IPL ${meta.season} picked`} className="mb-3" />
          <SeasonPicker value={season} onChange={setSeason} />
        </section>

        <section className="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-6" aria-label="Start playing">
          <div className="grid content-start gap-3">
            {resume && (
              <QuietLink href="/play?resume=1" className="flex min-h-14 items-center justify-between border-[1.5px] border-cyan px-5 text-lg font-bold text-cyan hover:bg-[rgb(41_182_255/0.1)]">
                Resume your saved auction <span aria-hidden="true">›</span>
              </QuietLink>
            )}
            <QuietLink href={`/play${q ? `?${q}` : ''}`} className="chamfer flex min-h-[72px] items-center justify-between gap-3 bg-blue px-6 text-[30px] font-bold hover:bg-[#2b82e8]">
              {all ? 'Draft solo' : 'Play solo'}
              <span className="text-sm font-semibold text-white">You vs {meta.teams.length - 1} AI teams</span>
            </QuietLink>
            <QuietLink href={`/play?shared=1${q ? `&${q}` : ''}`} className="flex min-h-16 items-center justify-between gap-3 border-[1.5px] border-frame px-5 text-lg font-bold hover:bg-[rgb(41_182_255/0.1)]">
              <span>Pass and play<span className="hidden sm:inline"> on one screen</span></span>
              <span className="flex-none text-sm font-semibold text-fg-2"><span className="sm:hidden">One screen · </span>Up to 3 players</span>
            </QuietLink>
          </div>
          <FramePanel className="grid content-start gap-3 p-5">
            <SectionTitle title="Play online" size="md" />
            <p className="copy -mt-1 text-[15px] text-fg-2">Everyone joins from their own phone, to play or to watch. Empty seats go to the AI.</p>
            <VisibilityChoice value={visibility} onChange={setVisibility} />
            <Button variant="primary" className="min-h-12 text-lg" onClick={() => { const p = [q, visibility === 'public' && 'public=1'].filter(Boolean).join('&'); router.push(`/room/${newRoomCode()}${p && `?${p}`}`); }}>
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

        <LiveRooms className="mt-10" />
      </main>

      <Footer>
        <span className="copy max-w-[90ch] text-[13px] text-muted">
          A fan-made game, not affiliated with the IPL or BCCI. Player photos are freely licensed (<QuietLink href="/credits" className="underline underline-offset-2 hover:text-white">photo credits</QuietLink>); players without one get our own illustration. Teams appear as colours and short names.
          Player form in the season simulator comes from Cricsheet&apos;s open ball-by-ball data.
        </span>
      </Footer>
    </div>
  );
}
