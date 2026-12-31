'use client';
// /fantasy/season: fifteen players for the whole IPL. Your team this gameweek, transfers, boosters, points week by week.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { failed } from '../../client/fantasyApi';
import { useFantasy, useNow } from '../../client/useFantasy';
import { autoSquad } from '../../fantasy/auto';
import { GROUPS, GROUP_NAME, countRoles, groupOf, type Group, type Priced } from '../../fantasy/squad';
import { BOOSTS, BOOST_NAME, SEASON, cost, elevenError, moves, pickEleven, scoreSide, squadOf, squadRoles, type Boost, type Eleven, type LockedSide, type MySeason, type SeasonInfo } from '../../fantasy/season';
import type { FantasyPlayer } from '../../fantasy/types';
import { BRow, BTable, Button, FramePanel, IconButton, SectionTitle, cx } from '../ui';
import { Breakdown, Note, Sheet, Side, clockOf, dayOf, plus, pts, roleOf, until, vs } from './bits';
import { ReportName } from './Report';
import { TableView, useTable, type Row } from './Table';

type Mine = MySeason & { me: { id: string } };
const BOOST_SAYS: Record<Boost, string> = { wild: 'Any number of transfers this gameweek, and you keep the new squad.', triple: 'Your captain scores three times instead of double.', hit: 'Any squad for one gameweek. Then your old one comes back.' };
const round = (n: number) => Math.round(n * 10) / 10;

export function Season() {
  const { state, me, read, api, ask } = useFantasy(), now = useNow();
  const [info, setInfo] = useState<SeasonInfo | null>(null), [mine, setMine] = useState<Mine | null>(null), [error, setError] = useState(''), [tab, setTab] = useState<'team' | 'points' | 'table'>('team');
  // a squad started before there was a name stays on screen while the new player is looked up
  const editing = useRef(false);
  const loadInfo = useCallback(() => { void read<SeasonInfo>('k=season').then(r => { if (failed(r)) setError(r.error); else { setInfo(r); setError(''); } }); }, [read]);
  const loadMine = useCallback(() => { if (me) void api<Mine>({ op: 'season' }).then(r => { if (failed(r)) setError(r.error); else setMine(r); }); else setMine(null); }, [me?.id, api]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadInfo(); }, [loadInfo]);
  useEffect(() => { loadMine(); }, [loadMine]);
  const open = info?.weeks.find(w => w.n === info.open), passed = !!open && now > 0 && now >= open.lock;
  useEffect(() => { if (passed) { const id = setTimeout(() => { loadInfo(); loadMine(); }, 3000 + Math.random() * 10_000); return () => clearTimeout(id); } }, [passed, loadInfo, loadMine]);

  if (error && !info) return <Note tone="bad">{error}</Note>;
  if (!info || !state || !now) return <Note>Loading the season…</Note>;
  const locked = info.weeks.filter(w => w.locked).map(w => w.n);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <section>
        <p className="text-sm font-semibold text-cyan">Season-long</p>
        <h1 className="mt-1 text-[40px] font-bold leading-[0.95] lg:text-[56px]">Fifteen for the season</h1>
        <p className="copy mt-3 max-w-[56ch] text-lg text-fg-2">Eleven of them count in every match of a gameweek. Change a few as you go, and time your three boosters.</p>
      </section>
      {!info.weeks.length ? <Note>The gameweeks appear here once the fixtures are out.</Note> : <>
        {mine?.team && <FramePanel className="grid grid-cols-3 divide-x divide-rule p-3 text-center">
          <Stat label="Points" value={mine.rank ? pts(mine.rank.p) : '0'} /><Stat label="Rank" value={mine.rank ? `#${mine.rank.rank}` : '–'} /><Stat label="Transfers left" value={String(Math.max(0, mine.allowance - mine.used))} />
        </FramePanel>}
        <div role="tablist" aria-label="Season" className="grid grid-cols-3 border-[1.5px] border-frame">
          {([['team', 'My team'], ['points', 'Points'], ['table', 'Table']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cx('min-h-12 text-[17px] font-bold', tab === k ? 'bg-blue' : 'text-fg-2 hover:text-white')}>{l}</button>)}
        </div>
        {tab === 'team' && (open && !passed
          ? <><p className="font-semibold text-fg-2">Gameweek {open.n} locks in <b className="tabular text-xl text-white">{until(open.lock - now)}</b> <span className="whitespace-nowrap">({dayOf(open.lock)}, {clockOf(open.lock)})</span></p>
            {me && !mine && !editing.current ? <Note>Loading your team…</Note> : <Editor key={`${open.n}-${mine?.team?.at ?? 0}`} info={info} mine={mine} onSaved={setMine} ask={ask} editing={editing} />}</>
          : <Note>{passed ? 'This gameweek has just locked. The next one opens in a few seconds.' : 'Every gameweek has locked. Thanks for playing.'}</Note>)}
        {tab === 'points' && (locked.length ? <WeekPoints weeks={locked} u={me?.id ?? null} /> : <Note>Points show here once the first gameweek locks.</Note>)}
        {tab === 'table' && <Tables weeks={locked} mine={mine} />}
      </>}
    </div>
  );
}
export const Stat = ({ label, value }: { label: string; value: string }) => <div className="min-w-0 px-1"><div className="tabular truncate text-[26px] font-bold leading-none">{value}</div><div className="mt-1 text-[13px] font-semibold text-fg-2">{label}</div></div>;

// ---------- picking ----------

function Editor({ info, mine, onSaved, ask, editing }: { editing: { current: boolean }; info: SeasonInfo; mine: Mine | null; onSaved: (m: Mine) => void; ask: ReturnType<typeof useFantasy>['ask'] }) {
  const { players, api, me, now } = useFantasy(), team = mine?.team ?? null, base = team?.base ?? null;
  const pool = useMemo(() => new Map([...players.values()].filter(p => info.prices[p.id] !== undefined && (!p.joined || Date.parse(p.joined) <= now())).map(p => [p.id, { id: p.id, team: p.team, role: p.role, credits: info.prices[p.id]! } as Priced])), [players, info.prices, now]);
  const [d, setD] = useState<Eleven>(() => (team ? { p: team.p, b: team.b, c: team.c, v: team.v } : { p: [], b: [], c: '', v: '' }));
  const [boost, setBoost] = useState<Boost | null>(team?.boost ?? null), [adding, setAdding] = useState<Group | null>(null), [swap, setSwap] = useState<string | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [again, setAgain] = useState(0);

  const all = squadOf(d), ps = all.flatMap(id => pool.get(id) ?? []), n = countRoles(ps), full = all.length === SEASON.squad;
  const had = new Set(base ? squadOf(base) : []), price = (id: string) => info.prices[id] ?? 0;
  const bank = round((base?.bank ?? SEASON.budget) + [...had].filter(id => !all.includes(id)).reduce((x, id) => x + price(id), 0) - all.filter(id => !had.has(id)).reduce((x, id) => x + price(id), 0));
  const made = moves(d, base), takes = cost({ ...d, base, boost }), left = (mine?.allowance ?? SEASON.allowance) - (team?.used ?? 0);
  const dirty = !team || JSON.stringify([d.p, d.b, d.c, d.v, boost]) !== JSON.stringify([team.p, team.b, team.c, team.v, team.boost]);
  const worth = (p: Priced) => players.get(p.id)!.rating;
  useEffect(() => { editing.current = true; return () => { editing.current = false; }; }, [editing]);

  /** Whoever is in the squad, keep a legal eleven out of them. */
  const arrange = (ids: string[], c = d.c, v = d.v): Eleven => { const s = ids.map(id => pool.get(id)!), e = pickEleven(s, p => worth(p) + (d.p.includes(p.id) ? 200 : 0)); const cap = e.p.includes(c) ? c : e.c, vice = e.p.includes(v) && v !== cap ? v : e.p.find(x => x !== cap) ?? ''; return { ...e, c: cap, v: vice }; };
  const add = (id: string) => { const ids = [...all, id]; setD(ids.length === SEASON.squad ? arrange(ids) : { ...d, b: [...d.b, id] }); setError(''); if (ids.length === SEASON.squad || countRoles(ids.map(i => pool.get(i)!))[groupOf(pool.get(id)!.role)] >= SEASON.roles[groupOf(pool.get(id)!.role)][1]) setAdding(null); };
  const drop = (id: string) => { const keep = all.filter(x => x !== id); setD({ p: [], b: keep, c: d.c === id ? '' : d.c, v: d.v === id ? '' : d.v }); setAdding(groupOf(pool.get(id)?.role ?? players.get(id)!.role)); setSwap(null); };
  const fill = () => {
    const budget = round(bank + ps.reduce((x, p) => x + p.credits, 0)), t = autoSquad(pool, worth, all, budget);
    if (t) { setD(arrange(squadOf(t))); setError(''); } else setError('These players can’t be finished within the rules. Take one out and try again');
  };
  // swap someone in the eleven with someone on the bench, if the roles allow it
  const tap = (id: string) => {
    if (!swap || swap === id) return setSwap(swap === id ? null : id);
    const a = d.p.includes(swap) ? swap : id, b = a === swap ? id : swap;
    if (d.p.includes(a) && d.b.includes(b)) {
      const next = { ...d, p: d.p.map(x => (x === a ? b : x)), b: d.b.map(x => (x === b ? a : x)), c: d.c === a ? b : d.c, v: d.v === a ? b : d.v }, bad = elevenError(next, pool);
      if (bad) setError(bad); else { setD(next); setError(''); }
    } else if (d.b.includes(swap) && d.b.includes(id)) setD({ ...d, b: d.b.map(x => (x === swap ? id : x === id ? swap : x)) });
    else return setSwap(id);
    setSwap(null);
  };
  const bad = !full ? `${SEASON.squad - all.length} more to pick` : squadRoles(ps) ?? (bank < 0 ? `Over budget by ${(-bank).toFixed(1)}` : null) ?? elevenError(d, pool) ?? (takes > left ? `That takes ${takes} transfers and you have ${left} left` : null);
  const save = async () => {
    if (!me) return ask({ why: 'Pick a name to save your squad. No email, no password.', then: () => setAgain(x => x + 1) });
    setBusy(true); setError('');
    const r = await api<Mine>({ op: 'saveSeason', ...d, boost });
    setBusy(false);
    if (failed(r)) setError(r.error); else onSaved(r);
  };
  useEffect(() => { if (again && me) void save(); }, [again]); // eslint-disable-line react-hooks/exhaustive-deps

  const row = (id: string, i: number, bench: boolean) => { const p = players.get(id); if (!p) return null; const mv = info.moved[id], sel = swap === id; return (
    <BRow key={id} className="min-h-14" mine={sel ? '#e8b53a' : base && !had.has(id) ? '#6fe3b4' : null}>
      <span className="text-sm font-bold text-fg-2">{bench ? i + 1 : roleOf(p)}</span>
      <button type="button" onClick={() => tap(id)} aria-pressed={sel} aria-label={`${p.name}: swap`} className="min-h-12 min-w-0 text-left"><span className="block truncate text-[17px] font-semibold leading-tight">{p.name}{(d.c === id || d.v === id) && !bench && <b className="ml-1.5 bg-amber px-1.5 text-[13px] text-black">{d.c === id ? 'C' : 'VC'}</b>}</span><span className="block truncate text-[13px] font-semibold text-fg-2"><Side id={p.team} />{bench && ` · ${roleOf(p)}`} · {price(id).toFixed(1)}{mv ? <span className={mv > 0 ? 'text-good' : 'text-[#ff9a8f]'}> {plus(mv)}</span> : null}</span></button>
      <span className="flex justify-end gap-1.5">
        {!bench && sel && <><SmallKey on={d.c === id} onClick={() => { setD({ ...d, c: id, v: d.v === id ? d.c : d.v }); setSwap(null); }} label={`${p.name} as captain`}>C</SmallKey><SmallKey on={d.v === id} onClick={() => { setD({ ...d, v: id, c: d.c === id ? d.v : d.c }); setSwap(null); }} label={`${p.name} as vice-captain`}>VC</SmallKey></>}
        <IconButton onClick={() => drop(id)} aria-label={`Take ${p.name} out`}>✕</IconButton>
      </span>
    </BRow>); };

  return (
    <section aria-label="Your squad" className="pb-28">
      <div className="sticky top-0 z-10 -mx-4 flex items-center justify-between gap-3 border-b border-frame bg-night px-4 py-2.5 lg:-mx-8 lg:px-8">
        <p className="tabular text-lg font-bold">{all.length}<span className="text-fg-2">/{SEASON.squad}</span></p>
        <p className="tabular text-sm font-semibold text-fg-2">{base ? <>{made} transfer{made === 1 ? '' : 's'}{boost === 'wild' || boost === 'hit' ? ', all free' : takes ? <>, <b className="text-amber">{takes} from your allowance</b></> : ', free'}</> : 'Change it freely until it locks'}</p>
        <p className={cx('tabular text-lg font-bold', bank < 0 && 'text-[#ff9a8f]')}>{bank.toFixed(1)} <span className="text-sm font-semibold text-fg-2">left</span></p>
      </div>

      {full && d.p.length === 11 ? <>
        <p className="copy mt-3 text-fg-2">{swap ? 'Now tap who to swap with, or make him captain.' : 'Tap a player to swap him with the bench or to make him captain.'}</p>
        <BTable cols="2.5rem minmax(0,1fr) auto" className="mt-3" head={['', 'Eleven', '']} label="The eleven">{GROUPS.flatMap(g => d.p.filter(id => groupOf(pool.get(id)!.role) === g)).map((id, i) => row(id, i, false))}</BTable>
        <BTable cols="2.5rem minmax(0,1fr) auto" className="mt-4" head={['', 'Bench, in order', '']} label="The bench">{d.b.map((id, i) => row(id, i, true))}</BTable>
      </> : <>
        <div className="mt-3 flex items-center justify-between gap-3"><h2 className="text-xl font-bold">Your squad</h2><Button onClick={fill}>{all.length ? 'Finish it for me' : 'Pick for me'}</Button></div>
        {GROUPS.map(g => <BTable key={g} cols="minmax(0,1fr) 3.5rem 2.75rem" className="mt-3" head={[`${GROUP_NAME[g]} · ${n[g]} of ${SEASON.roles[g][0]}–${SEASON.roles[g][1]}`, '', '']} label={GROUP_NAME[g]}>
          {all.filter(id => groupOf(pool.get(id)!.role) === g).map(id => <BRow key={id} className="min-h-14"><span className="min-w-0"><span className="block truncate text-[17px] font-semibold leading-tight">{players.get(id)!.name}</span><Side id={players.get(id)!.team} className="text-[13px]" /></span><span className="tabular text-right text-lg font-bold">{price(id).toFixed(1)}</span><IconButton onClick={() => drop(id)} aria-label={`Take ${players.get(id)!.name} out`}>✕</IconButton></BRow>)}
          {n[g] < SEASON.roles[g][1] && !full && <BRow className="min-h-12 !grid-cols-1" onClick={() => setAdding(g)}><span className="font-bold text-cyan">+ Add {g === 'WK' ? 'a wicketkeeper' : g === 'BAT' ? 'a batter' : g === 'AR' ? 'an all-rounder' : 'a bowler'}</span></BRow>}
        </BTable>)}
      </>}

      <section className="mt-6" aria-label="Boosters">
        <SectionTitle size="md" title="Boosters" sub="Each once a season, one a gameweek" className="mb-3" />
        <div className="grid gap-2 sm:grid-cols-3">
          {BOOSTS.map(b => { const usedIn = team?.boosts[b], early = !base && b !== 'triple', on = boost === b; return (
            <button key={b} type="button" aria-pressed={on} disabled={usedIn !== undefined || early} onClick={() => setBoost(on ? null : b)} className={cx('min-h-16 border-[1.5px] p-3 text-left disabled:opacity-50', on ? 'border-amber bg-[rgb(232_181_58/0.14)]' : 'border-frame')}>
              <span className="flex justify-between gap-2 text-lg font-bold">{BOOST_NAME[b]}<span className="text-sm text-fg-2">{usedIn !== undefined ? `Used in GW ${usedIn}` : on ? 'On' : early ? 'From your second week' : ''}</span></span>
              <span className="copy mt-0.5 block text-[14px] text-fg-2">{BOOST_SAYS[b]}</span>
            </button>); })}
        </div>
      </section>

      <Market open={adding} onClose={() => setAdding(null)} pool={pool} players={players} squad={ps} bank={bank} moved={info.moved} onPick={add} />
      <div data-bar="" className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t-[1.5px] border-frame bg-night px-4 pt-3">
        <div className="mx-auto flex max-w-[1100px] items-center gap-3">
          <p role="status" className={cx('copy min-w-0 flex-1 text-[15px]', error ? 'text-[#ff9a8f]' : 'text-fg-2')}>{error || bad || (dirty ? 'Ready to save' : 'Saved')}</p>
          {team && dirty && <Button onClick={() => { setD({ p: team.p, b: team.b, c: team.c, v: team.v }); setBoost(team.boost); setError(''); }}>Undo</Button>}
          <Button variant="primary" className="min-h-12 flex-none px-6" disabled={busy || !!bad || !dirty} onClick={() => void save()}>{busy ? 'Saving…' : 'Save squad'}</Button>
        </div>
      </div>
    </section>
  );
}
const SmallKey = ({ on, onClick, label, children }: { on: boolean; onClick: () => void; label: string; children: string }) => <button type="button" aria-pressed={on} aria-label={label} onClick={onClick} className={cx('size-11 border-[1.5px] font-bold', on ? 'border-amber bg-amber text-black' : 'border-frame text-fg-2')}>{children}</button>;

function Market({ open, onClose, pool, players, squad, bank, moved, onPick }: { open: Group | null; onClose: () => void; pool: Map<string, Priced>; players: Map<string, FantasyPlayer>; squad: Priced[]; bank: number; moved: Record<string, number>; onPick: (id: string) => void }) {
  const [find, setFind] = useState('');
  useEffect(() => { if (!open) setFind(''); }, [open]);
  const rest = SEASON.squad - squad.length - 1, spare = round(bank - Math.max(0, rest) * SEASON.price.min);
  const q = find.trim().toLowerCase(), list = open ? [...pool.values()].filter(p => groupOf(p.role) === open && !squad.some(x => x.id === p.id) && (!q || players.get(p.id)!.name.toLowerCase().includes(q) || p.team.toLowerCase() === q)).sort((a, b) => Number(a.credits > spare) - Number(b.credits > spare) || b.credits - a.credits) : [];
  return (
    <Sheet open={!!open} onClose={onClose} title={open ? GROUP_NAME[open] : ''} sub={`${bank.toFixed(1)} credits for ${rest + 1}`}>
      <input value={find} onChange={e => setFind(e.target.value)} placeholder="Name or side" aria-label="Find a player" className="mb-3 min-h-12 w-full border-[1.5px] border-frame bg-slot px-4 text-lg font-bold placeholder:font-semibold" />
      <BTable cols="minmax(0,1fr) 3.5rem 2rem" head={['Player', 'Price', '']} label="Players">
        {list.map(p => { const x = players.get(p.id)!, why = p.credits > spare ? 'too dear' : squad.filter(y => y.team === p.team).length >= SEASON.side ? `${SEASON.side} from ${p.team}` : null, mv = moved[p.id]; return (
          <BRow key={p.id} className={cx('min-h-14', why && 'opacity-50')} onClick={() => { if (!why) onPick(p.id); }} label={`Add ${x.name}, ${p.credits} credits${why ? `, ${why}` : ''}`}>
            <span className="min-w-0"><span className="block truncate text-[17px] font-semibold leading-tight">{x.name}</span><span className="block text-[13px] font-semibold text-fg-2"><Side id={p.team} />{why && ` · ${why}`}{mv ? <span className={mv > 0 ? 'text-good' : 'text-[#ff9a8f]'}> · {plus(mv)}</span> : null}</span></span>
            <span className="tabular text-right text-lg font-bold">{p.credits.toFixed(1)}</span><span aria-hidden="true" className="text-right text-2xl font-bold text-cyan">+</span>
          </BRow>); })}
        {!list.length && <BRow className="min-h-12 !grid-cols-1"><span className="copy text-fg-2">Nobody by that name</span></BRow>}
      </BTable>
    </Sheet>
  );
}

// ---------- points ----------

type WeekData = { matches: Record<string, Record<string, number>>; left: string[] };
export function useWeek(n: number | null): WeekData | null {
  const { read, state } = useFantasy(), [w, setW] = useState<{ n: number; d: WeekData } | null>(null);
  // the matches bring their own news over the socket: read the sums again when one of them changes
  const key = Object.values(state?.matches ?? {}).map(m => m.fixed ?? (m.status === 'live' ? 0 : m.at)).join();
  useEffect(() => { if (n) void read<WeekData>(`k=week&m=${n}`).then(d => { if (d && !failed(d)) setW({ n, d }); }); }, [n, key, read]);
  return w && w.n === n ? w.d : null;
}

export function WeekPicker({ weeks, value, onChange }: { weeks: number[]; value: number; onChange: (n: number) => void }) {
  const i = weeks.indexOf(value);
  return <div className="flex items-center gap-2"><IconButton disabled={i <= 0} onClick={() => onChange(weeks[i - 1]!)} aria-label="Previous gameweek">‹</IconButton><p className="min-w-0 flex-1 text-center text-xl font-bold">Gameweek {value}</p><IconButton disabled={i >= weeks.length - 1} onClick={() => onChange(weeks[i + 1]!)} aria-label="Next gameweek">›</IconButton></div>;
}

function WeekPoints({ weeks, u }: { weeks: number[]; u: string | null }) {
  const [n, setN] = useState(weeks.at(-1)!);
  return <div className="grid gap-4"><WeekPicker weeks={weeks} value={n} onChange={setN} />{u ? <LockedTeam key={`${n}${u}`} n={n} u={u} mine /> : <Note>Save a squad to see its points here.</Note>}</div>;
}

/** Someone's team in a gameweek that has locked. */
function LockedTeam({ n, u, mine }: { n: number; u: string; mine?: boolean }) {
  const { read } = useFantasy(), [team, setTeam] = useState<LockedSide | null | undefined>();
  useEffect(() => { void read<{ team: LockedSide | null }>(`k=side&m=${n}&u=${encodeURIComponent(u)}`).then(r => { if (!failed(r)) setTeam(r.team); }); }, [read, n, u]);
  if (team === undefined) return <Note>Loading the team…</Note>;
  if (!team) return <Note>{mine ? 'You had no squad in this gameweek.' : 'No squad in this gameweek.'}</Note>;
  return <><SideView team={team} n={n} />{team.t && <p className="font-bold text-amber">Triple Captain was on</p>}</>;
}

/** A gameweek's eleven with its points, and each player's matches behind a tap. */
export function SideView({ team, n, have }: { team: Eleven & { t?: true }; n: number; have?: Parameters<typeof scoreSide>[3] }) {
  const { players, state, cards, needCard } = useFantasy(), w = useWeek(n), [open, setOpen] = useState<string | null>(null);
  const scores = useMemo(() => {
    const by = new Map<string, number>(), played = new Set<string>();
    for (const m of Object.values(w?.matches ?? {})) for (const [id, x] of Object.entries(m)) { played.add(id); by.set(id, (by.get(id) ?? 0) + x); }
    return { by, played, left: new Set(w?.left ?? []) };
  }, [w]);
  const s = useMemo(() => scoreSide(team, scores, players, have), [team, scores, players, have]);
  if (!w) return <Note>Adding up the points…</Note>;
  const top = team.t ? SEASON.triple : 2, times = (id: string) => (id === s.double ? top : id === s.half ? 1.5 : 1), his = open ? Object.entries(w.matches).filter(([, m]) => m[open] !== undefined) : [], p = open ? players.get(open) : null;
  const row = (id: string, bench: boolean) => { const x = players.get(id), sw = s.swaps.find(k => k.in === id); if (!x) return null; const raw = scores.by.get(id) ?? 0; return (
    <BRow key={id} className="min-h-12" onClick={() => { setOpen(id); for (const [m, r] of Object.entries(w.matches)) if (r[id] !== undefined) needCard(m); }} label={`${x.name}: how the points were earned`}>
      <span className="text-sm font-bold text-fg-2">{roleOf(x)}</span>
      <span className="min-w-0"><span className="block truncate text-[17px] font-semibold leading-tight">{x.name}{!bench && times(id) !== 1 && <b className="ml-1.5 bg-amber px-1.5 text-[13px] text-black">{id === s.double ? 'C' : 'VC'}</b>}</span><span className="block truncate text-[13px] font-semibold text-fg-2"><Side id={x.team} />{sw ? ` · in for ${players.get(sw.out)?.name}` : scores.played.has(id) ? '' : scores.left.has(id) ? ' · still to play' : ' · didn’t play'}</span></span>
      <span className="tabular text-right text-xl font-bold">{pts(bench ? raw : raw * times(id))}</span>
    </BRow>); };
  const spare = squadOf(team).filter(id => !s.xi.includes(id));
  return (
    <div className="grid gap-4">
      <BTable cols="2.75rem minmax(0,1fr) 4.5rem" head={['', 'Eleven', 'Points']} label="The eleven">
        {GROUPS.flatMap(g => s.xi.filter(id => players.has(id) && groupOf(players.get(id)!.role) === g)).map(id => row(id, false))}
        <BRow className="min-h-12 !grid-cols-[minmax(0,1fr)_6rem]"><span className="text-lg font-bold">Total</span><span className="tabular text-right text-2xl font-bold text-amber">{pts(s.p)}</span></BRow>
      </BTable>
      {spare.length > 0 && <BTable cols="2.75rem minmax(0,1fr) 4.5rem" head={['', 'Not counted', '']} label="Not counted">{spare.map(id => row(id, true))}</BTable>}
      <Sheet open={!!p} onClose={() => setOpen(null)} title={p?.name ?? ''} sub={p && `${p.team} · Gameweek ${n}`}>
        {p && (his.length ? <div className="grid gap-5">{his.map(([m, r]) => { const f = state?.fixtures.find(x => x.id === m), card = cards[m]?.card; return <section key={m} className="grid gap-2"><h3 className="text-lg font-bold">{f ? `${vs(f)} · ${f.label}` : m}</h3>{card ? <Breakdown p={card.players.find(x => x.id === p.id)} player={p} /> : <p className="font-semibold">{pts(r[p.id]!)} points</p>}</section>; })}{times(p.id) !== 1 && s.xi.includes(p.id) && <p className="font-bold text-amber">All of it counts ×{times(p.id)}: {pts((scores.by.get(p.id) ?? 0) * times(p.id))}</p>}</div>
          : <p className="copy text-fg-2">He hasn’t played in this gameweek{scores.left.has(p.id) ? ' yet' : ''}.</p>)}
      </Sheet>
    </div>
  );
}

function Tables({ weeks, mine }: { weeks: number[]; mine: Mine | null }) {
  const [which, setWhich] = useState<'season' | 'week'>('season'), [n, setN] = useState(weeks.at(-1) ?? 1), [rival, setRival] = useState<Row | null>(null);
  const { table, reload } = useTable(which === 'season' ? 'season' : `w:${n}`), last = weeks.at(-1);
  return (
    <div className="grid gap-3">
      <div className="grid grid-cols-2 gap-2">{([['season', 'Season'], ['week', 'By gameweek']] as const).map(([k, l]) => <Button key={k} aria-pressed={which === k} onClick={() => setWhich(k)} className={cx(which === k && '!border-amber')}>{l}</Button>)}</div>
      {which === 'week' && weeks.length > 0 && <WeekPicker weeks={weeks} value={n} onChange={setN} />}
      <TableView table={table} mine={which === 'season' ? mine?.rank : n === last ? mine?.week : null} label="Season-long table" empty="The table starts when the first gameweek locks." onOpen={weeks.length ? setRival : undefined} />
      <button type="button" onClick={reload} className="min-h-11 justify-self-start text-sm font-semibold text-cyan">Refresh</button>
      <Sheet open={!!rival} onClose={() => setRival(null)} title={rival?.name ?? ''} sub={rival && `Gameweek ${which === 'week' ? n : last}`}>{rival && last && <LockedTeam n={which === 'week' ? n : last} u={rival.u} />}{rival && <ReportName u={rival.u} name={rival.name} />}</Sheet>
    </div>
  );
}
