'use client';
// The auction screen. Renders a room view and turns taps and keys into intents.
// Works the same for solo, shared-screen and online rooms.

import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRoomSeason } from '../client/useSeason';
import { bidStep } from '../engine/auction';
import type { SeasonData, TeamId } from '../engine/types';
import type { Control, RoomClient } from '../client/types';
import type { BlockReason, CantBidMode, RoomView } from '../room/protocol';
import { bidBlock, lastOverseasSlot, lotBlock, nextBidFor, type Block } from '../lib/bidding';
import { saveCantBid } from '../lib/identity';
import { money } from '../lib/format';
import { squadOf, teamMeta } from '../lib/squads';
import { skipWarning, type SkipWarning } from '../lib/skip';
import { useStars } from '../client/useStars';
import { setSoundEnabled, sfxBid, sfxGoing, sfxNewLot, sfxSold, sfxUnsold, soundEnabled, unlockAudio } from '../lib/sound';
import { Backdrop } from './Backdrop';
import { BiddingWar, InfoTabs, PurseBoard, PursePhone, SquadTable } from './Boards';
import { Results } from './Results';
import { RetentionScreen, RevealScreen } from './Retention';
import { applyRetentions } from '../engine/retention';
import { Chat, ChatPanel, ReactionBar, Reactions, lastId, unreadAfter } from './Chat';
import { PeopleDialog, TakeoverPanel, TakeoverRequests } from './People';
import { Stage, type Call } from './Stage';
import { PlayerSheetProvider, usePlayerCard } from './PlayerSheet';
import { Button, Footer, FramePanel, HeaderBar, IconButton, Kbd, Wordmark, cx } from './ui';
import { useMinWidth, useWide } from '../client/useWide';
import { getSeasonMeta } from '../data/load';
import { isDraft, seasonTitle, seasonYear } from '../data/draft';

interface Props {
  client: RoomClient;
  controls: Control[];
  roomCode?: string;
  /** Online: came to play, not just to watch, so the open AI teams are on show. */
  wantsTeam?: boolean;
  onExit: () => void;
}

export function Game(props: Props) {
  const base = useRoomSeason(props.client.view?.settings);
  // With a retention round, the auction runs on the season after everyone's retentions.
  const ret = props.client.auction?.retentions;
  const data = useMemo(() => (base && ret ? applyRetentions(base, ret) : base), [base, ret]);
  if (!base || !data) return <Loading />;
  const stage = props.client.view?.stage;
  if ((stage === 'retention' || stage === 'reveal') && props.client.view?.retention) {
    const isHost = props.client.local || props.client.view.hostId === props.client.me;
    const Screen = stage === 'retention' ? RetentionScreen : RevealScreen;
    return <PlayerSheetProvider data={base}><Screen client={props.client} controls={props.controls} base={base} isHost={isHost} onExit={props.onExit} /></PlayerSheetProvider>;
  }
  return <PlayerSheetProvider data={data}><GameScreen {...props} data={data} base={base} /></PlayerSheetProvider>;
}

export function Loading({ text = 'Setting up the hall…' }: { text?: string }) {
  return <div className="grid min-h-dvh place-items-center text-lg font-bold text-fg-2"><Backdrop />{text}</div>;
}

/** Whose call a pending Right to Match is: the old team (claim, match) or the winning bidder (raise). */
const rtmActorOf = (lot: RoomView['lot']) => (lot?.status === 'rtm' && lot.rtm ? (lot.rtm.stage === 'raise' ? lot.leader : lot.rtm.team) : null);

function GameScreen({ client, controls, roomCode, wantsTeam = false, onExit, data, base }: Props & { data: SeasonData; base: SeasonData }) {
  const { view, auction, receivedAt, send, error } = client;
  const lot = view?.lot ?? null;
  const mine = useMemo(() => controls.map(c => c.team), [controls]);
  const isHost = client.local || view?.hostId === client.me;
  const [focus, setFocus] = useState<TeamId>(mine[0] ?? data.teams[0]!.id);
  const [sound, setSound] = useState(true);
  const [menu, setMenu] = useState(false);
  const [people, setPeople] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [wantReality, setShowReality] = useState(false);
  const showReality = wantReality && !data.career; // past a career's first auction there's no real night to compare with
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
  const wide = useWide();
  // Laptops: two columns with everything beside the lot in tabs, then three narrow ones, then three full ones
  // (the mid and full breakpoints in globals.css).
  const three = useMinWidth(1100), full = useMinWidth(1344);
  // Lots a franchise here can't bid on: the reason on the card and button, and a one-time notice per reason.
  const cantBid: CantBidMode = view?.members.find(m => m.id === (controls[0]?.memberId ?? client.me))?.cantBid ?? 'speed';
  const setCantBid = useCallback((mode: CantBidMode) => { saveCantBid(mode); send({ t: 'cantBid', mode }, controls[0]?.memberId); }, [send, controls]);
  const blocks = useMemo(() => (view && auction ? controls.flatMap(c => { const b = lotBlock(data, auction, view, c.team); return b ? [{ team: c.team, block: b }] : []; }) : []), [view, auction, controls, data]);
  const seenBlocks = useRef(new Set<string>());
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    for (const { team, block } of blocks) {
      const k = `${team}:${block.reason}`;
      if (seenBlocks.current.has(k)) continue;
      seenBlocks.current.add(k);
      setNotice(noticeText(block.reason, cantBid, controls.length > 1 ? team : null));
    }
  }, [blocks, cantBid, controls.length]);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 9000);
    return () => clearTimeout(id);
  }, [notice]);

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
      if (e.target instanceof HTMLElement && e.target.closest('[role="log"]')) return; // scrolling the chat with the keyboard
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

  const closePeople = useCallback(() => setPeople(false), []);
  const onCall = useCallback((c: Call) => { if (c !== 'none') sfxGoing(); }, []);

  if (!view || !auction) {
    return <Loading />;
  }

  if (view.stage === 'results') {
    return <Results client={client} data={data} base={base} auction={auction} controls={controls} isHost={isHost} onExit={onExit} roomCode={roomCode} />;
  }

  const sold = auction.log.filter(e => e.kind === 'sold');
  const spent = sold.reduce((a, e) => a + (e.kind === 'sold' ? e.priceLakh : 0), 0);
  const lotIndex = Math.min(auction.cursor + 1, auction.order.length);
  const lotTotal = auction.order.length;
  const meta = getSeasonMeta(data.season);
  const city = meta.venue.split(',').pop()?.trim() ?? meta.venue;
  const board = { data, auction, lot, members: view.members, mine, passed: view.passed, picked: focus, onPick: setFocus };
  const squadTeam = mine.includes(focus) ? focus : mine[0];
  const myPurse = mine[0] ? auction.teams[mine[0]]?.purseLakh ?? 0 : 0;
  const mySquad = mine[0] ? squadOf(data, auction, mine[0]) : [];
  const mySlots = data.rules.squadMax - mySquad.length;
  const myOs = data.rules.overseasMax - mySquad.filter(p => p.overseas).length;
  const standIn = !!meMember?.standIn;
  // a league's auction with other people in it is played to the end
  const together = !!view.settings.league && view.members.filter(m => m.team && !m.standIn).length > 1;
  const chatTab = client.chat ? { latest: lastId(client.chat), unread: (seen: number) => unreadAfter(client.chat, seen, client.me), panel: <Chat client={client} className={three ? 'h-[max(180px,calc(100dvh-680px))]' : 'h-[calc(100dvh-290px)]'} /> } : undefined;
  const starsFor = online && controls.length ? stars : undefined;

  return (
    <div className="min-h-dvh" onPointerDown={unlockAudio}>
      <Backdrop />
      <HeaderBar sticky home={<Wordmark onClick={onExit} label="Leave the auction" compact />} sub={['Indian Premier League', isDraft(data.season) ? seasonTitle(data.season) : `${seasonYear(data.season)} auction · ${city}`]}>
        <span className="whitespace-nowrap text-sm font-semibold text-fg-2 lg:text-base"><span className="lg:hidden">Lot {lotIndex} / {lotTotal}</span><span className="hidden lg:inline">Lot {lotIndex} of {lotTotal}</span></span>
        <span className="hidden whitespace-nowrap text-base font-semibold text-fg-2 xl:inline">{sold.length} sold · {money(spent)} spent</span>
        {roomCode && <span className="hidden border border-frame px-2 py-1 text-sm font-bold tracking-[0.14em] text-fg-2 sm:inline" title="Room code">{roomCode}</span>}
        {client.status !== 'open' && <span className="border border-amber px-2 py-1 text-xs font-bold text-amber">Reconnecting…</span>}
        <IconButton className="hidden sm:grid" aria-pressed={sound} aria-label={sound ? 'Mute sound' : 'Turn sound on'} onClick={() => { unlockAudio(); setSound(!sound); setSoundEnabled(!sound); }}>
          <SoundIcon on={sound} />
        </IconButton>
        {isHost && (
          <IconButton onClick={togglePause} aria-label={view.stage === 'paused' ? 'Resume' : 'Pause'}>
            {view.stage === 'paused' ? <PlayIcon /> : <PauseIcon />}
          </IconButton>
        )}
        <div className="relative">
          <IconButton aria-expanded={menu} aria-label="More" onClick={() => setMenu(!menu)}><DotsIcon /></IconButton>
          <AnimatePresence>
            {menu && (
              <motion.div initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.14 }} className="absolute right-0 top-[52px] z-40 w-80 max-w-[calc(100vw-2rem)]" onClick={() => setMenu(false)}>
                <FramePanel className="grid gap-0.5 bg-[#0a1238] p-2">
                  <MenuItem onClick={() => { unlockAudio(); setSound(!sound); setSoundEnabled(!sound); }} className="sm:hidden">{sound ? 'Mute sound' : 'Turn sound on'}</MenuItem>
                  {view.online && <MenuItem onClick={() => setPeople(true)}>{isHost ? 'People and room settings' : 'People in the room'}</MenuItem>}
                  {isHost && !together && <MenuItem onClick={simSet} hint="S">Skip the rest of this set</MenuItem>}
                  {isHost && !together && <MenuItem onClick={() => requestSkip('end')}>Skip to the results</MenuItem>}
                  {isHost && <SpeedPicker value={view.settings.speed} onChange={speed => send({ t: 'settings', settings: { speed } })} />}
                  {controls.length > 0 && <CantBidPicker value={cantBid} onChange={setCantBid} />}
                  {online && controls.length === 1 && (
                    <MenuItem onClick={() => setAuto(!myAuto)}>{myAuto ? 'Stop auto-pass' : 'Auto-pass (keeps ★ and roles you need)'}</MenuItem>
                  )}
                  {!data.draft && !data.career && (
                    <MenuItem onClick={() => { const v = !showReality; setShowReality(v); localStorage.setItem('dugout:reality', v ? 'on' : 'off'); }}>
                      {showReality ? 'Hide' : 'Show'} what really happened
                    </MenuItem>
                  )}
                  <MenuItem onClick={() => window.open('/credits', '_blank', 'noopener')}>Photo credits</MenuItem>
                  <MenuItem onClick={onExit}>Leave</MenuItem>
                </FramePanel>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </HeaderBar>

      <AnimatePresence>
        {auction.round === 2 && <RoundBanner key="r2" />}
      </AnimatePresence>

      <main className={cx('mx-auto max-w-[1440px] px-4 pt-3 lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-5 lg:px-6 lg:pb-4 lg:pt-3 mid:grid-cols-[260px_minmax(0,1fr)_240px] mid:gap-4 full:grid-cols-[330px_minmax(0,1fr)_300px] full:gap-6 full:px-8 full:pt-[22px]', controls.length > 1 ? 'pb-[340px]' : controls.length ? 'pb-36' : 'pb-10')}>
        <aside className="hidden min-w-0 mid:block">
          <PurseBoard {...board} compact={!full} />
        </aside>
        <div className="flex min-w-0 flex-col gap-2.5 lg:gap-3 full:gap-4">
          {lot && <Stage data={data} auction={auction} lot={lot} view={view} receivedAt={receivedAt} onCall={onCall} showReality={showReality} wide={wide} blocks={blocks} multi={controls.length > 1} over={client.reactions?.length ? <Reactions list={client.reactions} /> : null} />}
          <TakeoverRequests client={client} />
          <AnimatePresence>
            {notice && (
              <motion.div key="notice" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
                <FramePanel role="status" className="flex items-center justify-between gap-3 px-4 py-2" style={{ ['--color-frame' as string]: 'var(--color-amber)' }}>
                  <span className="copy text-sm font-semibold text-fg-2 lg:text-[15px]">{notice}</span>
                  <Button variant="secondary" className="min-h-11 flex-none" onClick={() => setNotice(null)}>OK</Button>
                </FramePanel>
              </motion.div>
            )}
          </AnimatePresence>
          {!wide && <ReactionBar client={client} />}
          <div className="grid gap-2.5 lg:hidden">
            <BiddingWar data={data} lot={lot} rows={3} />
            <PursePhone {...board} />
          </div>
          {!wide && <ChatPanel client={client} />}
          {standIn && (
            <FramePanel role="status" className="px-4 py-2.5"><span className="text-[17px] font-semibold">The AI ran {controls[0]?.team} while you were away. It’s yours again from the next lot.</span></FramePanel>
          )}
          {controls.length > 0 && !standIn && lot && (rtmControl && lot.rtm ? (
            <RtmDock data={data} lot={lot} control={rtmControl} multi={controls.length > 1} raiseTo={raiseTo} setRaiseTo={setRaiseTo} onDecide={rtm} />
          ) : (
            <Dock data={data} client={client} controls={controls} onBid={bid} onPass={pass} canSim={isHost && !together} onSim={simSet} purse={myPurse} slots={mySlots} os={myOs} />
          ))}
          {myAuto && (
            <FramePanel role="status" className="flex items-center justify-between gap-3 px-4 py-2">
              <span className="copy text-sm text-fg-2">{myAuto === 'away' ? 'You’ve been away, so you’re passing on every lot.' : 'Auto-pass is on: passing unless a player is starred or you still need his role.'}</span>
              <Button variant="secondary" className="flex-none" onClick={() => setAuto(false)}>{myAuto === 'away' ? 'I’m back' : 'Stop'}</Button>
            </FramePanel>
          )}
          {squadTeam && <div className="hidden lg:block"><SquadTable data={data} auction={auction} team={squadTeam} mine /></div>}
          {!controls.length && (view.online && !view.settings.league
            ? <TakeoverPanel client={client} data={data} auction={auction} startOpen={wantsTeam} />
            : <p className="copy text-center text-sm text-muted">{view.settings.league ? 'You’re watching. The clubs belong to the league’s owners.' : 'You’re watching. Franchises are claimed in the lobby before the auction starts.'}</p>)}
          {!wide && <InfoTabs data={data} auction={auction} focus={focus} setFocus={setFocus} mine={mine} stars={starsFor} className="mt-2" scrollClass="max-h-[460px]" />}
        </div>
        <aside className="hidden min-w-0 flex-col gap-5 lg:flex">
          {wide && !three && <ReactionBar client={client} />}
          {wide && !three && (
            <InfoTabs chat={chatTab} data={data} auction={auction} focus={focus} setFocus={setFocus} mine={mine} stars={starsFor} scrollClass={client.chat ? 'max-h-[calc(100dvh-230px)]' : 'max-h-[calc(100dvh-160px)]'} compact
              extra={[
                ['purse', 'Purses', <PurseBoard key="purse" {...board} compact bare />],
                ['war', 'Bids', <BiddingWar key="war" data={data} lot={lot} rows={12} compact />],
              ]} />
          )}
          {three && <BiddingWar data={data} lot={lot} rows={7} title compact={!full} />}
          {three && <ReactionBar client={client} />}
          {three && <InfoTabs chat={chatTab} data={data} auction={auction} focus={focus} setFocus={setFocus} mine={mine} stars={starsFor} compact={!full} scrollClass={client.chat ? 'max-h-[max(240px,calc(100dvh-625px))]' : 'max-h-[max(240px,calc(100dvh-560px))]'} />}
        </aside>
      </main>
      <Footer className="hidden lg:block" />

      <AnimatePresence>
        {skip && (
          <ConfirmDialog key="skip" title={skip.title} lines={skip.lines} confirm={skip.confirm}
            onCancel={() => setSkip(null)}
            onConfirm={() => { send({ t: 'sim', until: skip.until }); setSkip(null); }} />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {people && <PeopleDialog key="people" client={client} onClose={closePeople} />}
      </AnimatePresence>

      <AnimatePresence>
        {toast && (
          <motion.div role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            className="fixed bottom-40 left-1/2 z-50 -translate-x-1/2 lg:bottom-8">
            <FramePanel className="whitespace-nowrap bg-[#0a1238] px-4 py-2 text-sm font-bold">{toast}</FramePanel>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Bottom dock on phones (fixed); on laptops a block under the timer that sticks to the foot of a short window, so Bid never scrolls away. */
const DOCK = 'safe-bottom fixed inset-x-0 bottom-0 z-30 border-t-[1.5px] border-frame bg-[rgb(5_8_25/0.96)] px-4 pt-3 lg:sticky lg:z-20 lg:border-0 lg:px-0 lg:pb-1 lg:pt-1';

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
    <div className={DOCK}>
      <div className="mx-auto grid max-w-[720px] gap-2 lg:max-w-none">
        <p className="copy text-sm text-fg-2">
          <b className="font-bold uppercase tracking-[0.04em] text-cyan">{multi ? `${t.id}: ` : ''}{r.stage === 'raise' ? 'Your final raise.' : 'Right to Match.'}</b>{' '}
          {r.stage === 'claim' ? `Keep him at the hammer price with one of your RTM cards.` : r.stage === 'raise' ? `The old franchise will match. Raise once, and they must match your new price to keep him.` : `They raised. Match it to keep him.`}
        </p>
        {r.stage === 'raise' && canRaise && (
          <div className="flex items-center gap-2">
            <Button variant="secondary" className="min-h-12 !px-5 text-2xl" onClick={() => step(-1)} disabled={raiseTo <= minRaise} aria-label="Lower the raise">−</Button>
            <span className="flex-1 text-center text-[32px] font-bold">{money(raiseTo)}</span>
            <Button variant="secondary" className="min-h-12 !px-5 text-2xl" onClick={() => step(1)} disabled={raiseTo >= max} aria-label="Raise more">+</Button>
          </div>
        )}
        <div className="flex gap-2 lg:gap-3">
          <Button variant="primary" onClick={() => onDecide(true)} disabled={!canRaise} className="h-[58px] flex-1 text-[22px] lg:h-16 lg:text-[26px]">
            {yesLabel} <Kbd>{control.key?.toUpperCase() ?? 'Space'}</Kbd>
          </Button>
          <Button variant="secondary" className="h-[58px] w-[120px] text-lg lg:h-16 lg:w-[160px] lg:text-[22px]" onClick={() => onDecide(false)}>
            {noLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Dock({ data, client, controls, onBid, onPass, canSim, onSim, purse, slots, os }: { data: SeasonData; client: RoomClient; controls: Control[]; onBid: (c: Control) => void; onPass: (c: Control) => void; canSim: boolean; onSim: () => void; purse: number; slots: number; os: number }) {
  const { view, auction } = client;
  const lot = view!.lot!;
  const next = nextBidFor(data, lot);
  const open = view!.stage === 'bidding' && lot.status === 'open';
  const multi = controls.length > 1;
  return (
    <div className={DOCK}>
      <div className="mx-auto grid max-w-[720px] gap-1.5 lg:max-w-none lg:gap-2">
        {controls.map(c => {
          const t = teamMeta(data, c.team);
          const block = bidBlock(data, auction!, lot, c.team);
          const passed = view!.passed.includes(c.team);
          const leading = lot.leader === c.team;
          const disabled = !open || !!block;
          const text = !open ? (lot.status === 'sold' ? (leading ? 'Yours!' : 'Sold') : lot.status === 'unsold' ? 'Unsold' : lot.status === 'rtm' ? 'RTM call' : 'Paused') : leading ? 'You lead' : block ?? `Bid ${money(next)}`;
          const lastOs = open && !block && !leading && lastOverseasSlot(data, auction!, lot, c.team);
          return (
            <div key={c.team} className="flex gap-2 lg:gap-3">
              <button
                onClick={() => onBid(c)}
                disabled={disabled}
                className={cx('chamfer flex min-w-0 flex-1 items-center justify-center gap-3.5 bg-blue px-3 font-bold text-white transition-[background-color,opacity] enabled:hover:bg-[#2b82e8] enabled:active:bg-[#1966bd] disabled:opacity-45', multi ? 'h-[52px] text-[22px] lg:h-14 lg:text-2xl' : 'h-[58px] text-[26px] lg:h-16 lg:text-[30px]')}
                style={multi ? { boxShadow: `inset 6px 0 0 ${t.colors.primary}` } : undefined}
                aria-label={block ? `${t.id}: ${block}` : `Bid ${money(next)} for ${t.name}${lastOs ? ', your last overseas slot' : ''}`}
              >
                {multi && <span className="text-base" aria-hidden="true">{t.id}</span>}
                {lastOs ? (
                  <span className="flex min-w-0 flex-col items-center leading-none">
                    <span className="truncate">{text}</span>
                    <span className="mt-1 truncate text-[13px] font-bold text-[#ffd479] lg:text-sm">Last overseas slot</span>
                  </span>
                ) : <span className="truncate">{text}</span>}
                <Kbd>{c.key ? c.key.toUpperCase() : 'Space'}</Kbd>
              </button>
              <Button variant="secondary" className={cx('flex-none !px-2 font-bold', multi ? 'h-[52px] w-[84px] text-lg lg:h-14 lg:w-[160px] lg:text-[22px]' : 'h-[58px] w-[92px] text-[22px] lg:h-16 lg:w-[160px] lg:text-[26px]')} disabled={!open || passed || leading} onClick={() => onPass(c)} aria-label={`Pass on this player for ${t.id}`}>
                {passed ? 'Out' : 'Pass'}{!multi && <Kbd className="ml-1 !text-xs">P</Kbd>}
              </Button>
            </div>
          );
        })}
        {!multi && controls[0] && (
          <div className="text-center text-[13px] font-semibold text-muted lg:hidden">
            You are {controls[0].team} · {money(purse)} left · <span className={cx(slots <= 1 && 'text-amber')}>{slots} slots</span> · <span className={cx(os <= 1 && 'text-amber')}>{os} OS</span>
          </div>
        )}
        {canSim && (
          <div className="hidden items-center justify-between gap-2 text-[13px] font-semibold text-muted lg:flex">
            <span>{multi ? controls.map(c => c.key).join(' / ') + ' bid' : 'Space bid'} · P pass · S skip set · I card · Esc pause</span>
            <button onClick={onSim} className="min-h-9 px-1 font-bold text-cyan hover:text-white">Skip the rest of this set</button>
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
      <motion.div aria-hidden="true" className="absolute inset-0 bg-[rgb(2_3_9/0.7)]" onClick={onCancel}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} />
      <motion.div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body"
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.15 } }}
        transition={{ duration: 0.18 }} className="relative w-full max-w-md">
        <FramePanel className="bg-[#0a1238] p-5">
          <h2 id="confirm-title" className="text-[26px] font-bold leading-none">{title}</h2>
          <div id="confirm-body" className="copy mt-3 grid gap-1.5 text-[15px] text-fg-2">
            {lines.map((l, i) => <p key={l} className={i > 0 ? 'font-semibold text-amber' : undefined}>{l}</p>)}
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button ref={cancel} variant="secondary" className="min-h-12" onClick={onCancel}>Cancel</Button>
            <Button variant="primary" className="min-h-12" onClick={onConfirm}>{confirm}</Button>
          </div>
        </FramePanel>
      </motion.div>
    </div>
  );
}

function RoundBanner() {
  const [show, setShow] = useState(true);
  useEffect(() => { const id = setTimeout(() => setShow(false), 3200); return () => clearTimeout(id); }, []);
  if (!show) return null;
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="mx-auto mt-3 max-w-[720px] px-4">
      <FramePanel className="px-4 py-3 text-center">
        <span className="text-xl font-bold text-cyan">Accelerated round</span>
        <span className="copy block text-sm text-fg-2">Unsold players come back. The hammer falls faster.</span>
      </FramePanel>
    </motion.div>
  );
}

function MenuItem({ children, onClick, hint, className }: { children: React.ReactNode; onClick: () => void; hint?: string; className?: string }) {
  return (
    <button onClick={onClick} className={cx('flex min-h-11 items-center justify-between gap-2 px-3 text-left text-[15px] font-semibold hover:bg-[rgb(41_182_255/0.12)]', className)}>
      {children}{hint && <Kbd>{hint}</Kbd>}
    </button>
  );
}

/** Lots I can't bid on: speed through them or watch them (for everyone at a shared screen). */
function CantBidPicker({ value, onChange }: { value: CantBidMode; onChange: (m: CantBidMode) => void }) {
  return (
    <div className="grid gap-1 px-3 py-1.5 text-[15px] font-semibold" onClick={e => e.stopPropagation()}>
      <span className="text-muted">Lots I can’t bid on</span>
      <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="Lots I can’t bid on">
        {([['speed', 'Speed through'], ['watch', 'Watch them']] as const).map(([m, label]) => (
          <button key={m} role="radio" aria-checked={value === m} onClick={() => onChange(m)} className={cx('min-h-11 px-2', value === m ? 'bg-blue font-bold' : 'hover:bg-[rgb(41_182_255/0.12)]')}>{label}</button>
        ))}
      </div>
    </div>
  );
}

/** The one-time line when a franchise first can't bid on a kind of lot. */
function noticeText(reason: BlockReason, mode: CantBidMode, team: TeamId | null): string {
  const you = team ?? 'You';
  const head = reason === 'overseas-full' ? `${you} can’t sign overseas players any more`
    : reason === 'squad-full' ? `${team ? `${team}’s` : 'Your'} squad is full`
    : `${team ? `${team}’s` : 'Your'} purse can’t cover a player at this price`;
  const lots = reason === 'squad-full' ? 'the rest of the lots' : reason === 'purse' ? 'lots like this' : 'those lots';
  return mode === 'watch' ? `${head}. You’ll still watch ${lots}: pass to move one on.` : `${head}, so ${lots} will move quickly.`;
}

function SpeedPicker({ value, onChange }: { value: string; onChange: (s: 'normal' | 'fast' | 'turbo') => void }) {
  return (
    <div className="flex items-center gap-1 px-3 py-1.5 text-[15px] font-semibold" onClick={e => e.stopPropagation()}>
      <span className="mr-auto text-muted">Hammer</span>
      {(['normal', 'fast', 'turbo'] as const).map(s => (
        <button key={s} onClick={() => onChange(s)} aria-pressed={value === s} className={cx('min-h-11 px-2', value === s ? 'bg-blue font-bold' : 'hover:bg-[rgb(41_182_255/0.12)]')}>{s}</button>
      ))}
    </div>
  );
}

const icon = 'size-[18px]';
function SoundIcon({ on }: { on: boolean }) {
  return (
    <svg className={icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" stroke="none" />
      {on ? <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /> : <path d="M17 9l5 6M22 9l-5 6" />}
    </svg>
  );
}
function PauseIcon() { return <svg className={icon} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" /><rect x="14" y="5" width="4" height="14" /></svg>; }
function PlayIcon() { return <svg className={icon} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5l12 7-12 7z" /></svg>; }
function DotsIcon() { return <svg className={icon} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="10" width="4" height="4" /><rect x="10" y="10" width="4" height="4" /><rect x="17" y="10" width="4" height="4" /></svg>; }
