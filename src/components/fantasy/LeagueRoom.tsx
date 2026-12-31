'use client';
// A fantasy league's auction room, before and after the bidding. The bidding itself is the ordinary game screen.

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { RoomClient } from '../../client/types';
import { useRoomSeason } from '../../client/useSeason';
import type { PublicAuction } from '../../room/protocol';
import { leagueYear } from '../../data/league';
import { money } from '../../lib/format';
import { saveCantBid } from '../../lib/identity';
import { squadOf } from '../../lib/squads';
import { Backdrop } from '../Backdrop';
import { ChatPanel } from '../Chat';
import { CantBidChoice, SpeedChoice } from '../SettingsFields';
import { BRow, BTable, BottomBar, Button, FramePanel, HeaderBar, SectionTitle, TeamCode, Wordmark } from '../ui';
import { Promised } from './Shell';

const linkOf = (l: { code: string; mode: string }) => `/fantasy/league?code=${l.code}${l.mode === 'practice' ? '&mode=practice' : ''}`;

export function LeagueLobby({ client, code }: { client: RoomClient; code: string }) {
  const view = client.view!, l = view.settings.league!, data = useRoomSeason(view.settings), me = view.members.find(m => m.id === client.me), isHost = view.hostId === client.me;
  const owners = view.members.filter(m => m.team), here = owners.filter(m => m.online).length, bots = l.clubs.length - owners.length;
  const [toast, setToast] = useState('');
  useEffect(() => { if (client.error) { setToast(client.error.message); const id = setTimeout(() => setToast(''), 2400); return () => clearTimeout(id); } }, [client.error]);
  return (
    <div className="min-h-dvh pb-36">
      <Backdrop />
      <HeaderBar home={<Wordmark href={linkOf(l)} label="Back to the league" />} sub={['Fantasy league auction', `IPL ${leagueYear(view.settings.season)} players`]} />
      <main className="mx-auto grid max-w-[1000px] grid-cols-[minmax(0,1fr)] gap-6 px-4 pt-6 lg:px-8">
        <section>
          <p className="text-sm font-semibold text-cyan">Room {code}</p>
          <h1 className="mt-1 text-[40px] font-bold leading-[0.95] lg:text-[56px]">{here < owners.length ? `Waiting for ${owners.length - here}` : 'Everyone’s here'}</h1>
          <p className="copy mt-3 max-w-[60ch] text-lg text-fg-2">{l.clubs.length} clubs, {money(l.purseLakh)} each, up to {l.squad} players and 8 from overseas. {data ? `${data.pool.length} players go under the hammer.` : ''} Anyone nobody buys can be picked up in the season.</p>
        </section>
        <BTable cols="4rem minmax(0,1fr) 5rem" head={['Club', 'Owner', '']} label="Owners">
          {owners.map(m => <BRow key={m.id} className="min-h-12"><TeamCode id={m.team!} colors={data?.teams.find(t => t.id === m.team)?.colors ?? { primary: '#fff', onPrimary: '#000' }} /><span className="truncate text-[17px] font-semibold">{m.name}{m.id === client.me && ' (you)'}{m.id === view.hostId && ' · host'}</span><span className={m.online ? 'text-right text-sm font-bold text-good' : 'text-right text-sm font-semibold text-muted'}>{m.online ? 'Here' : 'Not yet'}</span></BRow>)}
          {bots > 0 && <BRow className="min-h-12 !grid-cols-1"><span className="copy text-fg-2">{bots} computer clubs</span></BRow>}
        </BTable>
        <FramePanel className="grid gap-5 p-5 sm:grid-cols-2">
          <SpeedChoice value={view.settings.speed} disabled={!isHost} onChange={speed => client.send({ t: 'settings', settings: { speed } })} />
          <CantBidChoice value={me?.cantBid ?? 'speed'} note="Your own choice, not the host’s" onChange={mode => { saveCantBid(mode); client.send({ t: 'cantBid', mode }); }} />
        </FramePanel>
        <ChatPanel client={client} />
      </main>
      <BottomBar>
        <span className="copy mr-auto min-w-0 text-sm text-fg-2">{toast || (isHost ? (here < owners.length ? 'The computer bids for anyone who isn’t here' : 'Ready when you are') : `Waiting for ${view.members.find(m => m.id === view.hostId)?.name ?? 'the host'} to start`)}</span>
        {isHost && <Button variant="primary" className="min-h-14 flex-none !px-6 text-xl" disabled={!data} onClick={() => client.send({ t: 'start' })}>Start the auction</Button>}
      </BottomBar>
    </div>
  );
}

export function LeagueDone({ client, auction }: { client: RoomClient; auction: PublicAuction }) {
  const router = useRouter(), view = client.view!, l = view.settings.league!, data = useRoomSeason(view.settings), mine = view.members.find(m => m.id === client.me)?.team;
  const clubs = Object.values(auction.teams).sort((a, b) => Number(b.id === mine) - Number(a.id === mine));
  return (
    <div className="min-h-dvh">
      <Backdrop />
      <HeaderBar home={<Wordmark href={linkOf(l)} label="Back to the league" />} sub={['Fantasy league auction', 'Finished']} />
      <main className="mx-auto grid max-w-[1000px] grid-cols-[minmax(0,1fr)] gap-6 px-4 pt-6 lg:px-8">
        <section>
          <p className="text-sm font-semibold text-cyan">Hammer’s down</p>
          <h1 className="mt-1 text-[40px] font-bold leading-[0.95] lg:text-[56px]">{mine ? 'Your squad is ready' : 'The squads are ready'}</h1>
          <p className="copy mt-3 max-w-[60ch] text-lg text-fg-2">They’re in the league now. Pick your eleven there, and trade or pick up players between gameweeks.</p>
          <Button variant="primary" onClick={() => router.push(linkOf(l))} className="mt-4 min-h-14 !px-7 text-xl">Go to the league</Button>
        </section>
        {clubs.map(t => { const owner = view.members.find(m => m.team === t.id), meta = data?.teams.find(x => x.id === t.id), squad = data ? squadOf(data, auction, t.id) : []; return (
          <section key={t.id}>
            <SectionTitle size="md" title={<>{meta && <TeamCode id={t.id} colors={meta.colors} className="mr-2" />}{owner?.name ?? 'Computer'}</>} sub={`${squad.length} players · ${money(t.startPurseLakh - t.purseLakh)} spent`} className="mb-2.5" />
            <BTable cols="3rem minmax(0,1fr) 6rem" head={['', 'Player', 'Price']} label={`${owner?.name ?? 'Computer'}’s squad`}>
              {squad.sort((a, b) => (b.priceLakh ?? 0) - (a.priceLakh ?? 0)).map(p => <BRow key={p.playerId} className="min-h-11"><span className="text-sm font-bold text-fg-2">{p.role === 'PACE' || p.role === 'SPIN' ? 'BOWL' : p.role}</span><span className="truncate text-[17px] font-semibold">{p.name}</span><span className="tabular text-right font-bold">{money(p.priceLakh ?? 0)}</span></BRow>)}
            </BTable>
          </section>); })}
      </main>
      <Promised />
    </div>
  );
}
