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
import { TeamDot, cx } from './ui';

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
        className="absolute inset-0 bg-black/55"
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
          'absolute flex flex-col border-line bg-hall-2 shadow-2xl outline-none will-change-transform',
          'inset-x-0 bottom-0 max-h-[88dvh] rounded-t-[28px] border-t',
          'lg:inset-y-0 lg:left-auto lg:right-0 lg:max-h-none lg:w-[420px] lg:rounded-none lg:rounded-l-[28px] lg:border-l lg:border-t-0',
        )}
      >
        <div aria-hidden="true" className="mx-auto mt-2.5 h-1.5 w-12 flex-none rounded-full bg-line lg:hidden" />
        <header className="flex flex-none items-center gap-3 border-b border-line p-4">
          <Portrait id={card.id} country={card.country} kit={null} className="w-16 flex-none" />
          <div className="min-w-0 flex-1">
            <h2 id="player-sheet-name" className="font-display truncate text-3xl font-extrabold uppercase leading-none text-spot">{card.name}</h2>
            <p className="mt-1 truncate text-sm text-mute">
              {ROLE_LABEL[card.role]}{card.country ? ` · ${card.country}` : ''}{card.status ? ` · ${card.status[0]!.toUpperCase()}${card.status.slice(1)}` : ''} · Rating {Math.round(card.rating)}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close player card" className="grid size-11 flex-none place-items-center rounded-full border border-line text-xl leading-none hover:bg-hall-3">×</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {card.ex.length > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-1.5 text-sm">
              {card.ex.map(t => {
                const m = teamMeta(data, t);
                return <span key={t} className="flex items-center gap-1.5 rounded-full bg-hall-3 px-2.5 py-1"><TeamDot color={m.colors.primary} />Ex-{t}</span>;
              })}
            </div>
          )}
          {card.headline ? <StatLine stats={card.headline} className="mb-4" /> : <p className="mb-4 text-sm text-mute">{card.empty}</p>}
          {card.sections.map(s => (
            <section key={s.title} className="mb-5">
              <h3 className="mb-2 flex items-baseline justify-between text-xs font-semibold uppercase tracking-[0.14em] text-mute">
                {s.title}{s.note && <span className="normal-case tracking-normal">{s.note}</span>}
              </h3>
              <dl className="grid grid-cols-2 gap-x-4 text-sm">
                {s.rows.map(r => (
                  <div key={r.label} className="flex justify-between gap-2 border-b border-line py-1.5">
                    <dt className="text-mute">{r.label}</dt>
                    <dd className="tabular font-semibold">{r.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          <p className="text-xs text-mute">IPL matches before the {data.season} auction only.</p>
        </div>
      </motion.div>
    </div>
  );
}

/** The compact "Runs 8,004 · Avg 38.2 · SR 131.9" line. */
export function StatLine({ stats, className }: { stats: Stat[]; className?: string }) {
  return (
    <dl className={cx('flex flex-wrap gap-x-4 gap-y-0.5 text-sm', className)}>
      {stats.map(s => (
        <div key={s.label} className="flex items-baseline gap-1.5">
          <dt className="text-mute">{s.label}</dt>
          <dd className="tabular font-semibold">{s.value}</dd>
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
