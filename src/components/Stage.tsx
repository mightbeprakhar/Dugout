'use client';
// The lot on the block: the set line, the lot card with his record, the current bid panel, the
// segmented hammer timer and the SOLD / UNSOLD stamp.

import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { player } from '../engine/auction';
import type { Role, SeasonData } from '../engine/types';
import { money, ROLE_LABEL, setLabel } from '../lib/format';
import { teamMeta } from '../lib/squads';
import { teamFill, teamInk } from '../lib/teamInk';
import type { PublicAuction, PublicLot, RoomView } from '../room/protocol';
import type { Block } from '../lib/bidding';
import { Portrait } from './Portrait';
import { BRow, BTable, FramePanel, PhotoFrame, cx } from './ui';
import { GeneratedTag, useCard, useDress, usePlayerCard } from './PlayerSheet';
import { photoUrl, preloadPhotos } from '../lib/photos';

import { hammerCall, type Call } from '../lib/hammerCall';
export type { Call };

const ROLE_BRIEF: Record<Role, string> = { BAT: 'Batter', WK: 'Keeper', AR: 'All-rounder', PACE: 'Pace', SPIN: 'Spin' };
const STATUS: Record<string, string> = { capped: 'Capped', uncapped: 'Uncapped', associate: 'Associate' };

interface Props {
  data: SeasonData;
  auction: PublicAuction;
  lot: PublicLot;
  view: RoomView;
  receivedAt: number;
  onCall: (c: Call) => void;
  showReality: boolean;
  wide: boolean;
  /** Franchises here that can't bid on this lot, and why. */
  blocks: { team: string; block: Block }[];
  multi: boolean;
  /** Drawn over the lot card: reactions in online rooms. */
  over?: ReactNode;
}

export function Stage({ data, auction, lot, view, receivedAt, onCall, showReality, wide, blocks, multi, over }: Props) {
  const p = player(data, lot.playerId);
  const [call, setCall] = useState<Call>('none');
  useEffect(() => { setCall('none'); }, [lot.playerId, lot.bids.length]);
  // the next three lots' photos, fetched while this one is being bid for
  useEffect(() => { preloadPhotos(data, auction.order.slice(auction.cursor + 1, auction.cursor + 4)); }, [data, auction.order, auction.cursor]);
  return (
    <>
      <div className="flex items-baseline justify-between gap-3 text-sm font-semibold lg:text-[15px]">
        <span className="truncate text-cyan">{auction.round === 2 ? 'Accelerated round' : setLabel(p.set)}</span>
        <span className="flex-none text-fg-2 lg:text-base"><span className="hidden lg:inline">Base price </span><span className="lg:hidden">Base </span>{money(p.basePriceLakh)}</span>
      </div>
      <div className="relative">
        <LotCard data={data} lot={lot} showReality={showReality} view={view} blocks={blocks} multi={multi} />
        {over}
      </div>
      <BidPanel data={data} lot={lot} view={view} call={call} />
      <HammerTimer view={view} receivedAt={receivedAt} bids={lot.bids.length} segments={wide ? 30 : 20} onCall={c => { setCall(c); onCall(c); }} />
      <AnimatePresence>
        {lot.status === 'rtm' && lot.rtm && lot.leader && <RtmBanner key="rtm" data={data} rtm={lot.rtm} leaderId={lot.leader} />}
      </AnimatePresence>
    </>
  );
}

/** Phones: by length. Laptops: the biggest size at which his longest line fits the column (--name-chars, nameChars). */
function nameSize(name: string) {
  return cx(name.length > 26 ? 'text-[22px]' : name.length > 19 ? 'text-[26px]' : 'text-[32px]', 'lg:text-[length:min(48px,calc(100cqw/(var(--name-chars)*0.68)))] full:text-[length:min(58px,calc(100cqw/(var(--name-chars)*0.68)))]');
}

/** Characters on the longer line when a name is split over at most two lines at its spaces. */
export function nameChars(name: string): number {
  const words = name.split(/\s+/);
  let best = words.length === 1 ? name.length : Infinity;
  for (let i = 1; i < words.length; i++) best = Math.min(best, Math.max(words.slice(0, i).join(' ').length, words.slice(i).join(' ').length));
  return best;
}

function LotCard({ data, lot, view, showReality, blocks, multi }: { data: SeasonData; lot: PublicLot; view: RoomView; showReality: boolean; blocks: Props['blocks']; multi: boolean }) {
  const p = player(data, lot.playerId);
  const card = useCard(data, p.id);
  const openCard = usePlayerCard();
  const dress = useDress(data, p.id);
  const from = dress.team ? teamMeta(data, dress.team).colors : null;
  const leader = lot.leader ? teamMeta(data, lot.leader) : null;
  const sold = lot.status === 'sold' && leader;
  const unsold = lot.status === 'unsold';
  const exAll = card.ex.join(', ');
  const rtm = p.prevTeam && data.rules.rtm ? p.prevTeam : null;
  const real = data.results.find(r => r.playerId === p.id);
  // the all-time draft names the version of him on offer instead of his capped status
  const status = card.ver?.label ?? STATUS[p.status] ?? p.status;
  const age = card.age === undefined ? '' : ` · Age ${card.age}`;

  return (
    <div className="relative">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div key={p.id} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: 0.22, ease: 'easeOut' }}>
          <FramePanel as="section" aria-label="Current lot" className="flex gap-3 p-3 lg:gap-5 lg:px-5 lg:py-4 full:gap-6 full:px-6 full:py-[22px]">
            <PhotoFrame className="w-[92px] lg:w-[150px] full:w-[190px]">
              <Portrait id={p.id} name={p.name} country={p.country} photo={photoUrl(data, p.id)} kit={sold ? leader.colors : from} season={dress.season} buyer={sold ? leader.colors : null} first className="w-full" />
            </PhotoFrame>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5 lg:@container lg:gap-2 full:gap-3">
              <div className={cx('flex min-h-[1.9em] items-end leading-[0.95]', nameSize(p.name))} style={{ ['--name-chars' as string]: nameChars(p.name) }}>
                <h1 data-testid="lot-name" className="line-clamp-2 font-bold [overflow-wrap:anywhere] lg:tracking-[0.03em]">{p.name}</h1>
              </div>
              <div className="text-sm font-semibold text-cyan lg:text-lg">
                <span className="lg:hidden">{p.country}{p.overseas && ' ✈'} · {ROLE_BRIEF[p.role]}{age} · {status}</span>
                <span className="hidden lg:inline">{p.country}{p.overseas && ' ✈'} · {ROLE_LABEL[p.role]}{age} · {status}{exAll && ` · Ex-${exAll}`}</span>
              </div>
              {card.career?.gen && <div><GeneratedTag /></div>}
              <div className="flex flex-wrap gap-x-3 text-[13px] font-semibold text-muted lg:hidden">
                {exAll && <span className="truncate">Ex-{exAll}</span>}
                {rtm && <span className="text-cyan">RTM {rtm}</span>}
              </div>
              <div className="mt-auto flex items-center justify-between gap-2 lg:hidden">
                <span className="text-[13px] font-semibold text-fg-2">Rating {Math.round(card.rating)}</span>
                <button type="button" onClick={() => openCard(p.id)} className="-my-2 -mr-2 min-h-11 px-2 text-[13px] font-bold text-cyan" aria-label={`Full card for ${p.name}`}>Full card ›</button>
              </div>
              <div className="mt-1 hidden lg:block">
                <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm font-semibold text-fg-2">
                  <span>{card.ver ? `IPL record ${card.ver.upTo}` : <>IPL record<span className="hidden @[420px]:inline"> before this auction</span></>}{rtm && <span className="text-cyan"> · RTM {rtm}</span>}</span>
                  <span className="flex flex-none items-baseline gap-3">
                    <span>Rating <b className="text-white">{Math.round(card.rating)}</b></span>
                    <button type="button" onClick={() => openCard(p.id)} className="-my-3 min-h-11 font-bold text-cyan hover:text-white" aria-label={`Full card for ${p.name}`}>Full card ›</button>
                  </span>
                </div>
                {/* six numbers where they fit, the phone's four in a narrow card */}
                <div className="hidden @[400px]:block"><RecordTable stats={card.record?.full ?? null} empty={card.empty} big /></div>
                <div className="@[400px]:hidden"><RecordTable stats={card.record?.short ?? null} empty={card.empty} big /></div>
              </div>
            </div>
          </FramePanel>
          {blocks.length > 0 && <CantBidBand blocks={blocks} multi={multi} />}
        </motion.div>
      </AnimatePresence>
      <div className="mt-2.5 lg:hidden"><RecordTable stats={card.record?.short ?? null} empty={card.empty} /></div>

      {/* the hammer: a stamp in the buyer's colour (grey when unsold) fades in over the card */}
      <AnimatePresence>
        {(sold || unsold) && (
          <motion.div key={'stamp' + p.id} className="pointer-events-none absolute inset-0 z-10 grid place-items-center p-3"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} transition={{ duration: 0.2 }}>
            <div className="absolute inset-0 bg-[rgb(2_3_9/0.6)]" />
            <Stamp data={data} lot={lot} sold={!!sold} view={view} showReality={showReality} real={real ?? null} blocks={blocks} multi={multi} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Under the lot card: why a franchise here can't bid on him. */
function CantBidBand({ blocks, multi }: { blocks: Props['blocks']; multi: boolean }) {
  return (
    <div role="status" className="mt-1.5 grid gap-0.5 border-l-[3px] border-amber bg-[rgb(232_181_58/0.12)] px-3 py-1.5 text-sm font-bold text-amber lg:text-base">
      {blocks.map(({ team, block }) => (
        <span key={team} className="truncate"><span className="text-white">{multi ? `${team} can’t bid` : 'You can’t bid'}</span> · {block.text}</span>
      ))}
    </div>
  );
}

function Stamp({ data, lot, sold, view, showReality, real, blocks, multi }: { data: SeasonData; lot: PublicLot; sold: boolean; view: RoomView; showReality: boolean; real: { team: string; priceLakh: number } | null; blocks: Props['blocks']; multi: boolean }) {
  const leader = sold ? teamMeta(data, lot.leader!) : null;
  const f = leader ? teamFill(leader.colors) : { bg: '#5b6785', fg: '#ffffff' };
  return (
    <FramePanel className="relative w-full max-w-[460px] px-5 py-3 text-center lg:py-5" style={{ background: f.bg, color: f.fg, ['--color-frame' as string]: 'rgba(255,255,255,.55)' }}>
      <div className="text-[44px] font-bold leading-none tracking-[0.12em] lg:text-[64px]">{sold ? 'Sold' : 'Unsold'}</div>
      {leader && <div className="mt-1 text-base font-bold lg:text-lg">to <span className="sm:hidden">{leader.id}</span><span className="hidden sm:inline">{leader.name}</span> · {money(lot.bidLakh)}{view.event?.kind === 'sold' && view.event.rtm ? ' · RTM' : ''}</div>}
      {blocks.length > 0 && <div className="mt-1 text-sm font-semibold opacity-90">{blocks.map(b => `${multi ? `${b.team} couldn’t bid` : 'You couldn’t bid'}: ${b.block.short}`).join(' · ')}</div>}
      {showReality && <Reality data={data} real={real} sameTeam={leader?.id ?? null} soldFor={sold ? lot.bidLakh : null} />}
    </FramePanel>
  );
}

/** The role's key numbers as a one-row broadcast table. */
function RecordTable({ stats, empty, big }: { stats: { label: string; value: string }[] | null; empty: string | null; big?: boolean }) {
  if (!stats) {
    return (
      <BTable cols="minmax(0,1fr)" head={['IPL record']}>
        <BRow className={cx('copy text-fg-2', big ? 'min-h-11 text-base' : 'min-h-9 text-sm')}>{empty ?? 'No IPL matches before this auction'}</BRow>
      </BTable>
    );
  }
  return (
    <div className="btable" role="table" aria-label="IPL record before this auction" style={{ ['--cols' as string]: `repeat(${stats.length},minmax(0,1fr))` }}>
      <div role="row" className={cx('bhead !px-0 text-center', !big && '!text-[13px]')}>{stats.map(s => <span role="columnheader" key={s.label} className="truncate">{s.label}</span>)}</div>
      <div role="row" className={cx('brow !px-0 text-center font-bold', big ? 'py-1.5 text-[28px] leading-tight' : 'py-1 text-2xl leading-tight')}>{stats.map(s => <span role="cell" key={s.label} className="truncate">{s.value}</span>)}</div>
    </div>
  );
}

/** Leading team on the left, the price in the middle, the hammer call in amber on the right. */
function BidPanel({ data, lot, view, call }: { data: SeasonData; lot: PublicLot; view: RoomView; call: Call }) {
  const p = player(data, lot.playerId);
  const leader = lot.leader ? teamMeta(data, lot.leader) : null;
  const sold = lot.status === 'sold' && leader;
  const unsold = lot.status === 'unsold';
  const f = leader ? teamFill(leader.colors) : null;
  const price = lot.bidLakh ?? p.basePriceLakh;
  const label = lot.bidLakh === null ? (unsold ? 'No bids' : 'Opening at') : sold ? 'Sold for' : 'Current bid';
  const callText = view.stage === 'paused' ? 'Paused' : lot.status === 'open' && lot.bids.length > 0 ? (call === 'once' ? 'Going once' : call === 'twice' ? 'Going twice' : '') : '';
  const callCls = view.stage === 'paused' ? 'text-cyan' : 'text-amber';
  return (
    <FramePanel className="flex h-[88px] items-stretch !p-0 lg:h-[96px] full:h-[110px]">
      <div className={cx('flex w-[84px] flex-none flex-col items-center justify-center lg:w-[150px] lg:items-start lg:border-r-[1.5px] lg:border-frame lg:px-4 full:w-[200px] full:px-5', !f && 'bg-slot')} style={f ? { background: f.bg, color: f.fg } : undefined}>
        <span className={cx('text-xs font-semibold lg:text-sm', !f && 'text-muted')}>{sold ? 'Sold to' : 'Leading'}</span>
        <span className="text-[32px] font-bold leading-none lg:text-[34px] full:text-[40px]">{leader ? leader.id : '—'}</span>
        <span className={cx('hidden w-full text-xs font-semibold leading-[1.1] tracking-normal lg:line-clamp-2 full:text-sm full:tracking-[0.04em]', !f && 'text-muted')}>{leader ? leader.name : 'No bids yet'}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center px-3.5 lg:flex-row lg:items-center lg:justify-between lg:px-5 full:px-7">
        <div className="min-w-0">
          <div className="flex items-baseline justify-between gap-2 text-[13px] font-semibold lg:text-[15px]">
            <span className="text-cyan">{label}</span>
            <span className={cx('lg:hidden', callCls)} aria-hidden="true">{callText}</span>
          </div>
          <div className="relative h-[44px] lg:h-[46px] full:h-[58px]">
            <AnimatePresence initial={false}>
              <motion.div key={price + (lot.bidLakh === null ? 'b' : 'x')}
                initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.06 } }} transition={{ duration: 0.16 }}
                className={cx('absolute left-0 top-0 whitespace-nowrap text-[44px] font-bold leading-none lg:text-[46px] full:text-[58px]', lot.bidLakh === null && 'text-fg-2')}>
                {money(price)}
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
        <div className={cx('hidden flex-none whitespace-nowrap pl-3 text-[18px] font-bold lg:block full:pl-4 full:text-[22px]', callCls)} aria-live="polite">{callText}</div>
      </div>
    </FramePanel>
  );
}

function RtmBanner({ data, rtm, leaderId }: { data: SeasonData; rtm: NonNullable<PublicLot['rtm']>; leaderId: string }) {
  const old = teamMeta(data, rtm.team);
  const leader = teamMeta(data, leaderId);
  const text = rtm.stage === 'claim' ? `${old.name} can keep him at ${money(rtm.priceLakh)} with a Right to Match card.`
    : rtm.stage === 'raise' ? `${old.name} will match. ${leader.name} gets one final raise.`
    : `${leader.name} raised to ${money(rtm.priceLakh)}. Will ${old.name} match?`;
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} role="status">
      <FramePanel className="flex items-center gap-3 px-4 py-2.5">
        <span className="text-[28px] font-bold leading-none" style={{ color: teamInk(old.colors.primary) }}>{old.id}</span>
        <div className="min-w-0">
          <div className="text-[15px] font-bold leading-tight text-cyan">Right to Match</div>
          <div className="copy text-sm text-fg-2">{text}</div>
        </div>
      </FramePanel>
    </motion.div>
  );
}

function Reality({ data, real, sameTeam, soldFor }: { data: SeasonData; real: { team: string; priceLakh: number } | null; sameTeam: string | null; soldFor: number | null }) {
  let text: string;
  if (!real) text = 'Went unsold on the real night';
  else {
    const t = teamMeta(data, real.team);
    const same = sameTeam === real.team;
    text = `${same ? 'Same as the real night' : `Really went to ${t.id}`}: ${money(real.priceLakh)}`;
    if (soldFor !== null && sameTeam) {
      const diff = soldFor - real.priceLakh;
      if (Math.abs(diff) >= 25) text += diff > 0 ? ` · ${money(diff)} dearer` : ` · ${money(-diff)} cheaper`;
    }
  }
  return <div className="mt-1 text-sm font-semibold opacity-90">{text}</div>;
}

/** The hammer timer: a segmented bar that empties, drawn every frame without re-rendering React. */
function HammerTimer({ view, receivedAt, bids, segments, onCall }: { view: RoomView; receivedAt: number; bids: number; segments: number; onCall: (c: Call) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const cb = useRef(onCall);
  cb.current = onCall;
  const { clock, stage } = view;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const segs = Array.from(el.children) as HTMLElement[];
    let raf = 0;
    let lastCall: Call = 'none';
    let shown = -1;
    const set = (f: number) => {
      const n = Math.ceil(f * segments - 1e-6);
      if (n === shown) return;
      shown = n;
      for (let i = 0; i < segs.length; i++) segs[i]!.style.background = i < n ? '#29b6ff' : 'rgba(41,182,255,.18)';
    };
    if (!clock || stage === 'hammer') { set(0); return; }
    if (stage === 'paused') { set(clock.remainingMs / clock.totalMs); return; }
    const endsAt = receivedAt + clock.remainingMs;
    const tick = () => {
      const f = Math.max(0, Math.min(1, (endsAt - performance.now()) / clock.totalMs));
      set(f);
      const c = hammerCall(f, bids);
      if (c !== lastCall) { lastCall = c; cb.current(c); }
      if (f > 0) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [clock, stage, receivedAt, bids, segments]);

  return (
    <div ref={box} aria-label="Hammer timer" role="presentation" className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${segments},minmax(0,1fr))` }}>
      {Array.from({ length: segments }, (_, i) => <div key={i} className="h-[5px] lg:h-1.5" style={{ background: '#29b6ff' }} />)}
    </div>
  );
}
