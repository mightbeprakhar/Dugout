'use client';
// The auction screen. Renders a room view and turns taps and keys into intents.
// Works the same for solo, shared-screen and online rooms.

import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSeason } from '../client/useSeason';
import { bidStep } from '../engine/auction';
import type { SeasonData, TeamId } from '../engine/types';
import type { Control, RoomClient } from '../client/types';
import type { RoomView } from '../room/protocol';
import { bidBlock, nextBidFor } from '../lib/bidding';
import { money } from '../lib/format';
import { teamMeta } from '../lib/squads';
import { skipWarning, type SkipWarning } from '../lib/skip';
import { useStars } from '../client/useStars';
import { setSoundEnabled, sfxBid, sfxGoing, sfxNewLot, sfxSold, sfxUnsold, soundEnabled, unlockAudio } from '../lib/sound';
import { Backdrop } from './Backdrop';
import { InfoTabs, TeamBoard } from './Boards';
import { Results } from './Results';
import { Stage, type Call } from './Stage';
import { PlayerSheetProvider, usePlayerCard } from './PlayerSheet';
import { Button, Kbd, Paddle, cx } from './ui';

interface Props {
  client: RoomClient;
  controls: Control[];
  roomCode?: string;
  onExit: () => void;
}

export function Game(props: Props) {
  const data = useSeason(props.client.view?.settings.season);
  if (!data) return <div className="grid min-h-dvh place-items-center text-mute"><Backdrop />Setting up the hall…</div>;
  return <PlayerSheetProvider data={data}><GameScreen {...props} data={data} /></PlayerSheetProvider>;
}

/** Whose call a pending Right to Match is: the old team (claim, match) or the winning bidder (raise). */
const rtmActorOf = (lot: RoomView['lot']) => (lot?.status === 'rtm' && lot.rtm ? (lot.rtm.stage === 'raise' ? lot.leader : lot.rtm.team) : null);

function GameScreen({ client, controls, roomCode, onExit, data }: Props & { data: SeasonData }) {
  const { view, auction, receivedAt, send, error } = client;
  const lot = view?.lot ?? null;
  const mine = useMemo(() => controls.map(c => c.team), [controls]);
  const isHost = client.local || view?.hostId === client.me;
  const [focus, setFocus] = useState<TeamId>(mine[0] ?? data.teams[0]!.id);
  const [sound, setSound] = useState(true);
  const [menu, setMenu] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [showReality, setShowReality] = useState(false);
  const [raiseTo, setRaiseTo] = useState(0);
  const lastSeq = useRef(0);
  const openCard = usePlayerCard();
  // Online rooms: auto-pass and stars (a shared screen has nobody to wait for).
  const online = !client.local;
  const stars = useStars(client);
  const meMember = view?.members.find(m => m.id === client.me);
  const myAuto = online && controls.length === 1 ? meMember?.autoPass ?? null : null;
  const setAuto = useCallback((on: boolean) => { if (controls[0]) send({ t: 'autopass', team: controls[0].team, on }); }, [controls, send]);
  const rtmActor = rtmActorOf(lot);
  const rtmControl = controls.find(c => c.team === rtmActor) ?? null;

  // final-raise stepper starts one step above the hammer price
  useEffect(() => {
    if (lot?.rtm?.stage === 'raise') setRaiseTo(lot.rtm.priceLakh + bidStep(data, lot.rtm.priceLakh));
  }, [lot?.rtm?.stage, lot?.rtm?.priceLakh, data]);

  useEffect(() => { if (mine.length && !mine.includes(focus)) setFocus(mine[0]!); }, [mine, focus]);
  useEffect(() => { setSound(soundEnabled()); setShowReality(localStorage.getItem('dugout:reality') === 'on'); }, []);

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
    else if (e.kind === 'rtm') sfxGoing();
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
  /** Right to Match: yes = use it / raise to raiseTo; no = let him go / no raise. */
  const rtm = useCallback((yes: boolean) => {
    if (!rtmControl || !lot?.rtm) return;
    unlockAudio();
    send(lot.rtm.stage === 'raise' ? { t: 'rtm', team: rtmControl.team, toLakh: yes ? raiseTo : null } : { t: 'rtm', team: rtmControl.team, use: yes }, rtmControl.memberId);
  }, [rtmControl, lot?.rtm, raiseTo, send]);
  // Skipping makes every human franchise pass, so say what that costs before doing it.
  const [skip, setSkip] = useState<(SkipWarning & { until: 'set' | 'end' }) | null>(null);
  const requestSkip = useCallback((until: 'set' | 'end') => {
    if (!isHost || !auction) return;
    const w = skipWarning(data, auction, mine, until);
    if (w.ask) setSkip({ ...w, until });
    else send({ t: 'sim', until });
  }, [isHost, auction, data, mine, send]);
  const simSet = useCallback(() => requestSkip('set'), [requestSkip]);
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
      if (view?.stage === 'rtm') {
        if (k === ' ' || k === rtmControl?.key) { e.preventDefault(); rtm(true); }
        else if (k === 'p') rtm(false);
        else if (k === 's') simSet();
        else if (k === 'escape') togglePause();
        return;
      }
      const byKey = controls.find(c => c.key === k);
      if (byKey) { e.preventDefault(); bid(byKey); return; }
      if (k === ' ' && controls[0]) { e.preventDefault(); bid(controls[0]); }
      else if (k === 'p') controls.forEach(pass);
      else if (k === 's') simSet();
      else if (k === 'i' && lot) openCard(lot.playerId);
      else if (k === 'escape') togglePause();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [controls, bid, pass, simSet, togglePause, view?.stage, rtm, rtmControl, lot, openCard]);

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
                  {isHost && <MenuItem onClick={() => requestSkip('end')}>Skip to the results</MenuItem>}
                  {isHost && <SpeedPicker value={view.settings.speed} onChange={speed => send({ t: 'settings', settings: { speed } })} />}
                  {online && controls.length === 1 && (
                    <MenuItem onClick={() => setAuto(!myAuto)}>{myAuto ? 'Stop auto-pass' : 'Auto-pass (keeps ★ and roles you need)'}</MenuItem>
                  )}
                  <MenuItem onClick={() => { const v = !showReality; setShowReality(v); localStorage.setItem('dugout:reality', v ? 'on' : 'off'); }}>
                    {showReality ? 'Hide' : 'Show'} what really happened
                  </MenuItem>
                  <MenuItem onClick={() => window.open('/credits', '_blank', 'noopener')}>Photo credits</MenuItem>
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
          {controls.length > 0 && lot && (rtmControl && lot.rtm ? (
            <RtmDock data={data} lot={lot} control={rtmControl} multi={controls.length > 1} raiseTo={raiseTo} setRaiseTo={setRaiseTo} onDecide={rtm} />
          ) : (
            <Dock data={data} client={client} controls={controls} onBid={bid} onPass={pass} canSim={isHost} onSim={simSet} />
          ))}
          {myAuto && (
            <div role="status" className="flex items-center justify-between gap-3 rounded-2xl border border-[#ff9aa9]/40 bg-hall-2/70 px-4 py-2 text-sm">
              <span>{myAuto === 'away' ? 'You’ve been away, so you’re passing on every lot.' : 'Auto-pass is on: passing unless a player is starred or you still need his role.'}</span>
              <Button variant="ghost" className="flex-none" onClick={() => setAuto(false)}>{myAuto === 'away' ? 'I’m back' : 'Stop'}</Button>
            </div>
          )}
          {!controls.length && <p className="text-center text-sm text-mute">You’re watching. Franchises are claimed in the lobby before the auction starts.</p>}
        </div>
        <div className="order-3 min-w-0">
          <InfoTabs data={data} auction={auction} focus={focus} setFocus={setFocus} mine={mine} stars={online && controls.length ? stars : undefined} />
        </div>
      </main>

      <AnimatePresence>
        {skip && (
          <ConfirmDialog key="skip" title={skip.title} lines={skip.lines} confirm={skip.confirm}
            onCancel={() => setSkip(null)}
            onConfirm={() => { send({ t: 'sim', until: skip.until }); setSkip(null); }} />
        )}
      </AnimatePresence>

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

/** Right to Match controls for the team whose call it is. */
function RtmDock({ data, lot, control, multi, raiseTo, setRaiseTo, onDecide }: {
  data: SeasonData; lot: NonNullable<RoomView['lot']>; control: Control; multi: boolean;
  raiseTo: number; setRaiseTo: (n: number) => void; onDecide: (yes: boolean) => void;
}) {
  const r = lot.rtm!;
  const t = teamMeta(data, control.team);
  const max = r.maxRaiseLakh ?? r.priceLakh;
  const minRaise = r.priceLakh + bidStep(data, r.priceLakh);
  const step = (dir: 1 | -1) => {
    let x = raiseTo;
    if (dir > 0) x = Math.min(max, x + bidStep(data, x));
    else { let prev = minRaise; while (prev + bidStep(data, prev) < x) prev += bidStep(data, prev); x = Math.max(minRaise, prev); }
    setRaiseTo(x);
  };
  const yesLabel = r.stage === 'raise' ? `Raise to ${money(raiseTo)}` : r.stage === 'claim' ? `Use RTM · ${money(r.priceLakh)}` : `Match ${money(r.priceLakh)}`;
  const noLabel = r.stage === 'raise' ? 'No raise' : 'Let him go';
  const canRaise = r.stage !== 'raise' || max >= minRaise;
  return (
    <div className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-brass/40 bg-hall/90 px-4 pt-3 backdrop-blur-xl lg:static lg:rounded-[24px] lg:border lg:bg-hall-2/70 lg:p-3">
      <div className="mx-auto grid max-w-[720px] gap-2">
        <p className="text-sm text-chalk/85">
          <b className="text-brass">{multi ? `${t.id}: ` : ''}{r.stage === 'raise' ? 'Your final raise.' : 'Right to Match.'}</b>{' '}
          {r.stage === 'claim' ? `Keep him at the hammer price with one of your RTM cards.` : r.stage === 'raise' ? `The old franchise will match. Raise once, and they must match your new price to keep him.` : `They raised. Match it to keep him.`}
        </p>
        {r.stage === 'raise' && canRaise && (
          <div className="flex items-center gap-2">
            <Button variant="ghost" className="min-h-12 !rounded-xl !px-4 text-xl" onClick={() => step(-1)} disabled={raiseTo <= minRaise} aria-label="Lower the raise">−</Button>
            <span className="font-display tabular flex-1 text-center text-3xl font-extrabold text-brass">{money(raiseTo)}</span>
            <Button variant="ghost" className="min-h-12 !rounded-xl !px-4 text-xl" onClick={() => step(1)} disabled={raiseTo >= max} aria-label="Raise more">+</Button>
          </div>
        )}
        <div className="flex gap-2">
          <motion.button whileTap={{ scale: 0.96, y: 2 }} onClick={() => onDecide(true)} disabled={!canRaise}
            className={cx('font-display flex min-h-16 flex-1 items-center justify-center gap-3 rounded-2xl px-3 text-[24px] font-extrabold uppercase shadow-[inset_0_-4px_0_rgb(0_0_0/0.25)]', !canRaise && 'opacity-45')}
            style={{ background: t.colors.primary, color: t.colors.onPrimary }}>
            {yesLabel} <Kbd>{control.key?.toUpperCase() ?? 'Space'}</Kbd>
          </motion.button>
          <Button variant="ghost" className="min-h-16 !rounded-2xl !px-4" onClick={() => onDecide(false)}>
            <span className="flex flex-col items-center leading-tight"><span>{noLabel}</span><Kbd>P</Kbd></span>
          </Button>
        </div>
      </div>
    </div>
  );
}

function Dock({ data, client, controls, onBid, onPass, canSim, onSim }: { data: SeasonData; client: RoomClient; controls: Control[]; onBid: (c: Control) => void; onPass: (c: Control) => void; canSim: boolean; onSim: () => void }) {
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
                    {!open ? (lot.status === 'sold' ? (leading ? 'Yours!' : 'Sold') : lot.status === 'unsold' ? 'Unsold' : lot.status === 'rtm' ? 'RTM call' : 'Paused') : leading ? 'You lead' : block ?? `Bid ${money(next)}`}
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

/** An in-app confirm: Esc or the backdrop cancels, focus starts on Cancel so Space can't skip by accident. */
function ConfirmDialog({ title, lines, confirm, onConfirm, onCancel }: { title: string; lines: string[]; confirm: string; onConfirm: () => void; onCancel: () => void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // Capture phase, so the game's own shortcuts (Space bids, Esc pauses) don't fire underneath.
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
      else if (e.key === ' ' || e.key.length === 1) e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-end p-3 sm:place-items-center" role="presentation">
      <motion.div aria-hidden="true" className="absolute inset-0 bg-black/60" onClick={onCancel}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} />
      <motion.div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body"
        initial={{ opacity: 0, y: 24, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, transition: { duration: 0.15 } }}
        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        className="relative w-full max-w-md rounded-[24px] border border-line bg-hall-2 p-5 shadow-2xl">
        <h2 id="confirm-title" className="font-display text-3xl font-extrabold uppercase leading-none">{title}</h2>
        <div id="confirm-body" className="mt-3 grid gap-1.5 text-[15px]">
          {lines.map((l, i) => <p key={l} className={i > 0 ? 'font-semibold text-[#ff9aa9]' : undefined}>{l}</p>)}
        </div>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button ref={cancel} variant="quiet" className="min-h-12" onClick={onCancel}>Cancel</Button>
          <Button variant="brass" className="min-h-12" onClick={onConfirm}>{confirm}</Button>
        </div>
      </motion.div>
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
