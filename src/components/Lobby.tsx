'use client';
// Before the hammer: share the room, claim franchises, host picks the settings and starts.

import { useEffect, useState } from 'react';
import type { RoomClient } from '../client/types';
import { useRoomSeason } from '../client/useSeason';
import { getSeasonMeta } from '../data/catalog';
import { isDraft, seasonTitle } from '../data/draft';
import { Backdrop } from './Backdrop';
import { SeasonPicker } from './SeasonPicker';
import { CantBidChoice, DraftOptions, RealismSlider, RetentionChoice, SpeedChoice, TakeoverChoice } from './SettingsFields';
import { VisibilityChoice } from './TwoChoice';
import { saveCantBid } from '../lib/identity';
import { TeamTile } from './TeamTile';
import { ChatPanel } from './Chat';
import { PeopleList } from './People';
import { BottomBar, Button, FramePanel, HeaderBar, SectionTitle, Wordmark } from './ui';
import { useWide } from '../client/useWide';

export function Lobby({ client, code, onExit }: { client: RoomClient; code: string; onExit: () => void }) {
  const view = client.view!;
  const data = useRoomSeason(view.settings);
  const meta = getSeasonMeta(view.settings.season);
  const isHost = view.hostId === client.me;
  const all = isDraft(view.settings.season);
  const me = view.members.find(m => m.id === client.me);
  const host = view.members.find(m => m.id === view.hostId);
  const watching = !!me?.role;
  const wide = useWide();
  const claimed = view.members.filter(m => m.team).length;
  const [shareMsg, setShareMsg] = useState('');
  const [toast, setToast] = useState('');

  useEffect(() => { if (client.error) { setToast(client.error.message); const id = setTimeout(() => setToast(''), 2400); return () => clearTimeout(id); } }, [client.error]);

  const share = async () => {
    const url = `${window.location.origin}/room/${code}`;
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
      <HeaderBar home={<Wordmark onClick={onExit} label="Leave the room" />} sub={['Indian Premier League', `Online room · ${seasonTitle(meta.season)}`]}>
        <span className="text-sm font-semibold text-fg-2" aria-live="polite">{shareMsg}</span>
        <Button variant="secondary" onClick={share}>Invite friends</Button>
      </HeaderBar>
      <main className="mx-auto max-w-[1440px] px-4 pt-6 lg:px-8 lg:pt-8">
        <section className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <p className="text-sm font-semibold text-cyan lg:text-[15px]">Room code</p>
            <p className="text-[64px] font-bold leading-[0.9] tracking-[0.12em] lg:text-[96px]">{code}</p>
            <p className="mt-2 text-sm font-semibold text-fg-2">{view.settings.visibility === 'public' ? 'Public: anyone can find it on the Live rooms list' : 'Private: people need the code or the link'}</p>
            {wide && <ChatPanel client={client} open className="mt-4" listClass="h-40" />}
          </div>
          <div className="grid content-start gap-4">
            <PeopleList client={client} />
            {!wide && <ChatPanel client={client} />}
          </div>
        </section>

        <SectionTitle className="mb-3 mt-8" title={isHost ? 'Pick the auction' : `The auction: ${seasonTitle(meta.season)}`} sub={isHost ? 'Everyone replays the same night, or drafts from every IPL player. Franchises change with the era' : 'The host picks the season'} />
        <SeasonPicker value={view.settings.season} disabled={!isHost} compact onChange={season => client.send({ t: 'settings', settings: { season } })} />

        <SectionTitle className="mb-3 mt-8" title={me?.team ? `You’ve got ${me.team}` : 'Claim a franchise'} sub={me?.team ? 'Tap it again to let it go. Franchises nobody claims are run by the AI' : watching ? 'You’re watching. Claim an open one to play; the AI runs the rest' : 'Franchises nobody claims are run by the AI'} />
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {!data && meta.teams.map(t => <div key={t.id} className="frame h-[92px] animate-pulse" />)}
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

        <FramePanel className="mt-8 grid gap-5 p-5 sm:grid-cols-2">
          {all && <DraftOptions season={view.settings.season} rules={view.settings.draft} disabled={!isHost} onSeason={season => client.send({ t: 'settings', settings: { season } })} onRules={draft => client.send({ t: 'settings', settings: { draft: { ...view.settings.draft!, ...draft } } })} />}
          {!all && <RealismSlider value={view.settings.realism} disabled={!isHost} onChange={realism => client.send({ t: 'settings', settings: { realism } })} />}
          <SpeedChoice value={view.settings.speed} disabled={!isHost} onChange={speed => client.send({ t: 'settings', settings: { speed } })} />
          {!all && (
            <div className="sm:col-span-2">
              <RetentionChoice season={view.settings.season} value={view.settings.retentions ?? 'real'} disabled={!isHost} onChange={retentions => client.send({ t: 'settings', settings: { retentions } })} />
            </div>
          )}
          {view.online && <VisibilityChoice value={view.settings.visibility ?? 'private'} disabled={!isHost} onChange={visibility => client.send({ t: 'settings', settings: { visibility } })} />}
          {view.online && <TakeoverChoice value={view.settings.takeovers ?? 'ask'} disabled={!isHost} onChange={takeovers => client.send({ t: 'settings', settings: { takeovers } })} />}
          <div className="sm:col-span-2">
            <CantBidChoice value={me?.cantBid ?? 'speed'} note="Your own choice, not the host’s" onChange={mode => { saveCantBid(mode); client.send({ t: 'cantBid', mode }); }} />
          </div>
        </FramePanel>
      </main>

      <BottomBar>
        <span className="mr-auto min-w-0 truncate text-sm font-semibold text-fg-2">
          {toast || (isHost ? <>{claimed}/{meta.teams.length}<span className="hidden sm:inline"> franchises</span> claimed</> : `Waiting for ${host?.name ?? 'the host'} to start`)}
        </span>
        {view.online && !isHost && !watching && <Button className="min-h-14 flex-none" onClick={() => client.send({ t: 'spectate' })}>Just watch</Button>}
        {isHost && (
          <Button variant="primary" className="min-h-14 flex-none !px-6 text-xl lg:!px-10 lg:text-2xl" disabled={!claimed || !data} onClick={() => client.send({ t: 'start' })}>
            Start the auction
          </Button>
        )}
      </BottomBar>
    </div>
  );
}
