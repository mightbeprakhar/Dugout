'use client';
// Solo and shared-screen play. The room runs in this browser tab and saves itself as you go.

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { Backdrop } from '../../components/Backdrop';
import { Game } from '../../components/Game';
import { TeamTile } from '../../components/TeamTile';
import { Button } from '../../components/ui';
import { RealismSlider, SpeedChoice } from '../../components/SettingsFields';
import { clearLocalSave, hasLocalSave, localSaveSeason, useLocalRoom, type LocalSetup } from '../../client/useLocalRoom';
import type { Control } from '../../client/types';
import { useSeason } from '../../client/useSeason';
import { availableSeasons, getSeasonMeta, latestSeason } from '../../data/load';
import { SeasonPicker } from '../../components/SeasonPicker';
import type { TeamId } from '../../engine/types';
import type { Speed } from '../../room/protocol';
import { savedName } from '../../lib/identity';
import { unlockAudio } from '../../lib/sound';

const KEYS = ['1', '2', '3'];

export default function PlayPage() {
  return <Suspense><Play /></Suspense>;
}

function Play() {
  const params = useSearchParams();
  const router = useRouter();
  const [setup, setSetup] = useState<LocalSetup | null | 'resume'>(null);

  useEffect(() => {
    if (params.get('resume') && hasLocalSave()) setSetup('resume');
  }, [params]);

  const asked = Number(params.get('season'));
  const season = availableSeasons.includes(asked) ? asked : latestSeason;
  if (setup === 'resume') return <LocalGame setup={null} onExit={() => router.push('/')} />;
  if (setup) return <LocalGame setup={setup} onExit={() => router.push('/')} />;
  return <Setup key={season} initialSeason={season} shared={!!params.get('shared')} onStart={s => { clearLocalSave(); unlockAudio(); setSetup(s); }} />;
}

/** The room runs in this tab, so the season's data must be here before it starts or resumes. */
function LocalGame({ setup, onExit }: { setup: LocalSetup | null; onExit: () => void }) {
  const data = useSeason(setup ? setup.settings.season : localSaveSeason());
  if (!data) return <div className="grid min-h-dvh place-items-center text-mute"><Backdrop />Setting up the hall…</div>;
  return <LocalRoom setup={setup} onExit={onExit} />;
}

function LocalRoom({ setup, onExit }: { setup: LocalSetup | null; onExit: () => void }) {
  const client = useLocalRoom(setup);
  const controls: Control[] = useMemo(() => {
    const members = client.view?.members ?? [];
    const withTeams = members.filter(m => m.team);
    return withTeams.map((m, i) => ({ team: m.team!, memberId: m.id, key: withTeams.length > 1 ? KEYS[i] : undefined }));
  }, [client.view?.members]);
  return <Game client={client} controls={controls} onExit={onExit} />;
}

function Setup({ shared, initialSeason, onStart }: { shared: boolean; initialSeason: number; onStart: (s: LocalSetup) => void }) {
  const [season, setSeason] = useState(initialSeason);
  const data = useSeason(season);
  const meta = getSeasonMeta(season);
  const [picked, setPicked] = useState<TeamId[]>([]);
  const [names, setNames] = useState<string[]>(['', '', '']);
  const [realism, setRealism] = useState(0.7);
  const [speed, setSpeed] = useState<Speed>('normal');
  const max = shared ? 3 : 1;

  useEffect(() => { const n = savedName(); if (n) setNames(x => [n, x[1]!, x[2]!]); }, []);

  const toggle = (id: TeamId) => {
    setPicked(p => p.includes(id) ? p.filter(x => x !== id) : max === 1 ? [id] : p.length < max ? [...p, id] : p);
  };

  const start = () => onStart({
    players: picked.map((team, i) => ({ team, name: names[i]?.trim() || (shared ? `Player ${i + 1}` : 'You') })),
    settings: { season, realism, speed },
  });

  return (
    <div className="min-h-dvh pb-36">
      <Backdrop />
      <main className="mx-auto max-w-[1100px] px-5 pt-6 sm:px-8">
        <a href="/" className="font-display flex w-fit items-center gap-2 text-2xl font-extrabold uppercase tracking-wide">
          <span className="size-3 rounded-full bg-brass shadow-[0_0_16px_#f2b544]" />Dugout
        </a>
        <h2 className="mt-8 text-lg font-semibold">Which auction?</h2>
        <p className="mb-3 text-sm text-mute">Every season brings its own franchises, purses and rules.</p>
        <SeasonPicker value={season} onChange={y => { setSeason(y); setPicked(p => p.filter(id => getSeasonMeta(y).teams.some(t => t.id === id))); }} />

        <h1 className="font-display mt-8 text-[clamp(2.6rem,8vw,5rem)] font-black uppercase leading-[0.88] text-spot">
          {shared ? 'Pick up to three franchises' : 'Pick your franchise'}
        </h1>
        <p className="mt-3 max-w-[58ch] text-chalk/80">
          {shared
            ? 'Everyone shares this screen. Each player bids with their own key: 1, 2 or 3, or their own button.'
            : `You start with its real ${meta.season} retained squad and purse. The other ${meta.teams.length - 1} are run by the AI.`}
          {meta.rtm && ' Right to Match cards are in play.'}
          {meta.soldOnly && ' Our sources only list the players who were sold that year, so the pool is those players.'}
        </p>

        <div className="mt-6 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {!data && meta.teams.map(t => <div key={t.id} className="h-[74px] animate-pulse rounded-2xl border border-line bg-hall-2/40" />)}
          {data?.teams.map(t => {
            const i = picked.indexOf(t.id);
            return (
              <TeamTile key={t.id} data={data} team={t} selected={i >= 0} onClick={() => toggle(t.id)}
                badge={i >= 0 && shared ? `Player ${i + 1} · key ${KEYS[i]}` : undefined}
                disabled={i < 0 && picked.length >= max && max > 1} />
            );
          })}
        </div>

        {shared && picked.length > 0 && (
          <div className="mt-6 grid gap-2 sm:grid-cols-3">
            {picked.map((t, i) => (
              <label key={t} className="grid gap-1 text-sm">
                <span className="text-mute">Player {i + 1} ({t})</span>
                <input value={names[i]} onChange={e => setNames(n => n.map((x, j) => j === i ? e.target.value : x))} maxLength={20} placeholder={`Player ${i + 1}`}
                  className="min-h-11 rounded-xl border border-line bg-hall-2 px-3" />
              </label>
            ))}
          </div>
        )}

        <div className="mt-8 grid gap-5 rounded-2xl border border-line bg-hall-2/60 p-5 backdrop-blur-md sm:grid-cols-2">
          <RealismSlider value={realism} onChange={setRealism} />
          <SpeedChoice value={speed} onChange={setSpeed} />
        </div>
      </main>

      <div className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-line bg-hall/85 px-5 pt-3 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1100px] items-center gap-3">
          <span className="mr-auto text-sm text-mute">{picked.length ? picked.join(', ') : 'No franchise picked yet'}</span>
          <Button variant="brass" className="font-display min-h-14 !px-8 text-2xl font-extrabold uppercase tracking-wide" disabled={!picked.length || !data} onClick={start}>
            Start the auction
          </Button>
        </div>
      </div>
    </div>
  );
}
