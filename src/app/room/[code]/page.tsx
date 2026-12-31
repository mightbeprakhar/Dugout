'use client';
// An online room: name → lobby (claim franchises) → live auction → results and vote.

import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { use, useEffect, useMemo, useState } from 'react';
import { Backdrop } from '../../../components/Backdrop';
import { Loading } from '../../../components/Loading';
import { Lobby } from '../../../components/Lobby';
import { useOnlineRoom } from '../../../client/useOnlineRoom';
import { Button } from '../../../components/ui';
import type { Control } from '../../../client/types';
import { memberId, savedName, savedSeat, saveName } from '../../../lib/identity';

/** The hall (engine, motion, results) downloads while everyone's in the lobby; a fantasy league's screens only for a league. */
const hall = () => import('../../../components/Game'), league = () => import('../../../components/fantasy/LeagueRoom');
const loading = () => <Loading />;
const Game = dynamic(() => hall().then(m => m.Game), { ssr: false, loading });
const LeagueLobby = dynamic(() => league().then(m => m.LeagueLobby), { ssr: false, loading });
const LeagueDone = dynamic(() => league().then(m => m.LeagueDone), { ssr: false, loading });

export default function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = use(params);
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  const [me, setMe] = useState('');
  const [name, setName] = useState<string | null>(null);
  const [watch, setWatch] = useState(false);

  useEffect(() => {
    setWatch(new URLSearchParams(window.location.search).get('watch') === '1');
    const seat = savedSeat(code);
    setMe(seat?.ticket ?? memberId());
    setName(seat?.name || savedName());
  }, [code]);

  if (name === null) return <Shell>Opening room {code}…</Shell>;
  if (!name) return <NameForm code={code} onDone={n => { saveName(n); setName(n.trim()); }} />;
  return <Room code={code} secret={me} name={name} watch={watch} />;
}

function Room({ code, secret, name, watch }: { code: string; secret: string; name: string; watch: boolean }) {
  const router = useRouter();
  const client = useOnlineRoom(code, secret, name, watch);
  const me = client.me;
  const [slow, setSlow] = useState(false);
  const myTeam = client.view?.members.find(m => m.id === me)?.team ?? null;
  const controls: Control[] = useMemo(() => (myTeam ? [{ team: myTeam, memberId: me }] : []), [myTeam, me]);

  useEffect(() => { const id = setTimeout(() => setSlow(true), 5000); return () => clearTimeout(id); }, []);

  const joined = !!client.view;
  useEffect(() => { if (joined) hall().catch(() => {}); }, [joined]); // if it fails now, it's tried again at the start

  // A room created from the home page carries the season and the visibility picked there. The host sets them
  // once, and the address loses them, so a refresh doesn't undo what was changed in the lobby since.
  const v = client.view;
  const { send } = client;
  useEffect(() => {
    if (!v || v.stage !== 'lobby' || v.hostId !== me) return;
    const q = new URLSearchParams(window.location.search);
    const season = Number(q.get('season')), open = q.get('public') === '1';
    if (!season && !open) return;
    window.history.replaceState(null, '', window.location.pathname);
    send({ t: 'settings', settings: { ...(season ? { season } : {}), ...(open ? { visibility: 'public' } : {}) } });
  }, [v, me, send]);

  if (client.refused) {
    return (
      <Shell>
        <span className="block">{client.refused}</span>
        <Button variant="secondary" className="mt-5 min-h-12" onClick={() => router.push('/')}>Back to the home page</Button>
      </Shell>
    );
  }
  if (!client.view) {
    return (
      <Shell>
        <span>Joining room {code}…</span>
        {slow && <span className="copy mt-2 block max-w-[40ch] text-sm text-muted">Still trying to reach the room server. Check your connection; if you’re running Dugout yourself, make sure the room server (wrangler dev) is up.</span>}
      </Shell>
    );
  }
  const isLeague = !!client.view.settings.league;
  if (isLeague && client.view.stage === 'lobby') return <LeagueLobby client={client} code={code} />;
  if (isLeague && client.view.stage === 'results' && client.auction) return <LeagueDone client={client} auction={client.auction} />;
  if (client.view.stage === 'lobby') return <Lobby client={client} code={code} onExit={() => router.push('/')} />;
  return <Game client={client} controls={controls} roomCode={code} wantsTeam={!watch} onExit={() => router.push('/')} />;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center px-6 text-center text-lg font-bold text-fg-2">
      <Backdrop />
      <div>{children}</div>
    </div>
  );
}

function NameForm({ code, onDone }: { code: string; onDone: (n: string) => void }) {
  const [v, setV] = useState('');
  return (
    <div className="grid min-h-dvh place-items-center px-5">
      <Backdrop />
      <form onSubmit={e => { e.preventDefault(); if (v.trim()) onDone(v); }} className="frame grid w-full max-w-md gap-4 p-6">
        <p className="text-sm font-semibold text-cyan">Room <span className="tracking-[0.14em] text-white">{code}</span></p>
        <h1 className="text-[40px] font-bold leading-[0.95]">What should the room call you?</h1>
        <input autoFocus value={v} onChange={e => setV(e.target.value)} maxLength={20} placeholder="Your name" aria-label="Your name"
          className="min-h-14 border-[1.5px] border-frame bg-slot px-4 text-lg font-semibold" />
        <button disabled={!v.trim()} className="chamfer min-h-14 bg-blue text-2xl font-bold enabled:hover:bg-[#2b82e8] disabled:opacity-40">Join the room</button>
      </form>
    </div>
  );
}
