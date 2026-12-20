'use client';
// The lot under the spotlight: player card, the live price, the hammer fuse and the SOLD stamp.

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { memo, useEffect, useRef, useState } from 'react';
import { player } from '../engine/auction';
import type { SeasonData } from '../engine/types';
import { money, moneyParts, ROLE_LABEL, setLabel } from '../lib/format';
import { teamMeta } from '../lib/squads';
import type { PublicAuction, PublicLot, RoomView } from '../room/protocol';
import { Portrait } from './Portrait';
import { Paddle, cx } from './ui';
import { StatLine, useCard, usePlayerCard } from './PlayerSheet';

import { hammerCall, type Call } from '../lib/hammerCall';
export type { Call };

interface Props {
  data: SeasonData;
  auction: PublicAuction;
  lot: PublicLot;
  view: RoomView;
  receivedAt: number;
  onCall: (c: Call) => void;
  showReality: boolean;
}

export function Stage({ data, auction, lot, view, receivedAt, onCall, showReality }: Props) {
  const p = player(data, lot.playerId);
  const reduce = useReducedMotion();
  const leader = lot.leader ? teamMeta(data, lot.leader) : null;
  const sold = lot.status === 'sold' && leader;
  const unsold = lot.status === 'unsold';
  // Rating, numbers and former franchises as of the auction date (never what really happened).
  const card = useCard(data, p.id);
  const openCard = usePlayerCard();
  const rating = card.rating;
  const ex = card.ex.at(-1);
  const exAll = card.ex.join(', ');
  const real = data.results.find(r => r.playerId === p.id);
  const [call, setCall] = useState<Call>('none');
  const lotIndex = auction.cursor + 1;
  const lotTotal = auction.order.length;
  const price = lot.bidLakh ?? p.basePriceLakh;
  const { num, unit } = moneyParts(price);

  useEffect(() => { setCall('none'); }, [lot.playerId, lot.bids.length]);

  return (
    <section aria-label="Current lot" className="relative isolate overflow-hidden rounded-[28px] border border-line bg-hall-2/55 p-4 backdrop-blur-md sm:p-6">
      {/* spotlight on the card */}
      <div aria-hidden="true" className="pointer-events-none absolute -top-24 left-[12%] -z-10 h-[420px] w-[300px] rounded-full opacity-60 blur-3xl" style={{ background: `radial-gradient(closest-side, ${leader ? leader.colors.primary : '#fff3d4'}55, transparent)` }} />

      <div className="flex items-center justify-between gap-3 text-sm text-mute">
        <span className="truncate font-medium">{auction.round === 2 ? 'Accelerated round' : setLabel(p.set)}</span>
        <span className="tabular flex-none">Lot {lotIndex} of {lotTotal}</span>
      </div>

      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div
          key={p.id}
          initial={reduce ? { opacity: 0 } : { opacity: 0, x: 60, rotate: 2 }}
          animate={{ opacity: 1, x: 0, rotate: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, x: -60, rotate: -2 }}
          transition={{ type: 'spring', stiffness: 260, damping: 28 }}
          className="mt-3 grid grid-cols-[96px_minmax(0,1fr)] items-end gap-4 sm:grid-cols-[150px_minmax(0,1fr)] sm:gap-6"
        >
          <Portrait id={p.id} country={p.country} kit={sold ? leader.colors : null} className="w-full drop-shadow-[0_18px_30px_rgb(0_0_0/0.45)]" />
          <div className="min-w-0 pb-1">
            <h2 className={cx('font-display flex min-h-[calc(clamp(2.4rem,9vw,4.6rem)*1.72)] items-end font-extrabold uppercase leading-[0.86] tracking-[0.01em] text-spot [overflow-wrap:anywhere]', p.name.length > 15 ? 'text-[clamp(1.9rem,7vw,3.7rem)]' : 'text-[clamp(2.4rem,9vw,4.6rem)]')}>
              {p.name}
            </h2>
            {/* fixed height: the numbers never push the price down when the lot changes */}
            <div className="mt-2 h-[2.6rem] overflow-hidden sm:h-6">
              {card.headline ? <StatLine stats={card.headline} /> : <p className="text-sm text-mute">{card.empty}</p>}
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5 text-[13px] font-semibold">
              <span className="rounded-full bg-hall-3 px-2.5 py-1">{ROLE_LABEL[p.role]}</span>
              <span className={cx('rounded-full px-2.5 py-1', p.overseas ? 'bg-[#ff6f8f] text-hall' : 'bg-hall-3')}>{p.country}</span>
              <span className="rounded-full bg-hall-3 px-2.5 py-1 capitalize">{p.status}</span>
              <span className="rounded-full bg-hall-3 px-2.5 py-1">Base {money(p.basePriceLakh)}</span>
              {ex && !(p.prevTeam && data.rules.rtm) && <span className="rounded-full bg-hall-3 px-2.5 py-1 text-mute" title={`Played for ${exAll} before this auction`}>Ex-{ex}</span>}
              {p.prevTeam && data.rules.rtm && <span className="rounded-full border border-brass/50 px-2.5 py-1 text-brass" title="His old franchise may use a Right to Match card">RTM {p.prevTeam}</span>}
            </div>
            <div className="flex items-center justify-between gap-3">
              <RatingMeter value={rating} />
              <button type="button" onClick={() => openCard(p.id)} className="mt-3 min-h-10 flex-none whitespace-nowrap rounded-full border border-line px-3 text-sm font-semibold hover:bg-hall-3" aria-label={`Full card for ${p.name}`}>
                Full card<span className="hidden text-mute sm:inline" aria-hidden="true"> ↗</span>
              </button>
            </div>
          </div>
        </motion.div>
      </AnimatePresence>

      {/* price */}
      <div className="mt-5 flex items-end justify-between gap-3 border-t border-line pt-4">
        <div className="min-w-0">
          <div className="text-sm text-mute">{lot.bidLakh === null ? (unsold ? 'No bids' : 'Opening at') : sold ? 'Sold for' : 'Current bid'}</div>
          <div className="relative h-[clamp(4.5rem,17vw,8.5rem)]">
            <AnimatePresence initial={false}>
              <motion.div
                key={price + (lot.bidLakh === null ? 'base' : 'bid')}
                initial={reduce ? { opacity: 0 } : { y: 28, opacity: 0, scale: 1.08 }}
                animate={{ y: 0, opacity: 1, scale: 1 }}
                exit={reduce ? { opacity: 0 } : { y: -24, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 520, damping: 30 }}
                className={cx('font-display tabular absolute left-0 top-0 whitespace-nowrap font-extrabold leading-none', lot.bidLakh === null ? 'text-chalk/55' : 'text-brass')}
                style={{ fontSize: 'clamp(4.5rem,17vw,8.5rem)', textShadow: lot.bidLakh === null ? undefined : '0 0 40px rgb(242 181 68 / 0.35)' }}
              >
                <span className="mr-1 align-top text-[0.42em]">₹</span>{num}<span className="ml-2 text-[0.38em] text-chalk/80">{unit}</span>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
        <div className="flex min-h-[64px] flex-none flex-col items-end justify-end text-right">
          <AnimatePresence mode="popLayout" initial={false}>
            {leader && (
              <motion.div
                key={leader.id + lot.bids.length}
                initial={reduce ? { opacity: 0 } : { y: 30, opacity: 0, rotate: -12 }}
                animate={{ y: 0, opacity: 1, rotate: 0 }}
                transition={{ type: 'spring', stiffness: 600, damping: 22 }}
                className="flex items-end gap-2"
              >
                <span className="hidden max-w-[11ch] text-right text-sm font-semibold leading-tight sm:block">{leader.name}</span>
                <Paddle label={leader.id} color={leader.colors.primary} on={leader.colors.onPrimary} size={52} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="relative mt-3">
        <span className={cx('font-display pointer-events-none absolute -top-7 right-0 text-xl font-bold uppercase tracking-wide', call === 'twice' ? 'text-ball' : 'text-[#ff9aa9]')} aria-live="polite">
          {view.stage === 'paused' ? 'Paused' : lot.status === 'open' && lot.bids.length > 0 ? (call === 'once' ? 'Going once' : call === 'twice' ? 'Going twice' : '') : ''}
        </span>
        <Fuse view={view} receivedAt={receivedAt} bids={lot.bids.length} onCall={c => { setCall(c); onCall(c); }} />
      </div>

      <BidTicker data={data} lot={lot} />

      <AnimatePresence>
        {lot.status === 'rtm' && lot.rtm && leader && <RtmBanner key="rtm" data={data} rtm={lot.rtm} leader={leader} />}
      </AnimatePresence>

      {/* the hammer */}
      <AnimatePresence>
        {(sold || unsold) && (
          <motion.div
            key={'stamp' + p.id}
            className="pointer-events-none absolute inset-0 z-10 grid place-items-center"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
          >
            <div className="absolute inset-0 bg-hall/55 backdrop-blur-[2px]" />
            <motion.div
              initial={reduce ? { opacity: 0 } : { scale: 2.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 700, damping: 18, mass: 0.9 }}
              className="relative px-4 text-center"
            >
              <div
                className="font-display inline-block -rotate-[9deg] rounded-2xl border-[6px] px-7 pb-2 pt-1 text-[clamp(4rem,16vw,8rem)] font-black uppercase leading-none tracking-wide"
                style={sold ? { color: leader.colors.primary, borderColor: leader.colors.primary, textShadow: `0 0 50px ${leader.colors.primary}88` } : { color: '#a69fc7', borderColor: '#a69fc7' }}
              >
                {sold ? 'Sold' : 'Unsold'}
              </div>
              {sold && <div className="mt-5 text-lg font-semibold text-chalk">{leader.name} · {money(lot.bidLakh)}{view.event?.kind === 'sold' && view.event.rtm ? ' · kept with RTM' : ''}</div>}
              {showReality && <Reality data={data} playerId={p.id} sameTeam={sold ? leader.id : null} real={real ?? null} soldFor={sold ? lot.bidLakh : null} />}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function RtmBanner({ data, rtm, leader }: { data: SeasonData; rtm: NonNullable<PublicLot['rtm']>; leader: ReturnType<typeof teamMeta> }) {
  const old = teamMeta(data, rtm.team);
  const text = rtm.stage === 'claim' ? `${old.name} can keep him at ${money(rtm.priceLakh)} with a Right to Match card.`
    : rtm.stage === 'raise' ? `${old.name} will match. ${leader.name} gets one final raise.`
    : `${leader.name} raised to ${money(rtm.priceLakh)}. Will ${old.name} match?`;
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="status"
      className="mt-3 flex items-center gap-3 rounded-2xl border border-brass/45 bg-brass/10 px-3 py-2.5">
      <Paddle label={old.id} color={old.colors.primary} on={old.colors.onPrimary} size={40} />
      <div className="min-w-0">
        <div className="font-display text-lg font-bold uppercase leading-none tracking-wide text-brass">Right to Match</div>
        <div className="text-sm text-chalk/85">{text}</div>
      </div>
    </motion.div>
  );
}

function Reality({ data, real, sameTeam, soldFor }: { data: SeasonData; playerId: string; real: { team: string; priceLakh: number } | null; sameTeam: string | null; soldFor: number | null }) {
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
  return <div className="mt-2 text-sm text-mute">{text}</div>;
}

const RatingMeter = memo(function RatingMeter({ value }: { value: number }) {
  return (
    <div className="mt-3 flex min-w-0 items-center gap-2.5 text-[13px] text-mute">
      <span className="sr-only sm:not-sr-only">Rating</span>
      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-hall-3 min-[400px]:w-24 sm:w-40">
        <span className="block h-full rounded-full bg-brass" style={{ width: `${Math.max(4, Math.min(100, (value - 40) * 1.8))}%` }} />
      </span>
      <b className="tabular text-chalk">{value}</b>
    </div>
  );
});

/** The hammer timer: a fuse that burns down, drawn every frame without re-rendering React. */
function Fuse({ view, receivedAt, bids, onCall }: { view: RoomView; receivedAt: number; bids: number; onCall: (c: Call) => void }) {
  const bar = useRef<HTMLSpanElement>(null);
  const cb = useRef(onCall);
  cb.current = onCall;
  const { clock, stage } = view;

  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    let raf = 0;
    let lastCall: Call = 'none';
    const set = (f: number) => {
      el.style.transform = `scaleX(${f})`;
      el.style.background = f < 0.22 ? '#e3343f' : f < 0.5 ? '#ff9aa9' : '#f2b544';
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
  }, [clock, stage, receivedAt, bids]);

  return (
    <span className="relative block h-2 overflow-hidden rounded-full bg-hall-3" role="presentation">
      <span ref={bar} className="absolute inset-0 origin-left rounded-full will-change-transform" style={{ transform: 'scaleX(1)', background: '#f2b544' }} />
    </span>
  );
}

function BidTicker({ data, lot }: { data: SeasonData; lot: PublicLot }) {
  const recent = lot.bids.slice(-7);
  return (
    <div className="mt-3 flex h-7 items-center gap-1.5 overflow-hidden" aria-label="Recent bids">
      <AnimatePresence initial={false}>
        {recent.map((b, i) => {
          const t = teamMeta(data, b.team);
          return (
            <motion.span
              layout
              key={`${b.team}-${b.amountLakh}`}
              initial={{ opacity: 0, x: 16 }}
              animate={{ opacity: i === recent.length - 1 ? 1 : 0.55 + (i / recent.length) * 0.35, x: 0 }}
              exit={{ opacity: 0 }}
              className="tabular flex-none rounded-full px-2.5 py-0.5 text-xs font-bold"
              style={{ background: t.colors.primary, color: t.colors.onPrimary }}
            >
              {t.id} {money(b.amountLakh)}
            </motion.span>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
