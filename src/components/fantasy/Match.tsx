'use client';
// One match: pick a team until it locks, then watch the points come in, with how each was earned.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { failed } from '../../client/fantasyApi';
import { useFantasy, useNow } from '../../client/useFantasy';
import { OPENS, scoreTeam, type PublicPool, type Result } from '../../fantasy/game';
import { cardPoints } from '../../fantasy/points';
import type { MatchTeam, Priced } from '../../fantasy/squad';
import type { Card, FantasyPlayer, Fixture } from '../../fantasy/types';
import { BRow, BTable, Button, FramePanel, SectionTitle, cx } from '../ui';
import { Breakdown, Note, Sheet, Side, ago, clockOf, dayOf, phaseOf, plus, pts, roleOf, score, until } from './bits';
import { Badge } from './Matches';
import { ReportName } from './Report';
import { TableView, useTable, type Row } from './Table';
import { TeamPicker } from './TeamPicker';

/** The match's prices, as the server fixed them. */
export function usePool(match: string, open: boolean): { pool: Map<string, Priced> | null; form: PublicPool['players']; error: string } {
  const { read, players } = useFantasy(), [got, setGot] = useState<PublicPool | null>(null), [error, setError] = useState('');
  useEffect(() => { if (open) void read<PublicPool>(`k=pool&m=${match}`).then(r => { if (failed(r)) setError(r.error); else { setGot(r); setError(''); } }); }, [read, match, open]);
  const pool = useMemo(() => {
    if (!got || !players.size) return null;
    return new Map(Object.entries(got.players).flatMap(([id, x]) => { const p = players.get(id); return p ? [[id, { id, team: x.t, role: p.role, credits: x.c }] as [string, Priced]] : []; }));
  }, [got, players]);
  return { pool, form: got?.players ?? {}, error };
}

export function MatchPage({ id }: { id: string }) {
  const { state } = useFantasy(), now = useNow(), f = state?.fixtures.find(x => x.id === id);
  if (!state || !now) return <Note>Loading the match…</Note>;
  if (!f) return <Note tone="bad">No such match.</Note>;
  return <TheMatch key={id} f={f} now={now} />;
}

function TheMatch({ f, now }: { f: Fixture; now: number }) {
  const { state, cards, needCard, me, api, players } = useFantasy();
  const line = state!.matches[f.id], info = cards[f.id], phase = phaseOf(f, line, now, OPENS), open = phase === 'open';
  const { pool, form, error } = usePool(f.id, phase !== 'soon');
  const [mine, setMine] = useState<{ team: MatchTeam | null; rank: { rank: number; p: number; n: number } | null } | null>(null), [edit, setEdit] = useState(false);
  const started = !open && phase !== 'soon';
  const { table, reload } = useTable(started ? `m:${f.id}` : null, `${line?.status}${line?.at}`);

  useEffect(() => { if (line && (!info || info.card.at < line.at)) needCard(f.id); }, [line, info, needCard, f.id]);
  const load = useCallback(() => { if (me) void api<{ matches: Record<string, NonNullable<typeof mine>> }>({ op: 'me', matches: [f.id] }).then(r => { if (!failed(r)) setMine(r.matches[f.id] ?? null); }); else setMine(null); }, [me?.id, api, f.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load, table, started]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <FramePanel className="p-4 lg:p-5">
        <div className="flex items-center justify-between gap-3 text-sm font-semibold text-fg-2"><span className="min-w-0 truncate">{f.label} · {dayOf(f.start)}, {clockOf(f.start)}{f.venue && ` · ${f.venue}`}</span><Badge phase={phase} /></div>
        <h1 className="sr-only">{f.home ?? 'TBC'} v {f.away ?? 'TBC'}</h1>
        {[f.home, f.away].map((t, i) => <div key={i} className="mt-1 flex items-baseline justify-between gap-3"><Side id={t} className="text-[34px] leading-tight lg:text-[42px]" /><span className="tabular text-2xl font-bold">{(line?.innings ?? []).filter(x => x.team === t).map(score).join(' · ')}</span></div>)}
        <p className="mt-2 border-t border-rule pt-2.5 text-[15px] font-semibold" aria-live="polite">
          {phase === 'soon' ? <>Opens for teams {dayOf(f.start - OPENS)}, {clockOf(f.start - OPENS)}</>
            : open ? <>Teams lock in <b className="tabular text-xl">{until(f.start - now)}</b></>
              : phase === 'locked' ? 'Teams are locked. Points start with the first scorecard'
                : phase === 'live' ? <>Points updated {ago(now - line!.at)}{line!.source === 'manual' && ', by hand'}</>
                  : <>{line?.result ?? 'Over'}{phase === 'done' && ' · Points are checked against Cricsheet later'}</>}
        </p>
        {phase === 'fixed' && <p data-testid="corrected" className="mt-2 font-bold text-amber">Points corrected after the match</p>}
      </FramePanel>

      {error && <Note tone="bad">{error}</Note>}
      {phase === 'soon' && <Note>Both squads and their prices show here two days before the start.</Note>}
      {open && (!pool ? <Note>Loading the squads…</Note> : mine?.team && !edit
        ? <section aria-label="Your team"><SectionTitle title="Your team is in" sub="You can change it until the match locks" className="mb-3" /><TeamView team={mine.team} f={f} pool={pool} card={info?.card} /><Button variant="primary" className="mt-4 min-h-12 w-full sm:w-auto sm:px-10" onClick={() => setEdit(true)}>Change the team</Button></section>
        : <TeamPicker key={mine?.team?.at ?? 0} f={f} pool={pool} form={form} card={info?.card} start={mine?.team ?? null} onSaved={t => { setMine({ team: t, rank: null }); setEdit(false); window.scrollTo({ top: 0 }); }} />)}
      {started && pool && <After f={f} pool={pool} card={info?.card} changes={info?.changes} mine={mine} table={table} reload={reload} players={players} />}
    </div>
  );
}

type AfterProps = { f: Fixture; pool: Map<string, Priced>; card?: Card; changes?: { id: string; was: number; now: number }[]; mine: { team: MatchTeam | null; rank: { rank: number; p: number; n: number } | null } | null; table: ReturnType<typeof useTable>['table']; reload: () => void; players: Map<string, FantasyPlayer> };
function After({ f, pool, card, changes, mine, table, reload }: AfterProps) {
  const { read } = useFantasy(), [tab, setTab] = useState<'team' | 'table' | 'players'>('team');
  const [rival, setRival] = useState<{ row: Row; team: MatchTeam | null } | null>(null);
  const see = (row: Row) => { setRival({ row, team: null }); void read<{ team: MatchTeam | null }>(`k=team&m=${f.id}&u=${encodeURIComponent(row.u)}`).then(r => { if (!failed(r)) setRival(x => (x?.row.u === row.u ? { row, team: r.team } : x)); }); };
  return (
    <section>
      <div role="tablist" aria-label="This match" className="mb-4 grid grid-cols-3 border-[1.5px] border-frame">
        {([['team', 'My team'], ['table', 'Table'], ['players', 'Points']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cx('min-h-12 text-[17px] font-bold', tab === k ? 'bg-blue' : 'text-fg-2 hover:text-white')}>{l}</button>)}
      </div>
      {tab === 'team' && (mine?.team
        ? <>{mine.rank && <p className="mb-3 text-lg font-bold">Rank {mine.rank.rank} <span className="font-semibold text-fg-2">of {mine.rank.n.toLocaleString('en-IN')}</span></p>}<TeamView team={mine.team} f={f} pool={pool} card={card} /></>
        : <Note>You didn’t have a team in this match. The next one is open under Matches.</Note>)}
      {tab === 'table' && <><TableView table={table} mine={mine?.rank} onOpen={see} label="This match’s table" empty="Nobody picked a team for this match." /><button type="button" onClick={reload} className="mt-1 min-h-11 text-sm font-semibold text-cyan">Refresh</button></>}
      {tab === 'players' && <AllPlayers f={f} pool={pool} card={card} changes={changes} />}
      <Sheet open={!!rival} onClose={() => setRival(null)} title={rival?.row.name ?? ''} sub={rival && `#${rival.row.rank} · ${pts(rival.row.p)} points`}>
        {rival?.team ? <TeamView team={rival.team} f={f} pool={pool} card={card} /> : <Note>Loading the team…</Note>}
        {rival && <ReportName u={rival.row.u} name={rival.row.name} />}
      </Sheet>
    </section>
  );
}

/** Points so far, from the same card the server scores. */
export function resultOf(card: Card | undefined, players: Map<string, FantasyPlayer>): Result | undefined {
  if (!card) return undefined;
  return { status: card.status, at: card.at, played: card.xi || card.innings.length ? card.players.filter(p => p.xi || p.sub).map(p => p.id) : [], pts: cardPoints(card, id => players.get(id)?.role ?? 'BAT') };
}

/** A saved team: the eleven who count, the armbands, who came off the bench, and everyone's points. */
export function TeamView({ team, f, pool, card }: { team: MatchTeam; f: Fixture; pool: Map<string, Priced>; card?: Card }) {
  const { players } = useFantasy(), [open, setOpen] = useState<string | null>(null);
  const r = useMemo(() => resultOf(card, players), [card, players]), s = useMemo(() => scoreTeam(team, r, pool), [team, r, pool]);
  const scored = !!r && !['upcoming', 'toss'].includes(r.status), known = !!r?.played.length;
  const order = ['WK', 'BAT', 'AR', 'BOWL'], xi = s.xi.slice().sort((a, b) => order.indexOf(roleOf(pool.get(a)!)) - order.indexOf(roleOf(pool.get(b)!)));
  const band = (id: string) => (id === s.double ? 'C' : id === s.half ? 'VC' : null);
  const row = (id: string, bench?: number) => {
    const p = players.get(id), x = pool.get(id), sw = s.swaps.find(w => w.in === id), out = s.swaps.find(w => w.out === id);
    if (!p || !x) return null;
    return (
      <BRow key={id} className="min-h-12" onClick={() => setOpen(id)} label={`${p.name}: how the points were earned`}>
        <span className="tabular text-sm font-bold text-fg-2">{bench ?? roleOf(p)}</span>
        <span className="min-w-0"><span className="block truncate text-[17px] font-semibold leading-tight">{p.name}{band(id) && <b className="ml-1.5 bg-amber px-1.5 text-[13px] text-black">{band(id)}</b>}</span>
          <span className="block truncate text-[13px] font-semibold text-fg-2"><Side id={x.team} />{sw && ` · in for ${players.get(sw.out)?.name}`}{out && ' · didn’t play'}{!sw && !out && known && !r!.played.includes(id) && ' · not in the XI'}</span></span>
        <span className="tabular text-right text-xl font-bold">{scored ? pts(bench ? r!.pts[id] ?? 0 : s.by[id] ?? 0) : x.credits.toFixed(1)}</span>
      </BRow>
    );
  };
  const p = open ? players.get(open) : null;
  const benched = [...team.b.filter(id => !s.xi.includes(id)), ...s.swaps.map(w => w.out)];
  return (
    <div className="grid gap-4" data-testid="team">
      <BTable cols="2.75rem minmax(0,1fr) 4.5rem" head={['', 'Eleven', scored ? 'Points' : 'Credits']} label="The eleven">
        {xi.map(id => row(id))}
        {scored && <BRow className="min-h-12 !grid-cols-[minmax(0,1fr)_6rem]"><span className="text-lg font-bold">Total</span><span data-testid="team-total" className="tabular text-right text-2xl font-bold text-amber">{pts(s.p)}</span></BRow>}
      </BTable>
      {benched.length > 0 && <BTable cols="2.75rem minmax(0,1fr) 4.5rem" head={['', 'Bench, in order', '']} label="The bench">{benched.map((id, i) => row(id, i + 1))}</BTable>}
      <Sheet open={!!p} onClose={() => setOpen(null)} title={p?.name ?? ''} sub={p && `${pool.get(p.id)?.team} · ${f.label}`}>{p && <Breakdown p={card?.players.find(x => x.id === p.id)} player={p} times={band(p.id)} />}</Sheet>
    </div>
  );
}

function AllPlayers({ f, pool, card, changes }: { f: Fixture; pool: Map<string, Priced>; card?: Card; changes?: { id: string; was: number; now: number }[] }) {
  const { players } = useFantasy(), [open, setOpen] = useState<string | null>(null);
  const r = useMemo(() => resultOf(card, players), [card, players]);
  if (!r?.played.length) return <Note>Nobody has points yet.</Note>;
  const list = r.played.slice().sort((a, b) => (r.pts[b] ?? 0) - (r.pts[a] ?? 0)), p = open ? players.get(open) : null, ch = changes?.find(c => c.id === open);
  return (
    <>
      <BTable cols="minmax(0,1fr) 3.5rem 4.5rem" head={['Player', 'Role', 'Points']} label="Everyone’s points">
        {list.map(id => { const x = players.get(id); if (!x) return null; const c = changes?.find(k => k.id === id); return (
          <BRow key={id} className="min-h-12" onClick={() => setOpen(id)} label={`${x.name}: how the points were earned`}>
            <span className="min-w-0"><span className="block truncate text-[17px] font-semibold leading-tight">{x.name}</span><span className="block text-[13px] font-semibold text-fg-2"><Side id={pool.get(id)?.team ?? x.team} />{c && <span className="text-amber"> · was {pts(c.was)}</span>}</span></span>
            <span className="text-sm font-bold text-fg-2">{roleOf(x)}</span><span className="tabular text-right text-xl font-bold">{pts(r.pts[id] ?? 0)}</span>
          </BRow>); })}
      </BTable>
      <Sheet open={!!p} onClose={() => setOpen(null)} title={p?.name ?? ''} sub={p && `${pool.get(p.id)?.team ?? p.team} · ${f.label}`}>
        {p && <Breakdown p={card?.players.find(x => x.id === p.id)} player={p} note={ch && <Note className="mt-3">Corrected after the match: {pts(ch.was)} during it, {pts(ch.now)} now ({plus(ch.now - ch.was)}).</Note>} />}
      </Sheet>
    </>
  );
}
