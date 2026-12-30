'use client';
// Pieces the career screens share: the page around a stage, the four steps of a year, and the Next bar.

import type { ReactNode } from 'react';
import type { Career } from '../../career/types';
import { teamOf } from '../../career/rules';
import { teamInk } from '../../lib/teamInk';
import { Backdrop } from '../Backdrop';
import { BottomBar, Button, HeaderBar, Wordmark, cx } from '../ui';

export type Step = 'retention' | 'auction' | 'season' | 'review';
const STEPS: [Step, string][] = [['retention', 'Retention'], ['auction', 'Auction'], ['season', 'Season'], ['review', 'Review']];

export const inkOf = (c: Career, id: string): string => teamInk(c.teams.find(t => t.id === id)?.colors.primary ?? '#8fd3ff');

/** Where this year is: the four steps, with the ones done ticked. */
export function Steps({ at, skip }: { at: Step; skip?: boolean }) {
  const i = STEPS.findIndex(s => s[0] === at);
  return (
    <ol className="grid grid-cols-4 gap-1" aria-label="This year">
      {STEPS.map(([k, label], j) => (
        <li key={k} aria-current={j === i ? 'step' : undefined}
          className={cx('border-b-[3px] px-1 pb-1.5 pt-1 text-center text-[13px] font-bold leading-tight sm:text-base', j === i ? 'border-cyan text-white' : j < i ? 'border-blue text-fg-2' : 'border-[rgb(120_170_255/0.2)] text-muted')}>
          {label}{j < i && (skip && k === 'retention' ? <span className="text-muted"> –</span> : <span className="text-good"> ✓</span>)}
        </li>
      ))}
    </ol>
  );
}

export function CareerPage({ c, step, onExit, onCareer, next, onNext, busy, hint, warn, children }: {
  c: Career; step?: Step; onExit: () => void; onCareer?: () => void; next: string; onNext: () => void; busy?: boolean; hint: ReactNode; warn?: ReactNode; children: ReactNode;
}) {
  const t = teamOf(c);
  return (
    <div className="min-h-dvh pb-36">
      <Backdrop />
      <HeaderBar home={<Wordmark onClick={onExit} label="Leave: back to your careers" />} sub={[t.name, `IPL ${c.year} · season ${c.year - c.start + 1} of your career`]}>
        <span className="whitespace-nowrap text-base font-bold sm:hidden"><span style={{ color: teamInk(t.colors.primary) }}>{t.id}</span> {c.year}</span>
        {onCareer && <Button variant="secondary" onClick={onCareer}>Career</Button>}
      </HeaderBar>
      <main className="mx-auto max-w-[1440px] px-4 pt-4 lg:px-8 lg:pt-6">
        {step && <Steps at={step} skip={!c.keep} />}
        {warn}
        {children}
      </main>
      <BottomBar>
        <span className="mr-auto line-clamp-2 min-w-0 text-sm font-semibold leading-tight text-fg-2">{hint}</span>
        <Button variant="primary" data-testid="career-next" className="min-h-14 max-w-[70%] flex-none !px-5 text-lg leading-tight lg:!px-10 lg:text-2xl" disabled={busy} onClick={onNext}>{busy ? 'Working…' : next}</Button>
      </BottomBar>
    </div>
  );
}
