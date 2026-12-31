'use client';
// /fantasy: what is on now, what can be picked, and every other match of the season.

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { failed } from '../../client/fantasyApi';
import { useFantasy, useNow } from '../../client/useFantasy';
import { OPENS } from '../../fantasy/game';
import type { MatchTeam } from '../../fantasy/squad';
import { HOUR } from '../../fantasy/time';
import type { Fixture } from '../../fantasy/types';
import { FramePanel, SectionTitle, cx } from '../ui';
import { Note, PHASE, Side, ago, clockOf, dayOf, phaseOf, pts, score, until, type Phase } from './bits';
import { PersonSheet } from './Report';
import { TableView, useTable, type Row } from './Table';

type Mine = Record<string, { team: MatchTeam | null; rank: { rank: number; p: number; n: number } | null }>;
const BADGE: Record<Phase, string> = {
  soon: 'border-rule text-muted', open: 'border-good text-good', locked: 'border-amber text-amber', live: 'border-transparent bg-[#d8282f] text-white',
  done: 'border-cyan text-cyan', final: 'border-frame text-fg-2', fixed: 'border-amber text-amber', void: 'border-rule text-muted',
};
export const Badge = ({ phase }: { phase: Phase }) => <span className={cx('flex-none border-[1.5px] px-2 py-0.5 text-[13px] font-bold', BADGE[phase])}>{PHASE[phase]}</span>;

export function Matches() {
  const { state, mode, me, api, href } = useFantasy(), now = useNow();
  const [mine, setMine] = useState<Mine>({}), [myRank, setMyRank] = useState<{ rank: number; p: number } | null>(null), [who, setWho] = useState<Row | null>(null);
  const { table, reload } = useTable('match');
  const fixtures = useMemo(() => (state?.fixtures ?? []).slice().sort((a, b) => a.start - b.start), [state?.fixtures]);
  const phase = (f: Fixture) => phaseOf(f, state?.matches[f.id], now, OPENS);
  const near = fixtures.filter(f => { const p = phase(f); return p === 'open' || p === 'locked' || p === 'live' || (p !== 'soon' && now - f.start < 30 * HOUR); });
  const key = near.map(f => f.id).join();
  useEffect(() => {
    if (!me || !key) return;
    void api<{ matches: Mine; rank: { rank: number; p: number } | null }>({ op: 'me', matches: key.split(',').slice(0, 12) }).then(r => { if (!failed(r)) { setMine(r.matches); setMyRank(r.rank); } });
  }, [me?.id, key, api]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state || !now) return <Note>Loading the season…</Note>;
  const rest = fixtures.filter(f => !near.includes(f)), next = rest.filter(f => f.start > now), past = rest.filter(f => f.start <= now).reverse();
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
      <section>
        <p className="text-sm font-semibold text-cyan">{mode === 'practice' ? 'IPL 2026, played again' : 'IPL 2027 · 27 March to 30 May'}</p>
        <h1 className="mt-1 text-[40px] font-bold leading-[0.95] lg:text-[56px]">Pick eleven, every match</h1>
        <p className="copy mt-3 max-w-[56ch] text-lg text-fg-2">A hundred credits, a captain and a bench. Teams lock when the match is due to start.</p>
      </section>
      {!state.live && mode === 'live' && fixtures.length > 0 && <Note>Live scores are off for now. Points arrive after each match, from Cricsheet.</Note>}
      {!fixtures.length && <Note>The IPL 2027 fixtures aren’t out yet. Matches appear here once they are, and each opens two days before it starts.</Note>}
      {mode === 'live' && !past.length && (
        <Link href="/fantasy?mode=practice" className="frame flex items-center justify-between gap-4 bg-[rgb(41_182_255/0.08)] p-4 hover:bg-[rgb(24_36_96/0.9)]">
          <span className="min-w-0"><span className="block text-[24px] font-bold leading-none">Practice season</span><span className="copy mt-1.5 block text-[15px] text-fg-2">Try all of it now: IPL 2026 replayed at sixty times the speed, with a hundred bots.</span></span>
          <span aria-hidden="true" className="flex-none pr-2 text-3xl font-bold text-cyan">›</span>
        </Link>
      )}
      {near.length > 0 && (
        <section aria-label="On now">
          <SectionTitle title="On now" sub="Times are Indian time" className="mb-3" />
          <ul className="grid gap-3 md:grid-cols-2">{near.map(f => <li key={f.id}><Card f={f} phase={phase(f)} now={now} mine={mine[f.id]} /></li>)}</ul>
        </section>
      )}
      {fixtures.length > 0 && (
        <section aria-label="Match contest table">
          <SectionTitle title="Match contests" sub="Every match’s points, added up" className="mb-3" />
          <TableView table={table} mine={myRank} onOpen={setWho} label="Match contest table" empty="Nobody has points yet. The table fills once the first match with teams is over." />
          {table && <button type="button" onClick={reload} className="mt-1 min-h-11 text-sm font-semibold text-cyan">Refresh</button>}
          <PersonSheet who={who} onClose={() => setWho(null)} />
        </section>
      )}
      {next.length > 0 && <List title="Coming up" all={next} phase={phase} href={href} />}
      {past.length > 0 && <List title="Played" all={past} phase={phase} href={href} />}
    </div>
  );
}

function Card({ f, phase, now, mine }: { f: Fixture; phase: Phase; now: number; mine?: Mine[string] }) {
  const { state, href } = useFantasy(), l = state!.matches[f.id];
  return (
    <FramePanel as={Link} href={href('match', { m: f.id })} className="block p-4 hover:bg-[rgb(24_36_96/0.9)]">
      <span className="flex items-center justify-between gap-3 text-sm font-semibold text-fg-2"><span className="truncate">{f.label} · {dayOf(f.start)}, {clockOf(f.start)}</span><Badge phase={phase} /></span>
      <span className="mt-2 grid gap-0.5">
        {[f.home, f.away].map((t, i) => { const inn = l?.innings.filter(x => x.team === t) ?? []; return <span key={i} className="flex items-baseline justify-between gap-3"><Side id={t} className="text-[28px] leading-tight" /><span className="tabular text-xl font-bold">{inn.map(score).join(' · ')}</span></span>; })}
      </span>
      <span className="mt-2 flex items-center justify-between gap-3 border-t border-rule pt-2.5 text-[15px] font-semibold">
        <span className="min-w-0 truncate text-fg-2">
          {phase === 'open' ? <>Locks in <b className="tabular text-white">{until(f.start - now)}</b></> : phase === 'locked' ? 'Waiting for the first scores' : phase === 'live' ? `Points updated ${ago(now - l!.at)}` : l?.result ?? PHASE[phase]}
        </span>
        <span className="flex-none text-cyan">
          {phase === 'open' ? (mine?.team ? 'Team saved ›' : 'Pick a team ›') : mine?.rank ? <span className="text-white">{pts(mine.rank.p)} pts · #{mine.rank.rank}</span> : 'Open ›'}
        </span>
      </span>
    </FramePanel>
  );
}

function List({ title, all, phase, href }: { title: string; all: Fixture[]; phase: (f: Fixture) => Phase; href: (p?: string, q?: Record<string, string>) => string }) {
  const [more, setMore] = useState(false), shown = more ? all : all.slice(0, 8);
  return (
    <section aria-label={title}>
      <SectionTitle title={title} className="mb-3" />
      <ul className="btable">
        {shown.map(f => (
          <li key={f.id}>
            <Link href={href('match', { m: f.id })} className="flex min-h-14 items-center gap-3 border-b border-rule bg-row px-3 hover:bg-[rgb(36_54_130/0.8)]">
              <span className="min-w-0 flex-1"><span className="block text-lg font-bold leading-tight"><Side id={f.home} /> v <Side id={f.away} /></span><span className="block truncate text-sm font-semibold text-fg-2">{f.label} · {dayOf(f.start)}, {clockOf(f.start)}</span></span>
              {phase(f) !== 'soon' && <Badge phase={phase(f)} />}
            </Link>
          </li>
        ))}
      </ul>
      {all.length > shown.length && <button type="button" onClick={() => setMore(true)} className="min-h-11 text-sm font-semibold text-cyan">Show all {all.length}</button>}
    </section>
  );
}
