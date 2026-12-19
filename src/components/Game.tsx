'use client';
// The auction screen. Renders a room view and turns taps and keys into intents.
// Works the same for solo, shared-screen and online rooms.

import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getSeason } from '../data/load';
import type { TeamId } from '../engine/types';
import type { Control, RoomClient } from '../client/types';
import { bidBlock, nextBidFor } from '../lib/bidding';
import { money } from '../lib/format';
import { teamMeta } from '../lib/squads';
import { setSoundEnabled, sfxBid, sfxGoing, sfxNewLot, sfxSold, sfxUnsold, soundEnabled, unlockAudio } from '../lib/sound';
import { Backdrop } from './Backdrop';
import { InfoTabs, TeamBoard } from './Boards';
import { Results } from './Results';
import { Stage, type Call } from './Stage';
import { Button, Kbd, Paddle, cx } from './ui';

interface Props {
  client: RoomClient;
  controls: Control[];
  roomCode?: string;
  onExit: () => void;
}

export function Game({ client, controls, roomCode, onExit }: Props) {
  const { view, auction, receivedAt, send, error } = client;
  const data = getSeason(view?.settings.season ?? 2027);
  const lot = view?.lot ?? null;
  const mine = useMemo(() => controls.map(c => c.team), [controls]);
  const isHost = client.local || view?.hostId === client.me;
  const [focus, setFocus] = useState<TeamId>(mine[0] ?? data.teams[0]!.id);
  const [sound, setSound] = useState(true);
  const [menu, setMenu] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [showReality, setShowReality] = useState(true);
  const lastSeq = useRef(0);

  useEffect(() => { if (mine.length && !mine.includes(focus)) setFocus(mine[0]!); }, [mine, focus]);
  useEffect(() => { setSound(soundEnabled()); setShowReality(localStorage.getItem('dugout:reality') !== 'off'); }, []);

  // sounds and toasts follow room events
  useEffect(() => {
    const e = view?.event;
    if (!e || e.seq === lastSeq.current) return;
    const first = lastSeq.current === 0;
    lastSeq.current = e.seq;
    if (first) return;
    if (e.kind === 'bid') sfxBid(lot?.bids.length ?? 1, mine.includes(e.team));
    else if (e.kind === 'sold') sfxSold(mine.includes(e.team));
    else if (e.kind === 'unsold') sfxUnsold();
    else if (e.kind === 'lot') sfxNewLot();
    else if (e.kind === 'sim') setToast(`Skipped ${e.lots} lot${e.lots === 1 ? '' : 's'}`);
  }, [view?.event, lot?.bids.length, mine]);

  useEffect(() => { if (error) setToast(error.message); }, [error]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(id);
  }, [toast]);

  const bid = useCallback((c: Control) => {
    if (!lot || !auction) return;
    unlockAudio();
    send({ t: 'bid', team: c.team, amountLakh: nextBidFor(data, lot) }, c.memberId);
  }, [lot, auction, data, send]);

  const pass = useCallback((c: Control) => { unlockAudio(); send({ t: 'pass', team: c.team }, c.memberId); }, [send]);
  const simSet = useCallback(() => { if (isHost) send({ t: 'sim', until: 'set' }); }, [isHost, send]);
  const togglePause = useCallback(() => {
    if (!isHost || !view) return;
    send({ t: view.stage === 'paused' ? 'resume' : 'pause' });
  }, [isHost, view, send]);

  // keyboard: Space bids, P passes, S sims the set, Esc pauses. Shared screen: 1/2/3 bid per player.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey) return;
      if (view?.stage === 'results' || view?.stage === 'lobby') return;
      const k = e.key.toLowerCase();
      const byKey = controls.find(c => c.key === k);
      if (byKey) { e.preventDefault(); bid(byKey); return; }
      if (k === ' ' && controls[0]) { e.preventDefault(); bid(controls[0]); }
      else if (k === 'p') controls.forEach(pass);
      else if (k === 's') simSet();
      else if (k === 'escape') togglePause();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controls, bid, pass, simSet, togglePause, view?.stage]);

  const onCall = useCallback((c: Call) => { if (c !== 'none') sfxGoing(); }, []);

  if (!view || !auction) {
    return <div className="grid min-h-dvh place-items-center text-mute"><Backdrop />Setting up the hall…</div>;
  }

  if (view.stage === 'results') {
    return <Results client={client} data={data} auction={auction} controls={controls} isHost={isHost} onExit={onExit} roomCode={roomCode} />;
  }

  const leader = lot?.leader ? teamMeta(data, lot.leader) : null;
  const heat = Math.min(1, (lot?.bids.length ?? 0) / 10);
  const sold = auction.log.filter(e => e.kind === 'sold').length;

  return (
    <div className="min-h-dvh" onPointerDown={unlockAudio}>
      <Backdrop tint={leader?.colors.primary} intensity={heat} />
      <header className="sticky top-0 z-30 border-b border-line bg-hall/70 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center gap-2 px-4">
          <button onClick={onExit} className="font-display mr-auto flex items-center gap-2 text-2xl font-extrabold uppercase tracking-wide" aria-label="Leave the auction">
            <span className="size-3 rounded-full bg-brass shadow-[0_0_16px_#f2b544]" />Dugout
          </button>
          <span className="hidden text-sm text-mute sm:inline">{sold} sold</span>
          {roomCode && <span className="rounded-lg border border-line px-2 py-1 font-mono text-xs tracking-widest text-mute" title="Room code">{roomCode}</span>}
          {client.status !== 'open' && <span className="rounded-lg bg-ball/20 px-2 py-1 text-xs text-[#ff9aa9]">Reconnecting…</span>}
          <Button variant="quiet" className="!px-2.5" aria-pressed={sound} aria-label={sound ? 'Mute sound' : 'Turn sound on'} onClick={() => { unlockAudio(); setSound(!sound); setSoundEnabled(!sound); }}>
            <SoundIcon on={sound} />
          </Button>
          {isHost && (
            <Button variant="quiet" className="!px-2.5" onClick={togglePause} aria-label={view.stage === 'paused' ? 'Resume' : 'Pause'}>
              {view.stage === 'paused' ? <PlayIcon /> : <PauseIcon />}
            </Button>
          )}
          <div className="relative">
            <Button variant="quiet" className="!px-2.5" aria-expanded={menu} aria-label="More" onClick={() => setMenu(!menu)}><DotsIcon /></Button>
            <AnimatePresence>
              {menu && (
                <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="absolute right-0 top-12 z-40 grid w-64 gap-1 rounded-2xl border border-line bg-hall-2 p-2 shadow-2xl" onClick={() => setMenu(false)}>
                  {isHost && <MenuItem onClick={simSet} hint="S">Skip the rest of this set</MenuItem>}
                  {isHost && <MenuItem onClick={() => send({ t: 'sim', until: 'end' })}>Skip to the results</MenuItem>}
                  {isHost && <SpeedPicker value={view.settings.speed} onChange={speed => send({ t: 'settings', settings: { speed } })} />}
                  <MenuItem onClick={() => { const v = !showReality; setShowReality(v); localStorage.setItem('dugout:reality', v ? 'on' : 'off'); }}>
                    {showReality ? 'Hide' : 'Show'} what really happened
                  </MenuItem>
                  <MenuItem onClick={onExit}>Leave</MenuItem>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </header>

      <AnimatePresence>
        {auction.round === 2 && <RoundBanner key="r2" />}
      </AnimatePresence>

      <main className="mx-auto grid max-w-[1400px] grid-cols-[minmax(0,1fr)] gap-4 px-4 pb-44 pt-4 lg:grid-cols-[300px_minmax(0,1fr)_340px] lg:pb-10">
        <div className="order-2 min-w-0 lg:order-1">
          <TeamBoard data={data} auction={auction} lot={lot} members={view.members} mine={mine} passed={view.passed} picked={focus} onPick={setFocus} />
        </div>
        <div className="order-1 grid min-w-0 content-start gap-3 lg:order-2">
          {lot && <Stage data={data} auction={auction} lot={lot} view={view} receivedAt={receivedAt} onCall={onCall} showReality={showReality} />}
          {controls.length > 0 && lot && (
            <Dock data={data} client={client} controls={controls} onBid={bid} onPass={pass} canSim={isHost} onSim={simSet} />
          )}
          {!controls.length && <p className="text-center text-sm text-mute">You’re watching. Franchises are claimed in the lobby before the auction starts.</p>}
        </div>
        <div className="order-3 min-w-0">
          <InfoTabs data={data} auction={auction} focus={focus} setFocus={setFocus} mine={mine} />
        </div>
      </main>

      <AnimatePresence>
        {toast && (
          <motion.div role="status" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            className="fixed bottom-36 left-1/2 z-50 -translate-x-1/2 rounded-full border border-line bg-hall-2 px-4 py-2 text-sm shadow-xl lg:bottom-8">
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Dock({ data, client, controls, onBid, onPass, canSim, onSim }: { data: ReturnType<typeof getSeason>; client: RoomClient; controls: Control[]; onBid: (c: Control) => void; onPass: (c: Control) => void; canSim: boolean; onSim: () => void }) {
  const { view, auction } = client;
  const lot = view!.lot!;
  const next = nextBidFor(data, lot);
  const open = view!.stage === 'bidding' && lot.status === 'open';
  const multi = controls.length > 1;
  return (
    <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-hall/85 px-4 pt-3 backdrop-blur-xl lg:static lg:rounded-[24px] lg:border lg:bg-hall-2/55 lg:p-3">
      <div className="mx-auto max-w-[720px]">
      <div className={cx('grid gap-2', controls.length === 2 && 'sm:grid-cols-2', controls.length === 3 && 'sm:grid-cols-3')}>
        {controls.map(c => {
          const t = teamMeta(data, c.team);
          const block = bidBlock(data, auction!, lot, c.team);
          const passed = view!.passed.includes(c.team);
          const leading = lot.leader === c.team;
          const disabled = !open || !!block;
          return (
            <div key={c.team} className="flex gap-2">
              <motion.button
                whileTap={disabled ? undefined : { scale: 0.96, y: 2 }}
                onClick={() => onBid(c)}
                disabled={disabled}
                className={cx('relative flex min-h-16 flex-1 items-center gap-3 overflow-hidden rounded-2xl px-3 text-left shadow-[inset_0_-4px_0_rgb(0_0_0/0.25)] transition-opacity', disabled && 'opacity-45')}
                style={{ background: t.colors.primary, color: t.colors.onPrimary }}
                aria-label={block ? `${t.id}: ${block}` : `Bid ${money(next)} for ${t.name}`}
              >
                <Paddle label={t.id} color={t.colors.onPrimary} on={t.colors.primary} size={34} />
                <span className="min-w-0 flex-1">
                  <span className={cx('font-display block font-extrabold uppercase leading-none', multi ? 'text-[22px]' : 'text-[28px]')}>
                    {!open ? (lot.status === 'sold' ? (leading ? 'Yours!' : 'Sold') : lot.status === 'unsold' ? 'Unsold' : 'Paused') : leading ? 'You lead' : block ?? `Bid ${money(next)}`}
                  </span>
                  {multi && <span className="block truncate text-xs font-semibold opacity-80">{t.name}</span>}
                </span>
                {c.key ? <Kbd>{c.key.toUpperCase()}</Kbd> : <Kbd>Space</Kbd>}
              </motion.button>
              <Button variant="ghost" className="min-h-16 !rounded-2xl !px-3.5" disabled={!open || passed || leading} onClick={() => onPass(c)} aria-label={`Pass on this player for ${t.id}`}>
                <span className="flex flex-col items-center leading-tight">
                  <span>{passed ? 'Out' : 'Pass'}</span>
                  {!multi && <Kbd>P</Kbd>}
                </span>
              </Button>
            </div>
          );
        })}
      </div>
        {canSim && (
          <div className="flex items-center justify-between gap-2 pb-1 text-sm text-mute">
            <span className="hidden md:inline">{multi ? controls.map(c => c.key).join(' / ') + ' bid' : 'Space bid'} · P pass · S skip set · Esc pause</span>
            <button onClick={onSim} className="ml-auto min-h-9 rounded-lg px-2 font-semibold text-mute underline-offset-4 hover:text-chalk hover:underline">Skip the rest of this set</button>
          </div>
        )}
      </div>
    </div>
  );
}

function RoundBanner() {
  const [show, setShow] = useState(true);
  useEffect(() => { const id = setTimeout(() => setShow(false), 3200); return () => clearTimeout(id); }, []);
  if (!show) return null;
  return (
    <motion.div initial={{ opacity: 0, y: -12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="mx-auto mt-3 max-w-[720px] px-4">
      <div className="rounded-2xl border border-brass/40 bg-brass/10 px-4 py-3 text-center">
        <span className="font-display text-xl font-bold uppercase tracking-wide text-brass">Accelerated round</span>
        <span className="block text-sm text-mute">Unsold players come back. The hammer falls faster.</span>
      </div>
    </motion.div>
  );
}

function MenuItem({ children, onClick, hint }: { children: React.ReactNode; onClick: () => void; hint?: string }) {
  return (
    <button onClick={onClick} className="flex min-h-11 items-center justify-between rounded-xl px-3 text-left text-sm font-medium hover:bg-hall-3">
      {children}{hint && <Kbd>{hint}</Kbd>}
    </button>
  );
}

function SpeedPicker({ value, onChange }: { value: string; onChange: (s: 'normal' | 'fast' | 'turbo') => void }) {
  return (
    <div className="flex items-center gap-1 rounded-xl px-3 py-1.5 text-sm" onClick={e => e.stopPropagation()}>
      <span className="mr-auto text-mute">Hammer</span>
      {(['normal', 'fast', 'turbo'] as const).map(s => (
        <button key={s} onClick={() => onChange(s)} className={cx('min-h-8 rounded-lg px-2 capitalize', value === s ? 'bg-brass text-hall font-semibold' : 'hover:bg-hall-3')}>{s}</button>
      ))}
    </div>
  );
}

const icon = 'size-5';
function SoundIcon({ on }: { on: boolean }) {
  return (
    <svg className={icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" stroke="none" />
      {on ? <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /> : <path d="M17 9l5 6M22 9l-5 6" />}
    </svg>
  );
}
function PauseIcon() { return <svg className={icon} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>; }
function PlayIcon() { return <svg className={icon} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5l12 7-12 7z" /></svg>; }
function DotsIcon() { return <svg className={icon} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>; }
