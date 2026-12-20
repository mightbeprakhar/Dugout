'use client';
// The full player card: a bottom sheet on phones, a side panel on laptops. Any player row in the
// hall (lot card, Up next, Squad, Hammer log, Results) opens it through usePlayerCard().
//
// Everything on it comes from cardFor(): the stat sheet as of the auction date, never what
// really happened at the auction.

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getSeasonModel } from '../data/load';
import type { PlayerId, SeasonData } from '../engine/types';
import { ROLE_LABEL } from '../lib/format';
import { cardFor, type CardData, type Stat } from '../lib/playerCard';
import { teamMeta } from '../lib/squads';
import { Portrait } from './Portrait';
import { BTable, FadeRule, IconButton, PhotoFrame, cx } from './ui';
import { teamInk } from '../lib/teamInk';

type Open = (id: PlayerId) => void;
const Ctx = createContext<Open | null>(null);

/** Opens a player's full card; a no-op outside a PlayerSheetProvider. */
export function usePlayerCard(): Open {
  return useContext(Ctx) ?? noop;
}
const noop: Open = () => {};

/** The card a season's player shows. Memoised per player, stats.json is static. */
export function useCard(data: SeasonData, id: PlayerId): CardData {
  return useMemo(() => cardFor(data, getSeasonModel(data.season).stats, id), [data, id]);
}

export function PlayerSheetProvider({ data, children }: { data: SeasonData; children: ReactNode }) {
  const [id, setId] = useState<PlayerId | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const open = useCallback<Open>(pid => {
    opener.current = document.activeElement as HTMLElement | null;
    setId(pid);
  }, []);
  const close = useCallback(() => {
    setId(null);
    opener.current?.focus?.();
  }, []);
  return (
    <Ctx.Provider value={open}>
      {children}
      <AnimatePresence>{id && <Sheet key={id} data={data} id={id} onClose={close} />}</AnimatePresence>
    </Ctx.Provider>
  );
}

function Sheet({ data, id, onClose }: { data: SeasonData; id: PlayerId; onClose: () => void }) {
  const card = useCard(data, id);
  const reduce = useReducedMotion();
  const panel = useRef<HTMLDivElement>(null);
  const wide = useWide();

  useEffect(() => {
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const from = reduce ? { opacity: 0 } : wide ? { x: '100%' } : { y: '100%' };
  const to = reduce ? { opacity: 1 } : wide ? { x: 0 } : { y: 0 };

  return (
    <div className="fixed inset-0 z-50" role="presentation">
      <motion.div
        aria-hidden="true"
        className="absolute inset-0 bg-[rgb(2_3_9/0.7)]"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.18 } }}
        onClick={onClose}
      />
      <motion.div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="player-sheet-name"
        tabIndex={-1}
        initial={from}
        animate={to}
        exit={{ ...from, transition: { duration: 0.18, ease: 'easeIn' } }}
        transition={reduce ? { duration: 0.15 } : { type: 'spring', stiffness: 380, damping: 38 }}
        drag={wide || reduce ? false : 'y'}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.6 }}
        onDragEnd={(_, i) => { if (i.offset.y > 120 || i.velocity.y > 600) onClose(); }}
        className={cx(
          'absolute flex flex-col border-frame bg-[#0a1238] outline-none will-change-transform',
          'inset-x-0 bottom-0 max-h-[88dvh] border-t-[1.5px]',
          'lg:inset-y-0 lg:left-auto lg:right-0 lg:max-h-none lg:w-[440px] lg:border-l-[1.5px] lg:border-t-0',
        )}
      >
        <div aria-hidden="true" className="mx-auto mt-2.5 h-1 w-12 flex-none bg-frame lg:hidden" />
        <header className="flex flex-none items-center gap-4 p-4 pb-3">
          <PhotoFrame className="ml-1.5 mt-1.5 w-16" size={18}>
            <Portrait id={card.id} country={card.country} kit={null} className="block w-full" />
          </PhotoFrame>
          <div className="min-w-0 flex-1">
            <h2 id="player-sheet-name" className="line-clamp-2 text-[28px] font-bold leading-[0.95]">{card.name}</h2>
            <p className="mt-1 text-sm font-semibold leading-tight text-cyan">
              {ROLE_LABEL[card.role]}{card.country ? ` · ${card.country}` : ''}{card.status ? ` · ${card.status}` : ''}
            </p>
            <p className="text-sm font-semibold text-fg-2">Rating <b className="text-white">{Math.round(card.rating)}</b></p>
          </div>
          <IconButton onClick={onClose} aria-label="Close player card" className="text-2xl leading-none">×</IconButton>
        </header>
        <FadeRule className="mx-4 flex-none" />
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {card.ex.length > 0 && (
            <p className="mb-3 flex flex-wrap gap-x-3 text-[15px] font-bold">
              <span className="text-fg-2">Played for</span>
              {card.ex.map(t => <span key={t} style={{ color: teamInk(teamMeta(data, t).colors.primary) }}>{t}</span>)}
            </p>
          )}
          {card.headline ? <StatLine stats={card.headline} className="mb-4" /> : <p className="copy mb-4 text-sm text-fg-2">{card.empty}</p>}
          {card.sections.map(s => (
            <section key={s.title} className="mb-4">
              <BTable cols="minmax(0,1fr) auto" head={[s.title, s.note ?? '']}>
                <dl className="grid grid-cols-2">
                  {s.rows.map(r => (
                    <div key={r.label} className="brow min-h-9 text-[15px] odd:border-r odd:border-r-rule">
                      <dt className="truncate font-semibold text-muted">{r.label}</dt>
                      <dd className="font-bold">{r.value}</dd>
                    </div>
                  ))}
                  {s.rows.length % 2 === 1 && <div className="brow min-h-9" aria-hidden="true" />}
                </dl>
              </BTable>
            </section>
          ))}
          <p className="copy text-[13px] text-muted">IPL matches before the {data.season} auction only.</p>
        </div>
      </motion.div>
    </div>
  );
}

/** The compact "Runs 8,004 · Avg 38.2 · SR 131.9" line. */
export function StatLine({ stats, className }: { stats: Stat[]; className?: string }) {
  return (
    <dl className={cx('flex flex-wrap gap-x-4 gap-y-0.5 text-[15px]', className)}>
      {stats.map(s => (
        <div key={s.label} className="flex items-baseline gap-1.5">
          <dt className="font-semibold text-cyan">{s.label}</dt>
          <dd className="font-bold">{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function useWide() {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const q = window.matchMedia('(min-width: 1024px)');
    const on = () => setWide(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return wide;
}
