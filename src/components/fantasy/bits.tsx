'use client';
// Small pieces the fantasy screens share.

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Motion } from '../Motion';
import { useEffect, useRef, type ReactNode } from 'react';
import { POINTS, breakdown } from '../../fantasy/points';
import { groupOf } from '../../fantasy/squad';
import { TEAM_COLOR } from '../../fantasy/teams';
import { DAY, HOUR, MIN } from '../../fantasy/time';
import type { CardPlayer, CardStatus, FantasyPlayer, Fixture, InningsLine } from '../../fantasy/types';
import type { MatchLine } from '../../fantasy/wire';
import { teamInk } from '../../lib/teamInk';
import { BRow, BTable, FadeRule, IconButton, cx } from '../ui';

export const pts = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1));
export const plus = (n: number): string => `${n > 0 ? '+' : n < 0 ? '−' : ''}${pts(Math.abs(n))}`;
export const ROLE_SHORT = { WK: 'WK', BAT: 'BAT', AR: 'AR', BOWL: 'BOWL' } as const;
export const roleOf = (p: Pick<FantasyPlayer, 'role'>) => ROLE_SHORT[groupOf(p.role)];

export function Side({ id, className }: { id: string | null; className?: string }) {
  return <span className={cx('font-bold', className)} style={id ? { color: teamInk(TEAM_COLOR[id]?.primary ?? '#ffffff') } : undefined}>{id ?? 'TBC'}</span>;
}
export const vs = (f: Fixture) => `${f.home ?? 'TBC'} v ${f.away ?? 'TBC'}`;

const IST = 'Asia/Kolkata';
export const dayOf = (at: number) => new Date(at).toLocaleDateString('en-IN', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short' });
export const clockOf = (at: number) => new Date(at).toLocaleTimeString('en-IN', { timeZone: IST, hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/, ' ').toLowerCase();

/** "2d 4h", "3h 12m", "4:09". */
export function until(ms: number): string {
  if (ms <= 0) return '0:00';
  if (ms >= DAY) return `${Math.floor(ms / DAY)}d ${Math.floor((ms % DAY) / HOUR)}h`;
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)}h ${Math.floor((ms % HOUR) / MIN)}m`;
  return `${Math.floor(ms / MIN)}:${String(Math.floor((ms % MIN) / 1000)).padStart(2, '0')}`;
}
export const ago = (ms: number): string => (ms < 90_000 ? 'just now' : ms < HOUR ? `${Math.round(ms / MIN)} min ago` : ms < DAY ? `${Math.round(ms / HOUR)} h ago` : `${Math.round(ms / DAY)} d ago`);

export const score = (l: InningsLine) => `${l.runs}/${l.wickets} (${Math.floor(l.balls / 6)}${l.balls % 6 ? `.${l.balls % 6}` : ''})`;

export type Phase = 'soon' | 'open' | 'locked' | 'live' | 'done' | 'final' | 'fixed' | 'void';
/** Where a match is for the person looking at it: countdown → locked → live → final, or corrected. */
export function phaseOf(f: Fixture, l: MatchLine | undefined, now: number, opens: number): Phase {
  const s: CardStatus = l?.status ?? 'upcoming';
  if (s === 'void') return 'void';
  if (l?.fixed) return 'fixed';
  if (s === 'final') return 'final';
  if (s === 'done') return 'done';
  // nothing locks before the scheduled start, so nothing is live before it, nor until the first scorecard has a ball in it
  if (s === 'live' && now >= f.start && l?.innings.some(i => i.balls > 0)) return 'live';
  if (now >= f.start) return 'locked';
  return f.home && f.away && now >= f.start - opens ? 'open' : 'soon';
}
export const PHASE: Record<Phase, string> = { soon: 'Not open yet', open: 'Open', locked: 'Locked', live: 'Live', done: 'Provisional', final: 'Final', fixed: 'Corrected', void: 'No result' };

/** A bottom sheet on phones, a centred panel on laptops. */
export function Sheet({ open, onClose, title, sub, children, foot }: { open: boolean; onClose: () => void; title: ReactNode; sub?: ReactNode; children: ReactNode; foot?: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null), reduce = useReducedMotion();
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const was = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current(); } };
    window.addEventListener('keydown', key, true);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', key, true); document.body.style.overflow = ''; was?.focus?.(); };
  }, [open]);
  return (
    <Motion>
      <AnimatePresence>
        {open && (
          <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6">
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} className="absolute inset-0 bg-black/70" onClick={onClose} />
            <motion.div
              ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : 'Details'}
              initial={reduce ? { opacity: 0 } : { y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={reduce ? { opacity: 0 } : { y: 40, opacity: 0 }} transition={{ duration: 0.18 }}
              className="relative flex max-h-[88dvh] w-full max-w-lg flex-col border-t-2 border-cyan bg-[#0a123a] outline-none sm:border-[1.5px] sm:border-frame"
            >
              <div className="flex items-start gap-3 px-4 pb-3 pt-4">
                <div className="min-w-0 flex-1"><h2 className="text-[24px] font-bold leading-none">{title}</h2>{sub && <div className="mt-1.5 text-sm font-semibold text-cyan">{sub}</div>}</div>
                <IconButton onClick={onClose} aria-label="Close">✕</IconButton>
              </div>
              <FadeRule />
              <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
              {foot && <div className="safe-bottom border-t border-frame px-4 pt-3">{foot}</div>}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </Motion>
  );
}

/** How a player earned his points, a line for each reason. */
export function Breakdown({ p, player, times, note }: { p: CardPlayer | undefined; player: FantasyPlayer; times?: 'C' | 'VC' | null; note?: ReactNode }) {
  const lines = breakdown(p, player.role), sum = lines.reduce((n, l) => n + l.points, 0), x = times === 'C' ? POINTS.captain : times === 'VC' ? POINTS.vice : 1;
  if (!lines.length) return <p className="copy text-fg-2">He hasn’t played in this match, so he has no points.</p>;
  return (
    <>
      <BTable cols="minmax(0,1fr) 4rem" head={['How', 'Points']} label="Points">
        {lines.map(l => <BRow key={l.what} className="min-h-10"><span className="copy truncate">{l.what}</span><span className={cx('tabular text-right text-lg font-bold', l.points < 0 && 'text-[#ff9a8f]')}>{plus(l.points)}</span></BRow>)}
        <BRow className="min-h-11"><span className="font-bold">Total</span><span className="tabular text-right text-xl font-bold">{pts(sum)}</span></BRow>
        {x !== 1 && <BRow className="min-h-11"><span className="font-bold text-amber">{times === 'C' ? 'As captain' : 'As vice-captain'} ×{x}</span><span className="tabular text-right text-xl font-bold text-amber">{pts(sum * x)}</span></BRow>}
      </BTable>
      {note}
    </>
  );
}

export const Note = ({ children, tone = 'info', className }: { children: ReactNode; tone?: 'info' | 'bad' | 'good'; className?: string }) => (
  <p role={tone === 'bad' ? 'alert' : undefined} className={cx('copy border-l-[3px] py-2 pl-3 pr-2 text-[15px]', tone === 'bad' ? 'border-[#ff7a6e] bg-[rgb(255_90_82/0.12)]' : tone === 'good' ? 'border-good bg-[rgb(111_227_180/0.1)]' : 'border-cyan bg-[rgb(41_182_255/0.08)] text-fg-2', className)}>{children}</p>
);
