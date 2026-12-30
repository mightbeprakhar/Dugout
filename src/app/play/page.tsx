'use client';
// Solo and shared-screen play. The room runs in this browser tab and saves itself as you go.

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { Backdrop } from '../../components/Backdrop';
import { Game, Loading } from '../../components/Game';
import { LiveRooms } from '../../components/LiveRooms';
import { TeamTile } from '../../components/TeamTile';
import { BottomBar, Button, FramePanel, HeaderBar, SectionTitle, Wordmark } from '../../components/ui';
import { CantBidChoice, DraftOptions, RealismSlider, RetentionChoice, SpeedChoice } from '../../components/SettingsFields';
import { DRAFT_DEFAULTS, draftSeasons, draftYear, isDraft, type DraftRules } from '../../data/draft';
import { clearLocalSave, hasLocalSave, localSaveSeason, useLocalRoom, type LocalSetup } from '../../client/useLocalRoom';
import type { Control } from '../../client/types';
import { useSeason } from '../../client/useSeason';
import { availableSeasons, getSeasonMeta, latestSeason } from '../../data/load';
import { SeasonPicker } from '../../components/SeasonPicker';
import type { TeamId } from '../../engine/types';
import type { CantBidMode, RetentionMode, Speed } from '../../room/protocol';
import { savedCantBid, saveCantBid, savedName } from '../../lib/identity';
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
  const season = availableSeasons.includes(asked) || draftSeasons().includes(asked) ? asked : latestSeason;
  if (setup === 'resume') return <LocalGame setup={null} onExit={() => router.push('/')} />;
  if (setup) return <LocalGame setup={setup} onExit={() => router.push('/')} />;
  return <Setup key={season} initialSeason={season} shared={!!params.get('shared')} onStart={s => { clearLocalSave(); unlockAudio(); setSetup(s); }} />;
}

/** The room runs in this tab, so the season's data must be here before it starts or resumes. */
function LocalGame({ setup, onExit }: { setup: LocalSetup | null; onExit: () => void }) {
  const data = useSeason(setup ? setup.settings.season : localSaveSeason());
  if (!data) return <Loading />;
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
  const [retentions, setRetentions] = useState<RetentionMode>('real');
  const [cantBid, setCantBid] = useState<CantBidMode>('speed');
  const [draft, setDraft] = useState<DraftRules>(DRAFT_DEFAULTS);
  const max = shared ? 3 : 1;
  const all = isDraft(season);

  useEffect(() => { const n = savedName(); if (n) setNames(x => [n, x[1]!, x[2]!]); setCantBid(savedCantBid()); }, []);

  const toggle = (id: TeamId) => {
    setPicked(p => p.includes(id) ? p.filter(x => x !== id) : max === 1 ? [id] : p.length < max ? [...p, id] : p);
  };

  const start = () => onStart({
    players: picked.map((team, i) => ({ team, name: names[i]?.trim() || (shared ? `Player ${i + 1}` : 'You') })),
    settings: { season, realism: all ? 0 : realism, speed, retentions, ...(all ? { draft } : {}) },
    cantBid,
  });

  return (
    <div className="min-h-dvh pb-36">
      <Backdrop />
      <HeaderBar home={<Wordmark href="/" label="Dugout home" />} sub={['Indian Premier League', shared ? 'Pass and play' : 'Solo auction']} />
      <main className="mx-auto max-w-[1440px] px-4 pt-6 lg:px-8 lg:pt-8">
        <SectionTitle title="Which auction?" sub="Every season brings its own franchises, purses and rules, or draft from every IPL player" className="mb-3" />
        <SeasonPicker value={season} onChange={y => { setSeason(y); setPicked(p => p.filter(id => getSeasonMeta(y).teams.some(t => t.id === id))); }} />

        <h1 className="mt-8 text-[40px] font-bold leading-[0.95] lg:text-[58px]">
          {shared ? 'Pick up to three franchises' : 'Pick your franchise'}
        </h1>
        <p className="copy mt-3 max-w-[64ch] text-base text-fg-2 lg:text-lg">
          {all && `The all-time draft: ${draftYear(season) ? `everyone who was in the IPL in ${draftYear(season)}, as they were that season` : 'every IPL player at his best three years'}, for today’s ten franchises with empty squads. `}
          {shared
            ? 'Everyone shares this screen. Each player bids with their own key: 1, 2 or 3, or their own button.'
            : all
              ? `The other ${meta.teams.length - 1} are run by the AI.`
              : retentions === 'pick' && season > 2008
              ? `First you choose who to keep from its ${meta.season - 1} squad. The other ${meta.teams.length - 1} are run by the AI.`
              : `You start with its real ${meta.season} retained squad and purse. The other ${meta.teams.length - 1} are run by the AI.`}
          {meta.rtm && ' Right to Match cards are in play.'}
          {meta.soldOnly && ' Our sources only list the players who were sold that year, so the pool is those players.'}
        </p>

        <div className="mt-6 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {!data && meta.teams.map(t => <div key={t.id} className="frame h-[92px] animate-pulse" />)}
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
          <div className="mt-6 grid gap-2.5 sm:grid-cols-3">
            {picked.map((t, i) => (
              <label key={t} className="grid gap-1 text-sm font-semibold">
                <span className="text-fg-2">Player {i + 1} ({t})</span>
                <input value={names[i]} onChange={e => setNames(n => n.map((x, j) => j === i ? e.target.value : x))} maxLength={20} placeholder={`Player ${i + 1}`}
                  className="min-h-12 border-[1.5px] border-frame bg-slot px-3 text-base font-semibold" />
              </label>
            ))}
          </div>
        )}

        <FramePanel className="mt-8 grid gap-5 p-5 sm:grid-cols-2">
          {all && <DraftOptions season={season} rules={draft} onSeason={setSeason} onRules={r => setDraft(d => ({ ...d, ...r }))} />}
          {!all && <RealismSlider value={realism} onChange={setRealism} />}
          <SpeedChoice value={speed} onChange={setSpeed} />
          {!all && <div className="sm:col-span-2"><RetentionChoice season={season} value={retentions} onChange={setRetentions} /></div>}
          <div className="sm:col-span-2"><CantBidChoice value={cantBid} note={shared ? 'For everyone at this screen' : undefined} onChange={m => { setCantBid(m); saveCantBid(m); }} /></div>
        </FramePanel>

        {!shared && (
          <Link href="/career" className="mt-6 flex min-h-16 items-center justify-between gap-3 border-[1.5px] border-frame px-5 text-lg font-bold hover:bg-[rgb(41_182_255/0.1)]">
            <span>Career<span className="block text-sm font-semibold text-fg-2">Not just one night: run a franchise season after season</span></span>
            <span aria-hidden="true" className="flex-none text-2xl text-cyan">›</span>
          </Link>
        )}

        <LiveRooms className="mt-10" />
      </main>

      <BottomBar>
        <span className="mr-auto min-w-0 truncate text-sm font-semibold text-fg-2">{picked.length ? picked.join(' · ') : 'No franchise picked yet'}</span>
        <Button variant="primary" className="min-h-14 flex-none !px-6 text-xl lg:!px-10 lg:text-2xl" disabled={!picked.length || !data} onClick={start}>
          {all ? 'Start the draft' : 'Start the auction'}
        </Button>
      </BottomBar>
    </div>
  );
}
