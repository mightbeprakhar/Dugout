'use client';
// Around every fantasy page: the header, the tabs, the account dialog, and the promise at the foot.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';
import { FantasyProvider, useFantasy, useNow } from '../../client/useFantasy';
import { SPEED } from '../../fantasy/clock';
import { Backdrop } from '../Backdrop';
import { HeaderBar, Wordmark, cx } from '../ui';
import { AccountSheet } from './Account';
import { Note, clockOf, dayOf, until } from './bits';

export const PROMISE = 'Free to play. No money, no prizes.';

export function Promised() {
  return (
    <footer className="mx-auto w-full max-w-[1100px] px-4 pb-6 pt-8 lg:px-8">
      <div aria-hidden="true" className="h-[1.5px]" style={{ background: 'linear-gradient(90deg,#29b6ff,rgba(41,182,255,.1) 40%,rgba(41,182,255,.1) 60%,#29b6ff)' }} />
      <p className="mt-2.5 text-[15px] font-bold">{PROMISE}</p>
      <p className="copy mt-0.5 text-[13px] text-muted">A fan-made game, not affiliated with the IPL or BCCI. Final points come from Cricsheet’s open ball-by-ball data.</p>
    </footer>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  // the admin page has its own header, and no account
  if (path.startsWith('/fantasy/admin')) return <>{children}<Promised /></>;
  return <Suspense fallback={<div className="relative min-h-dvh"><Backdrop /><Promised /></div>}><FantasyProvider><Frame path={path}>{children}</Frame></FantasyProvider></Suspense>;
}

/** Which season this is, on every page of the practice one, and how its clock runs. */
function PracticeBar() {
  const { state } = useFantasy(), now = useNow(), last = Math.max(0, ...(state?.fixtures ?? []).map(f => f.start)), over = !!state?.again && !!last && now > last + 4 * 3600_000;
  return (
    <aside aria-label="Practice season" className="mb-5 flex items-center justify-between gap-3 border-l-[3px] border-amber bg-[rgb(232_181_58/0.1)] px-3 py-1.5">
      <div className="min-w-0">
        <p className="text-[17px] font-bold leading-tight">Practice season</p>
        <p className="tabular text-[14px] font-semibold text-fg-2">{!state || !now ? 'IPL 2026 again' : over ? `Starts again in ${until((state.again! - now) / SPEED)}` : `${dayOf(now)}, ${clockOf(now)} · 60× speed`}</p>
      </div>
      <Link href="/fantasy" className="grid min-h-11 flex-none place-items-center font-semibold text-cyan">IPL 2027 ›</Link>
    </aside>
  );
}

const TABS: [path: string, label: string][] = [['', 'Matches'], ['season', 'Season'], ['leagues', 'Leagues'], ['rules', 'Rules']];

function Frame({ path, children }: { path: string; children: ReactNode }) {
  const { mode, me, href, ask, offline } = useFantasy();
  const at = path.replace(/^\/fantasy\/?/, '').split('/')[0] ?? '';
  return (
    <div className="relative flex min-h-dvh flex-col">
      <Backdrop />
      <HeaderBar home={<Wordmark href="/" label="Dugout home" compact />} sub={['Fantasy', mode === 'practice' ? 'Practice season · IPL 2026 replay' : 'IPL 2027']}>
        {me
          ? <Link href={href('me')} className="grid min-h-11 max-w-[11rem] place-items-center truncate px-2 text-[15px] font-semibold text-fg-2 hover:text-white">{me.name}</Link>
          : <button type="button" onClick={() => ask({ why: 'Pick a name to play, or bring your team back with a backup code.' })} className="min-h-11 px-2 text-[15px] font-semibold text-fg-2 hover:text-white">Play</button>}
      </HeaderBar>
      <nav aria-label="Fantasy" className="mx-auto w-full max-w-[1100px] px-4 lg:px-8">
        <div className="no-scrollbar -mx-1 flex overflow-x-auto">
          {TABS.map(([p, label]) => {
            const on = at === p || (p === '' && at === 'match') || (p === 'leagues' && at === 'league');
            return <Link key={p} href={href(p)} aria-current={on ? 'page' : undefined} className={cx('grid min-h-12 flex-none place-items-center border-b-[3px] px-3 text-[17px] font-bold', on ? 'border-amber text-white' : 'border-transparent text-fg-2 hover:text-white')}>{label}</Link>;
          })}
        </div>
      </nav>
      <main className="mx-auto w-full max-w-[1100px] flex-1 px-4 pt-5 lg:px-8">
        {mode === 'practice' && <PracticeBar />}
        {offline && <Note tone="bad" className="mb-4">{mode === 'practice' ? 'The practice season isn’t answering. It closes when the IPL starts. Trying again…' : 'Can’t reach the fantasy server. Trying again…'}</Note>}
        {children}
      </main>
      <Promised />
      <AccountSheet />
    </div>
  );
}
