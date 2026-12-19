'use client';
// Before the hammer: share the room, claim franchises, host picks the settings and starts.

import { useEffect, useState } from 'react';
import type { RoomClient } from '../client/types';
import { useSeason } from '../client/useSeason';
import { getSeasonMeta } from '../data/load';
import { Backdrop } from './Backdrop';
import { SeasonPicker } from './SeasonPicker';
import { RealismSlider, SpeedChoice } from './SettingsFields';
import { TeamTile } from './TeamTile';
import { Button } from './ui';

export function Lobby({ client, code, onExit }: { client: RoomClient; code: string; onExit: () => void }) {
  const view = client.view!;
  const data = useSeason(view.settings.season);
  const meta = getSeasonMeta(view.settings.season);
  const isHost = view.hostId === client.me;
  const me = view.members.find(m => m.id === client.me);
  const host = view.members.find(m => m.id === view.hostId);
  const claimed = view.members.filter(m => m.team).length;
  const [shareMsg, setShareMsg] = useState('');
  const [toast, setToast] = useState('');

  useEffect(() => { if (client.error) { setToast(client.error.message); const id = setTimeout(() => setToast(''), 2400); return () => clearTimeout(id); } }, [client.error]);

  const share = async () => {
    const url = window.location.href;
    try {
      if (navigator.share) { await navigator.share({ title: 'Join my Dugout auction', text: `Room ${code}`, url }); return; }
      await navigator.clipboard.writeText(url);
      setShareMsg('Link copied');
    } catch { setShareMsg(url); }
    setTimeout(() => setShareMsg(''), 2500);
  };

  return (
    <div className="min-h-dvh pb-36">
      <Backdrop />
      <main className="mx-auto max-w-[1100px] px-5 pt-6 sm:px-8">
        <button onClick={onExit} className="font-display flex items-center gap-2 text-2xl font-extrabold uppercase tracking-wide">
          <span className="size-3 rounded-full bg-brass shadow-[0_0_16px_#f2b544]" />Dugout
        </button>

        <section className="mt-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-mute">Room code</p>
            <p className="font-display text-[clamp(3.5rem,13vw,7rem)] font-black leading-[0.85] tracking-[0.08em] text-spot">{code}</p>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-mute" aria-live="polite">{shareMsg}</span>
            <Button variant="ghost" onClick={share}>Invite friends</Button>
          </div>
        </section>

        <section className="mt-6 flex flex-wrap gap-2" aria-label="People in the room">
          {view.members.map(m => (
            <span key={m.id} className="flex items-center gap-2 rounded-full border border-line bg-hall-2/70 px-3 py-1.5 text-sm">
              <span className={`size-2 rounded-full ${m.online ? 'bg-[#9fe3c4]' : 'bg-mute/40'}`} />
              {m.name}{m.id === client.me && ' (you)'}
              {m.id === view.hostId && <span className="text-brass">host</span>}
              {m.team && <span className="font-semibold">{m.team}</span>}
            </span>
          ))}
        </section>

        <h2 className="mt-8 text-lg font-semibold">{isHost ? 'Pick the auction' : `The auction: IPL ${meta.season}`}</h2>
        <p className="mb-3 text-sm text-mute">{isHost ? 'Everyone replays the same night. Franchises change with the era.' : 'The host picks the season.'}</p>
        <SeasonPicker value={view.settings.season} disabled={!isHost} compact onChange={season => client.send({ t: 'settings', settings: { season } })} />

        <h2 className="mt-8 text-lg font-semibold">{me?.team ? `You’ve got ${me.team}. Tap it again to let it go.` : 'Claim a franchise'}</h2>
        <p className="text-sm text-mute">Franchises nobody claims are run by the AI.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {!data && meta.teams.map(t => <div key={t.id} className="h-[74px] animate-pulse rounded-2xl border border-line bg-hall-2/40" />)}
          {data?.teams.map(t => {
            const holder = view.members.find(m => m.team === t.id);
            const mine = holder?.id === client.me;
            return (
              <TeamTile key={t.id} data={data} team={t} selected={mine}
                takenBy={holder ? (mine ? 'Yours' : `${holder.name}${holder.online ? '' : ' (away)'}`) : null}
                disabled={!!holder && !mine}
                onClick={() => client.send({ t: 'claim', team: mine ? null : t.id })} />
            );
          })}
        </div>

        <div className="mt-8 grid gap-5 rounded-2xl border border-line bg-hall-2/60 p-5 backdrop-blur-md sm:grid-cols-2">
          <RealismSlider value={view.settings.realism} disabled={!isHost} onChange={realism => client.send({ t: 'settings', settings: { realism } })} />
          <SpeedChoice value={view.settings.speed} disabled={!isHost} onChange={speed => client.send({ t: 'settings', settings: { speed } })} />
        </div>
      </main>

      <div className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t border-line bg-hall/85 px-5 pt-3 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1100px] items-center gap-3">
          <span className="mr-auto text-sm text-mute">
            {toast || (isHost ? `${claimed} of ${meta.teams.length} franchises claimed` : `Waiting for ${host?.name ?? 'the host'} to start`)}
          </span>
          {isHost && (
            <Button variant="brass" className="font-display min-h-14 !px-8 text-2xl font-extrabold uppercase tracking-wide" disabled={!claimed || !data} onClick={() => client.send({ t: 'start' })}>
              Start the auction
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
