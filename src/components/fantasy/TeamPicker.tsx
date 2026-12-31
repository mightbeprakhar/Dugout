'use client';
// Picking a match team, in three steps: the eleven, the armbands, the bench. The rules are the server's own.

import { useEffect, useMemo, useState } from 'react';
import { failed } from '../../client/fantasyApi';
import { useFantasy } from '../../client/useFantasy';
import { autoBench, autoTeam } from '../../fantasy/auto';
import type { PublicPool } from '../../fantasy/game';
import { BENCH, BUDGET, GROUPS, GROUP_NAME, LIMITS_XI, SIDE_MAX, XI, countRoles, groupOf, matchTeamError, roomFor, spent, type Group, type MatchTeam, type Priced } from '../../fantasy/squad';
import type { Card, Fixture } from '../../fantasy/types';
import { BRow, BTable, Button, IconButton, cx } from '../ui';
import { Note, ROLE_SHORT, Side } from './bits';

type Draft = { p: string[]; b: string[]; c: string; v: string };
const EMPTY: Draft = { p: [], b: [], c: '', v: '' };

export function TeamPicker({ f, pool, form, card, start, onSaved }: { f: Fixture; pool: Map<string, Priced>; form: PublicPool['players']; card?: Card; start: MatchTeam | null; onSaved: (t: MatchTeam) => void }) {
  const { players, me, api, ask, mode } = useFantasy();
  const KEY = `dugout:fantasy-draft:${mode}:${f.id}`;
  const [d, setD] = useState<Draft>(() => (start ? { p: start.p, b: start.b, c: start.c, v: start.v } : EMPTY));
  const [step, setStep] = useState<0 | 1 | 2>(0), [group, setGroup] = useState<Group>('WK'), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  // half-made teams survive a reload
  useEffect(() => { if (!start) try { const x = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Draft | null; if (x && Array.isArray(x.p) && [...x.p, ...x.b].every(i => pool.has(i))) setD(x); } catch { /* start empty */ } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (d.p.length) try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { /* full */ } }, [d, KEY]);

  const xi = d.p.map(id => pool.get(id)!).filter(Boolean), used = spent(xi), n = countRoles(xi), left = Math.round((BUDGET - used) * 10) / 10;
  const announced = useMemo(() => (card?.xi ? new Set(card.players.filter(p => p.xi).map(p => p.id)) : null), [card]);
  const worth = (p: Priced) => p.credits + (form[p.id]?.f ?? 35) / 100 + (announced && !announced.has(p.id) ? -20 : 0);
  const no = (p: Priced): string | null => (xi.length >= XI ? 'Eleven picked' : p.credits > left ? 'Too dear' : xi.filter(x => x.team === p.team).length >= SIDE_MAX ? `${SIDE_MAX} from ${p.team}` : !roomFor(xi, p.role) ? 'No room for the role' : null);
  const toggle = (id: string) => { setError(''); setD(x => (x.p.includes(id) ? { ...x, p: x.p.filter(i => i !== id), c: x.c === id ? '' : x.c, v: x.v === id ? '' : x.v } : { ...x, p: [...x.p, id], b: x.b.filter(i => i !== id) })); };
  const fill = () => { const t = autoTeam(pool, worth, d.p); if (t) { setD(x => ({ ...t, c: x.c || t.c, v: x.v && x.v !== (x.c || t.c) ? x.v : t.v === (x.c || t.c) ? t.c : t.v })); setError(''); } else setError('These picks can’t be finished within the rules. Take someone out and try again'); };
  const bad = matchTeamError(d, pool), xiBad = matchTeamError({ ...d, b: autoBench([...pool.values()], d.p, worth), c: d.p[0] ?? '', v: d.p[1] ?? '' }, pool);

  const save = async () => {
    if (!me) return ask({ why: 'Pick a name to save your team. No email, no password.', then: () => setAgain(n => n + 1) });
    setBusy(true); setError('');
    const r = await api<{ team: MatchTeam }>({ op: 'saveMatch', match: f.id, ...d });
    setBusy(false);
    if (failed(r)) return setError(r.error);
    try { localStorage.removeItem(KEY); } catch { /* fine */ }
    onSaved(r.team);
  };
  // the save that was waiting for a name
  const [again, setAgain] = useState(0);
  useEffect(() => { if (again && me) void save(); }, [again]); // eslint-disable-line react-hooks/exhaustive-deps

  const list = [...pool.values()].filter(p => groupOf(p.role) === group).sort((a, b) => b.credits - a.credits || (form[b.id]?.f ?? 0) - (form[a.id]?.f ?? 0));
  const who = (p: Priced) => { const x = players.get(p.id)!, fm = form[p.id]?.f; return <span className="min-w-0"><span className="block truncate text-[17px] font-semibold leading-tight">{x.name}</span><span className="block truncate text-[13px] font-semibold text-fg-2"><Side id={p.team} />{fm !== undefined && ` · ${fm} a match`}{announced && (announced.has(p.id) ? <span className="text-good"> · Playing</span> : ' · Not in the XI')}</span></span>; };
  const move = (i: number, by: number) => setD(x => { const b = x.b.slice(), [m] = b.splice(i, 1); b.splice(i + by, 0, m!); return { ...x, b }; });

  return (
    <section aria-label="Pick your team" className="pb-28">
      <div className="sticky top-0 z-10 -mx-4 border-b border-frame bg-[rgb(5_8_25/0.96)] px-4 py-2.5 lg:-mx-8 lg:px-8">
        <div className="flex items-end justify-between gap-3">
          <p className="tabular text-lg font-bold" data-testid="picked">{xi.length}<span className="text-fg-2">/{XI}</span> <span className="text-sm font-semibold text-fg-2">{[f.home, f.away].map(t => `${t} ${xi.filter(p => p.team === t).length}`).join(' · ')}</span></p>
          <p className={cx('tabular text-lg font-bold', left < 0 && 'text-[#ff9a8f]')}>{left.toFixed(1)} <span className="text-sm font-semibold text-fg-2">credits left</span></p>
        </div>
        <div className="mt-1.5 h-1.5 bg-slot" aria-hidden="true"><div className="h-full bg-cyan transition-[width]" style={{ width: `${Math.min(100, (used / BUDGET) * 100)}%` }} /></div>
      </div>

      <div className="mt-3 grid grid-cols-3 border-[1.5px] border-frame" role="tablist" aria-label="Steps">
        {['Eleven', 'Captain', 'Bench'].map((l, i) => <button key={l} type="button" role="tab" aria-selected={step === i} disabled={i > 0 && !!xiBad} onClick={() => setStep(i as 0 | 1 | 2)} className={cx('min-h-11 font-bold disabled:opacity-40', step === i ? 'bg-blue' : 'text-fg-2')}>{i + 1}. {l}</button>)}
      </div>

      {step === 0 && <>
        <div className="mt-3 grid grid-cols-4 gap-1.5">
          {GROUPS.map(g => <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)} className={cx('min-h-12 border-[1.5px] font-bold leading-tight', group === g ? 'border-amber bg-[rgb(232_181_58/0.14)]' : 'border-rule text-fg-2')}>{ROLE_SHORT[g]} <span className="tabular">{n[g]}</span><span className="block text-[12px] font-semibold text-muted">{LIMITS_XI[g][0]}–{LIMITS_XI[g][1]}</span></button>)}
        </div>
        <div className="mt-3 flex items-center justify-between gap-3"><h2 className="text-xl font-bold">{GROUP_NAME[group]}</h2><Button onClick={fill}>{d.p.length ? 'Finish it for me' : 'Pick for me'}</Button></div>
        <BTable cols="minmax(0,1fr) 3.5rem 2.75rem" className="mt-3" head={['Player', 'Credits', '']} label={GROUP_NAME[group]}>
          {list.map(p => { const on = d.p.includes(p.id), why = on ? null : no(p); return (
            <BRow key={p.id} className={cx('min-h-14', why && 'opacity-50')} onClick={() => { if (why) setError(why === 'Eleven picked' ? 'You have eleven. Take someone out first' : `${players.get(p.id)!.name}: ${why.toLowerCase()}`); else toggle(p.id); }} pressed={on} label={`${players.get(p.id)!.name}, ${p.credits} credits`} mine={on ? '#6fe3b4' : null}>
              {who(p)}<span className="tabular text-right text-lg font-bold">{p.credits.toFixed(1)}</span><span aria-hidden="true" className={cx('text-right text-2xl font-bold', on ? 'text-good' : 'text-cyan')}>{on ? '✓' : '+'}</span>
            </BRow>); })}
        </BTable>
      </>}

      {step === 1 && <>
        <p className="copy mt-3 text-fg-2">The captain scores double, the vice-captain one and a half times. If the captain doesn’t play, the vice-captain scores double.</p>
        <BTable cols="minmax(0,1fr) 3.25rem 3.25rem" className="mt-3" head={['Player', '', '']} label="Captain and vice-captain">
          {xi.map(p => <BRow key={p.id} className="min-h-14">{who(p)}
            {(['c', 'v'] as const).map(k => <button key={k} type="button" aria-pressed={d[k] === p.id} aria-label={`${players.get(p.id)!.name} as ${k === 'c' ? 'captain' : 'vice-captain'}`} onClick={() => setD(x => ({ ...x, [k]: p.id, ...(k === 'c' && x.v === p.id ? { v: x.c } : k === 'v' && x.c === p.id ? { c: x.v } : {}) }))} className={cx('size-11 justify-self-end border-[1.5px] font-bold', d[k] === p.id ? 'border-amber bg-amber text-black' : 'border-frame text-fg-2')}>{k === 'c' ? 'C' : 'VC'}</button>)}
          </BRow>)}
        </BTable>
      </>}

      {step === 2 && <>
        <p className="copy mt-3 text-fg-2">Four stand by, in this order. They come in for anyone who doesn’t play: the same role first, then any role that keeps your team within its rules and credits.</p>
        <BTable cols="1.5rem minmax(0,1fr) auto" className="mt-3" head={['', 'Bench', '']} label="Your bench">
          {d.b.map((id, i) => <BRow key={id} className="min-h-14"><span className="tabular font-bold">{i + 1}</span>{who(pool.get(id)!)}<span className="flex gap-1.5"><IconButton disabled={!i} onClick={() => move(i, -1)} aria-label={`Move ${players.get(id)!.name} up`}>↑</IconButton><IconButton onClick={() => setD(x => ({ ...x, b: x.b.filter(k => k !== id) }))} aria-label={`Take ${players.get(id)!.name} off the bench`}>✕</IconButton></span></BRow>)}
          {!d.b.length && <BRow className="min-h-14 !grid-cols-1"><span className="copy text-fg-2">Nobody yet</span></BRow>}
        </BTable>
        {d.b.length < BENCH && <>
          <div className="mt-4 flex items-center justify-between gap-3"><h2 className="text-xl font-bold">Add {BENCH - d.b.length} more</h2><Button onClick={() => setD(x => ({ ...x, b: [...x.b, ...autoBench([...pool.values()], x.p, worth, 12).filter(i => !x.b.includes(i))].slice(0, BENCH) }))}>Pick for me</Button></div>
          <BTable cols="2.75rem minmax(0,1fr) 3.5rem" className="mt-3" head={['', 'Player', 'Credits']} label="Players for the bench">
            {[...pool.values()].filter(p => !d.p.includes(p.id) && !d.b.includes(p.id)).sort((a, b) => worth(b) - worth(a)).map(p => <BRow key={p.id} className="min-h-14" onClick={() => setD(x => ({ ...x, b: [...x.b, p.id] }))} label={`Add ${players.get(p.id)!.name} to the bench`}><span className="text-sm font-bold text-fg-2">{ROLE_SHORT[groupOf(p.role)]}</span>{who(p)}<span className="tabular text-right text-lg font-bold">{p.credits.toFixed(1)}</span></BRow>)}
          </BTable>
        </>}
      </>}

      <div className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t-[1.5px] border-frame bg-[rgb(5_8_25/0.96)] px-4 pt-3">
        <div className="mx-auto flex max-w-[1100px] items-center gap-3">
          <p role="status" className={cx('copy min-w-0 flex-1 text-[15px]', error ? 'text-[#ff9a8f]' : 'text-fg-2')}>{error || (step === 0 ? xiBad ?? 'Eleven picked' : bad ?? 'Ready to save')}</p>
          {step === 0 && <Button variant="primary" className="min-h-12 flex-none px-6" disabled={!!xiBad} onClick={() => setStep(1)}>Captain ›</Button>}
          {step === 1 && <Button variant="primary" className="min-h-12 flex-none px-6" disabled={!d.c || !d.v} onClick={() => setStep(2)}>Bench ›</Button>}
          {step === 2 && <Button variant="primary" className="min-h-12 flex-none px-6" disabled={busy || !!bad} onClick={() => void save()}>{busy ? 'Saving…' : 'Save team'}</Button>}
        </div>
      </div>
    </section>
  );
}
