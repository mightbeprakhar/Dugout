'use client';
// The full player card: a bottom sheet on phones, a side panel on laptops. Any player row in the
// hall (lot card, Up next, Squad, Hammer log, Results) opens it through usePlayerCard().
//
// Everything on it comes from cardFor(): the stat sheet as of the auction date, never what
// really happened at the auction.

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getSeasonModel, loadT20 } from '../data/load';
import type { CompLine } from '../data/comps';
import { seasonYear } from '../data/draft';
import type { PlayerId, Role, SeasonData } from '../engine/types';
import type { CareerLine } from '../sim/model';
import { ROLE_LABEL, money } from '../lib/format';
import { keptWord } from '../lib/kept';
import { basisNote, cardFor, t20Rows, type CardData, type Stat } from '../lib/playerCard';
import { dressOf, type Dress } from '../lib/kit';
import { photoUrl } from '../lib/photos';
import { teamMeta } from '../lib/squads';
import { Motion } from './Motion';
import { Portrait } from './Portrait';
import { BRow, BTable, FadeRule, IconButton, PhotoFrame, cx } from './ui';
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

/** The franchise and season his illustration is dressed for. */
export function useDress(data: SeasonData, id: PlayerId): Dress {
  return useMemo(() => dressOf(data, getSeasonModel(data.season).stats, id), [data, id]);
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
    <Motion>
      <Ctx.Provider value={open}>
        {children}
        <AnimatePresence>{id && <Sheet key={id} data={data} id={id} onClose={close} />}</AnimatePresence>
      </Ctx.Provider>
    </Motion>
  );
}

function Sheet({ data, id, onClose }: { data: SeasonData; id: PlayerId; onClose: () => void }) {
  const card = useCard(data, id);
  const dress = useDress(data, id);
  // a player new to the IPL opens on his other T20 cricket
  const [tab, setTab] = useState<'ipl' | 't20'>(() => (card.headline || card.basis === null || (card.career && !card.career.t20) ? 'ipl' : 't20'));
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
            <Portrait id={card.id} name={card.name} country={card.country} photo={photoUrl(data, card.id)} kit={dress.team ? teamMeta(data, dress.team).colors : null} season={dress.season} className="w-full" />
          </PhotoFrame>
          <div className="min-w-0 flex-1">
            <h2 id="player-sheet-name" className="line-clamp-2 text-[28px] font-bold leading-[0.95]">{card.name}</h2>
            <p className="mt-1 text-sm font-semibold leading-tight text-cyan">
              {ROLE_LABEL[card.role]}{card.country ? ` · ${card.country}` : ''}{card.age !== undefined ? ` · Age ${card.age}` : ''}{card.status ? ` · ${card.status}` : ''}
            </p>
            {card.career?.gen && <p className="mt-0.5"><GeneratedTag /></p>}
            {card.ver && <p className="text-sm font-bold leading-tight text-white">{card.ver.label}</p>}
            <p className="text-sm font-semibold text-fg-2">Rating <b className="text-white">{Math.round(card.rating)}</b></p>
            <p className="text-[13px] font-semibold leading-tight text-muted">{basisNote(card)}</p>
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
          {card.career && card.career.seasons.length > 0 && <CareerSeasons lines={card.career.seasons} role={card.role} />}
          <div className="mb-3 flex gap-5" role="tablist" aria-label="Record">
            {(card.career && !card.career.t20 ? ['ipl'] as const : ['ipl', 't20'] as const).map(k => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={cx('min-h-11 border-b-2 text-[20px] font-bold leading-none transition-colors', tab === k ? 'border-cyan text-white' : 'border-transparent text-muted hover:text-white')}>
                {k === 'ipl' ? 'IPL' : 'All T20s'}
              </button>
            ))}
          </div>
          <div role="tabpanel">
            {tab === 'ipl' ? <IplRecord card={card} /> : <AllT20s season={card.career?.t20 ?? data.season} id={id} />}
          </div>
          <p className="copy text-[13px] text-muted">{card.ver ? card.ver.note : card.career && !card.career.t20 ? 'His IPL record up to when your career took over, and your seasons since.' : `Matches before the ${seasonYear(data.season)} auction only.`}</p>
        </div>
      </motion.div>
    </div>
  );
}

/** Career mode: on every card of a player we made up. */
export function GeneratedTag({ className }: { className?: string }) {
  return <span className={cx('inline-block border border-amber px-1.5 py-0.5 text-[12px] font-bold leading-none text-amber', className)}>Generated player</span>;
}

/** Career mode: what he has done in the seasons played so far, latest first. */
function CareerSeasons({ lines, role }: { lines: CareerLine[]; role: Role }) {
  const bowls = role === 'PACE' || role === 'SPIN';
  return (
    <BTable cols="44px 48px 30px minmax(0,1fr) 72px" head={['Year', 'Team', 'M', bowls ? 'Wkts · econ' : 'Runs · SR', 'Price']} className="mb-4" label="His seasons in this career">
      {lines.slice().reverse().map(([y, team, price, m, r, b, , w, rc, bb]) => (
        <BRow key={y} className="min-h-10 text-[15px]">
          <span className="font-semibold text-muted">{y}</span>
          <span className="font-bold">{team}</span>
          <span className="tabular font-semibold">{m}</span>
          <span className="tabular truncate font-semibold">{[!bowls || r >= 50 ? `${r} r${b ? ` · ${Math.round((100 * r) / b)}` : ''}` : '', bb ? `${w} w · ${((6 * rc) / bb).toFixed(1)}` : ''].filter(Boolean).join(' · ')}</span>
          <span className="tabular text-right font-semibold">{price === null ? keptWord(y, team) : money(price)}</span>
        </BRow>
      ))}
    </BTable>
  );
}

function IplRecord({ card }: { card: CardData }) {
  return (
    <>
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
    </>
  );
}

/** Every T20 competition he played before the auction (loads t20.json for the season on first use). */
function AllT20s({ season, id }: { season: number; id: PlayerId }) {
  const [lines, setLines] = useState<CompLine[] | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadT20(season).then(f => { if (live) setLines(f[id] ?? null); }, () => { if (live) setLines(null); });
    return () => { live = false; };
  }, [season, id]);
  if (lines === undefined) return <p className="copy mb-4 text-sm text-muted">Loading…</p>;
  const t = t20Rows(lines ?? undefined);
  if (!t) return <p className="copy mb-4 text-sm text-fg-2">No T20 matches in our records before this auction.</p>;
  const cell = 'text-right tabular-nums';
  const line = (r: typeof t.total, total = false) => (
    <div key={r.code} className={cx('brow min-h-10 text-[15px]', total && 'border-t border-t-frame font-bold')}>
      <span className="truncate font-bold" title={r.label}>{r.code}</span>
      <span className={cell}>{r.m}</span>
      <span className={cell}>{r.runs}</span>
      <span className={cell}>{r.sr}</span>
      <span className={cell}>{r.wkts}</span>
      <span className={cell}>{r.econ}</span>
    </div>
  );
  return (
    <section className="mb-4">
      <BTable cols="minmax(0,1fr) 34px 52px 50px 40px 46px" head={['Comp.', 'M', 'Runs', 'SR', 'Wkts', 'Econ']} label="T20 record by competition">
        {t.rows.map(r => line(r))}
        {t.rows.length > 1 && line(t.total, true)}
      </BTable>
      <p className="copy mt-2 text-[13px] text-muted">
        {t.rows.map(r => `${r.code}: ${r.label}`).filter((_, i) => t.rows[i]!.code !== t.rows[i]!.label).join(' · ')}
      </p>
      <p className="copy mt-1 text-[13px] text-muted">The rating weighs every competition by its strength against the IPL and its scoring rate, and recent seasons most.</p>
    </section>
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
