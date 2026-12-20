'use client';

import { motion, useReducedMotion } from 'framer-motion';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Backdrop } from '../components/Backdrop';
import { Paddle } from '../components/ui';
import { hasLocalSave } from '../client/useLocalRoom';
import { SeasonPicker } from '../components/SeasonPicker';
import { getSeasonMeta, latestSeason } from '../data/load';
import { newRoomCode } from '../lib/identity';

export default function Home() {
  const router = useRouter();
  const reduce = useReducedMotion();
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

  return (
    <div className="relative min-h-dvh overflow-hidden">
      <Backdrop />
      <main className="mx-auto flex min-h-dvh max-w-[1100px] flex-col px-5 pb-10 pt-8 sm:px-8">
        <div className="font-display flex items-center gap-2 text-2xl font-extrabold uppercase tracking-wide">
          <span className="size-3 rounded-full bg-brass shadow-[0_0_16px_#f2b544]" />Dugout
        </div>

        <section className="mt-[8vh] sm:mt-[12vh]">
          <p className="text-mute">{meta.venue} · {new Date(meta.auctionDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</p>
          <h1 className="font-display mt-2 max-w-[11ch] text-[clamp(3.4rem,12vw,8.5rem)] font-black uppercase leading-[0.84] text-spot">
            Paddles up for IPL {meta.season}
          </h1>
          <p className="mt-5 max-w-[46ch] text-lg text-chalk/85">
            Run the real auction again with your friends. {meta.soldOnly ? `All ${meta.pool} players who were sold` : `${meta.pool} players`}, {meta.teams.length} franchises with their real {meta.type === 'mega' ? 'retentions' : 'squads'} and purses, and AI war rooms that bid like the real ones did.
          </p>
        </section>

        {/* the ten paddles: one orchestrated wave on load */}
        <div className="mt-8 flex flex-wrap items-end gap-2 sm:gap-3" aria-hidden="true">
          {meta.teams.map((t, i) => (
            <motion.div
              key={`${season}-${t.id}`}
              initial={reduce ? false : { y: 40, opacity: 0 }}
              animate={reduce ? undefined : { y: [40, -14, 0], opacity: 1 }}
              transition={{ delay: 0.25 + i * 0.07, duration: 0.7, ease: 'easeOut' }}
            >
              <Paddle label={t.id} color={t.colors.primary} on={t.colors.onPrimary} size={44} />
            </motion.div>
          ))}
        </div>

        <section className="mt-10" aria-label="Pick an auction">
          <h2 className="mb-3 font-semibold">Replay any auction <span className="font-normal text-mute">· {meta.season} picked</span></h2>
          <SeasonPicker value={season} onChange={setSeason} />
        </section>

        <section className="mt-6 grid gap-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]" aria-label="Start playing">
          <div className="grid gap-3">
            {resume && (
              <Link href="/play?resume=1" className="flex min-h-16 items-center justify-between rounded-2xl border border-brass/50 bg-brass/10 px-5 font-semibold text-brass hover:bg-brass/15">
                Resume your saved auction <span aria-hidden="true">▸</span>
              </Link>
            )}
            <Link href={`/play${q ? `?${q}` : ''}`} className="font-display flex min-h-20 items-center justify-between rounded-2xl bg-brass px-6 text-3xl font-extrabold uppercase tracking-wide text-hall shadow-[inset_0_-5px_0_rgb(0_0_0/0.2)] hover:bg-[#ffc65c]">
              Play solo
              <span className="font-sans text-sm font-semibold normal-case tracking-normal text-hall/70">you vs {meta.teams.length - 1} AI teams</span>
            </Link>
            <Link href={`/play?shared=1${q ? `&${q}` : ''}`} className="flex min-h-16 items-center justify-between rounded-2xl border border-line bg-hall-2/70 px-5 font-semibold hover:bg-hall-3">
              Pass and play on one screen
              <span className="text-sm font-normal text-mute">up to 3 players</span>
            </Link>
          </div>
          <div className="grid content-start gap-3 rounded-2xl border border-line bg-hall-2/60 p-4 backdrop-blur-md">
            <div>
              <h2 className="font-semibold">Play online with friends</h2>
              <p className="text-sm text-mute">Everyone joins from their own phone. Empty seats go to the AI.</p>
            </div>
            <button onClick={() => router.push(`/room/${newRoomCode()}${q ? `?${q}` : ''}`)} className="min-h-12 rounded-xl bg-chalk font-semibold text-hall hover:bg-white">
              Create a room
            </button>
            <form onSubmit={join} className="flex gap-2">
              <input
                value={code}
                onChange={e => setCode(e.target.value.toUpperCase())}
                placeholder="Room code"
                aria-label="Room code"
                maxLength={8}
                autoCapitalize="characters"
                autoComplete="off"
                className="min-h-12 min-w-0 flex-1 rounded-xl border border-line bg-hall px-4 font-mono text-lg tracking-[0.2em] placeholder:font-sans placeholder:text-base placeholder:tracking-normal placeholder:text-mute"
              />
              <button type="submit" disabled={code.trim().length < 4} className="min-h-12 rounded-xl border border-line px-5 font-semibold hover:bg-hall-3 disabled:opacity-40">Join</button>
            </form>
          </div>
        </section>

        <footer className="mt-auto pt-12 text-xs leading-relaxed text-mute">
          A fan-made game, not affiliated with the IPL or BCCI. Player photos are freely licensed from Wikimedia Commons (<Link href="/credits" className="underline underline-offset-2 hover:text-spot">photo credits</Link>); players without one get our own illustration. Teams appear as colours and short names.
          Player form in the season simulator comes from Cricsheet&apos;s open ball-by-ball data.
        </footer>
      </main>
    </div>
  );
}
