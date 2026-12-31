'use client';
// /fantasy/league?code=…: one private league. A match or season league is a table of its members; an auction
// league goes from its lobby to the auction room to a season of line-ups, trades and pickups.

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MIN_OWNERS } from '../../data/league';
import { failed } from '../../client/fantasyApi';
import { useFantasy, useNow } from '../../client/useFantasy';
import type { AuctionView, Trade } from '../../fantasy/auction';
import type { Ranked } from '../../fantasy/board';
import { KIND_NAME, readLeagueCode, type LeagueKind } from '../../fantasy/leagues';
import { elevenError, squadOf, type Eleven, type LockedSide } from '../../fantasy/season';
import { GROUPS, GROUP_NAME, countRoles, groupOf, type Group } from '../../fantasy/squad';
import { money } from '../../lib/format';
import { saveSeat } from '../../lib/identity';
import { BRow, BTable, Button, FramePanel, SectionTitle, cx } from '../ui';
import { Note, Sheet, Side, clockOf, dayOf, pts, roleOf, until } from './bits';
import { FIELD, Rules } from './Leagues';
import { PersonSheet, ReportName } from './Report';
import { SideView, WeekPicker } from './Season';

type Named = Ranked & { name: string };
interface View { me: { id: string }; league: { code: string; name: string; kind: LeagueKind; host: string; members: { u: string; name: string }[] }; auction?: AuctionView; table?: Named[] }
type Do = (body: Record<string, unknown>) => Promise<string | null>;

export function League() {
  const { me, api, ask, href, state } = useFantasy(), router = useRouter(), code = readLeagueCode(useSearchParams().get('code'));
  const [v, setV] = useState<View | null>(null), [error, setError] = useState(''), [t, setT] = useState(''), read = useRef(0);
  const load = useCallback(() => { if (!me || !code) return; read.current = Date.now(); void api<View>({ op: 'league', code, ...(t ? { t } : {}) }).then(r => { if (failed(r)) setError(r.error); else { setV(r); setError(''); } }); }, [me?.id, api, code, t]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  // look again when a score has changed, or on coming back to the page, but not more than the numbers need
  const fresh = Object.values(state?.matches ?? {}).map(m => `${m.status}${m.fixed ?? ''}`).join(), waiting = v?.auction && v.auction.stage !== 'season';
  useEffect(() => { if (Date.now() - read.current > 60_000) load(); }, [fresh, load]);
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible' && Date.now() - read.current > 10_000) load(); };
    document.addEventListener('visibilitychange', again);
    const id = setInterval(() => { if (Date.now() - read.current > (waiting ? 15_000 : 300_000)) again(); }, 5000);
    return () => { document.removeEventListener('visibilitychange', again); clearInterval(id); };
  }, [load, waiting]);
  const act: Do = async body => { const r = await api<View>({ code, ...(t ? { t } : {}), ...body }); if (failed(r)) return r.error; if (r.league) setV(r); return null; };

  if (!code) return <Note tone="bad">That link has no league in it. <a className="font-bold text-cyan" href={href('leagues')}>Your leagues</a></Note>;
  if (!me) return <div className="grid justify-items-start gap-4"><Note>Pick a name to see this league.</Note><Button variant="primary" className="min-h-12" onClick={() => ask({ why: 'Pick a name first. No email, no password.' })}>Play</Button></div>;
  if (error && !v) return <div className="grid justify-items-start gap-4"><Note tone="bad">{error}</Note><Button className="min-h-12" onClick={() => router.push(href('leagues', { join: code }))}>Join with this code</Button></div>;
  if (!v) return <Note>Loading the league…</Note>;
  const l = v.league, isHost = l.host === me.id, a = v.auction;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <section>
        <p className="text-sm font-semibold text-cyan">{KIND_NAME[l.kind]} league</p>
        <h1 className="mt-1 text-[36px] font-bold leading-[0.98] [overflow-wrap:anywhere] lg:text-[52px]">{l.name}</h1>
      </section>
      {a?.stage === 'season' ? <InSeason v={v} a={a} me={me.id} isHost={isHost} act={act} t={t} setT={setT} /> : <>
        {a && <BeforeAuction v={v} a={a} isHost={isHost} act={act} />}
        <Members v={v} isHost={isHost} act={act} fixed={!!a && a.stage !== 'lobby'} />
      </>}
      {!a && <PublicLeague v={v} t={t} setT={setT} />}
      {a?.stage === 'season' ? null : <Leave act={act} code={code} onLeft={() => router.push(href('leagues'))} shut={!!a && a.stage !== 'lobby'} />}
    </div>
  );
}

function Share({ code, name }: { code: string; name: string }) {
  const { href } = useFantasy(), [msg, setMsg] = useState('');
  const share = async () => {
    const url = `${window.location.origin}${href('leagues', { join: code })}`;
    try { if (navigator.share) { await navigator.share({ title: name, text: `Join my Dugout league “${name}” with the code ${code}`, url }); return; } await navigator.clipboard.writeText(url); setMsg('Link copied'); } catch { setMsg(''); }
    setTimeout(() => setMsg(''), 2500);
  };
  return <div className="flex flex-wrap items-end gap-x-5 gap-y-3"><div><p className="text-sm font-semibold text-fg-2">Code to join</p><p className="text-[52px] font-bold leading-[0.95] tracking-[0.12em]">{code}</p></div><Button className="min-h-12" onClick={() => void share()}>{msg || 'Invite friends'}</Button></div>;
}

function Members({ v, isHost, act, fixed }: { v: View; isHost: boolean; act: Do; fixed: boolean }) {
  const l = v.league, [sure, setSure] = useState(''), [error, setError] = useState('');
  return (
    <section className="grid gap-3">
      {!fixed && <Share code={l.code} name={l.name} />}
      {v.auction && <BTable cols="minmax(0,1fr) auto" head={[`${l.members.length} ${l.members.length === 1 ? 'owner' : 'owners'}`, '']} label="Owners">
        {l.members.map(m => <BRow key={m.u} className="min-h-12"><span className="truncate text-[17px] font-semibold">{m.name}{m.u === v.me.id && ' (you)'}{m.u === l.host && <span className="text-fg-2"> · host</span>}</span>
          {isHost && !fixed && m.u !== l.host ? <button type="button" className={cx('min-h-11 px-2 text-sm font-bold', sure === m.u ? 'text-amber' : 'text-fg-2')} onClick={() => { if (sure !== m.u) return setSure(m.u); setSure(''); void act({ op: 'leagueRemove', u: m.u }).then(e => setError(e ?? '')); }}>{sure === m.u ? 'Tap again' : 'Take out'}</button> : <span />}</BRow>)}
      </BTable>}
      {error && <Note tone="bad">{error}</Note>}
    </section>
  );
}

function Leave({ act, code, onLeft, shut }: { act: Do; code: string; onLeft: () => void; shut: boolean }) {
  const [sure, setSure] = useState(false), [error, setError] = useState('');
  if (shut) return null;
  return <div className="grid justify-items-start gap-2">{error && <Note tone="bad">{error}</Note>}<button type="button" className={cx('min-h-11 text-[15px] font-semibold', sure ? 'text-amber' : 'text-fg-2')} onClick={() => { if (!sure) return setSure(true); void act({ op: 'leagueLeave', code }).then(e => (e ? setError(e) : onLeft())); }}>{sure ? 'Tap again to leave the league' : 'Leave the league'}</button></div>;
}

function PublicLeague({ v, t, setT }: { v: View; t: string; setT: (t: string) => void }) {
  const { state } = useFantasy(), l = v.league, now = useNow(30_000), [who, setWho] = useState<Named | null>(null);
  const parts = l.kind === 'match' ? (state?.fixtures ?? []).filter(f => now >= f.start).map(f => ({ t: `m:${f.id}`, label: `${f.home ?? 'TBC'} v ${f.away ?? 'TBC'} · ${f.label}` })).reverse() : [];
  return (
    <section className="grid gap-3">
      <SectionTitle title="Table" sub={l.kind === 'match' ? 'Match contests, added up over the season' : 'Season-long squads'} />
      {parts.length > 0 && <select aria-label="Which table" value={t} onChange={e => setT(e.target.value)} className={FIELD}><option value="">The whole season</option>{parts.map(p => <option key={p.t} value={p.t}>{p.label}</option>)}</select>}
      <Standings rows={v.table ?? []} me={v.me.id} label="League table" onOpen={setWho} />
      <PersonSheet who={who} onClose={() => setWho(null)} />
    </section>
  );
}

function Standings({ rows, me, label, onOpen, won }: { rows: Named[]; me: string; label: string; onOpen?: (r: Named) => void; won?: Map<string, number> }) {
  return (
    <BTable cols="2.5rem minmax(0,1fr) 5.5rem" head={['#', 'Player', 'Points']} label={label}>
      {rows.map(r => <BRow key={r.u} className="min-h-12" mine={r.u === me ? '#e8b53a' : null} onClick={onOpen && (() => onOpen(r))} label={onOpen && `${r.name}: see the squad`}>
        <span className="tabular text-lg font-bold">{r.rank}</span><span className={cx('truncate text-[17px] font-semibold', r.u === me && 'text-amber')}>{r.name}{r.u === me && ' (you)'}{won?.get(r.u) ? <span className="text-sm text-fg-2"> · {won.get(r.u)} won</span> : null}</span><span className="tabular text-right text-xl font-bold">{pts(r.p)}</span></BRow>)}
    </BTable>
  );
}

// ---------- before the auction ----------

function BeforeAuction({ v, a, isHost, act }: { v: View; a: AuctionView; isHost: boolean; act: Do }) {
  const { api, me, mode } = useFantasy(), router = useRouter(), [error, setError] = useState(''), [busy, setBusy] = useState(false), [again, setAgain] = useState(false);
  const n = v.league.members.length, enough = n >= MIN_OWNERS || mode === 'practice';
  const enter = async () => {
    setBusy(true);
    const r = await api<{ room: string; ticket: string }>({ op: 'auctionSeat', code: v.league.code });
    setBusy(false);
    if (failed(r)) return setError(r.error);
    try { saveSeat(r.room, { ticket: r.ticket, name: me!.name }); } catch { return setError('This browser won’t keep your seat. Allow site storage and try again'); }
    router.push(`/room/${r.room}`);
  };
  const open = async () => { setBusy(true); const e = await act({ op: 'auctionOpen' }); setBusy(false); setAgain(false); setError(e ?? ''); };
  if (a.stage === 'auction') return (
    <FramePanel className="grid justify-items-start gap-4 p-5">
      <SectionTitle title="The auction room is open" sub={`${Object.keys(a.clubs).length} clubs · ${money(a.rules.purseLakh)} each · up to ${a.rules.squad} players`} />
      <p className="copy max-w-[56ch] text-fg-2">Your seat is waiting. If you can’t make it, the computer bids for your club.</p>
      {error && <Note tone="bad">{error}</Note>}
      <Button variant="primary" className="min-h-14 !px-8 text-xl" disabled={busy} onClick={() => void enter()}>Go to the auction</Button>
      {isHost && <button type="button" className={cx('min-h-11 text-left text-[15px] font-semibold', again ? 'text-amber' : 'text-fg-2')} onClick={() => (again ? void open() : setAgain(true))}>{again ? 'Tap again: the bids so far are thrown away' : 'Something went wrong? Open a new room'}</button>}
    </FramePanel>);
  return (
    <FramePanel className="grid gap-5 p-5">
      <SectionTitle title="Before the auction" sub="IPL squads only · at most 8 from overseas" />
      <Rules squad={a.rules.squad} purseLakh={a.rules.purseLakh} disabled={!isHost} onChange={x => void act({ op: 'auctionRules', ...x }).then(e => setError(e ?? ''))} />
      {error && <Note tone="bad">{error}</Note>}
      {isHost ? <div className="grid justify-items-start gap-2"><Button variant="primary" className="min-h-14 !px-8 text-xl" disabled={busy || !enough} onClick={() => void open()}>{busy ? 'Opening…' : 'Open the auction room'}</Button>
        <p className="copy text-[15px] text-fg-2">{!enough ? `You need ${MIN_OWNERS - n} more ${MIN_OWNERS - n === 1 ? 'owner' : 'owners'}.` : 'Nobody can join after this. Gather everyone first: a full auction takes about half an hour.'}</p></div>
        : <p className="copy text-fg-2">The host opens the auction room when everyone has joined.</p>}
    </FramePanel>
  );
}

// ---------- the season ----------

type Tab = 'team' | 'table' | 'trades' | 'players';
function InSeason({ v, a, me, isHost, act, t, setT }: { v: View; a: AuctionView; me: string; isHost: boolean; act: Do; t: string; setT: (t: string) => void }) {
  const [tab, setTab] = useState<Tab>('team'), asks = a.trades.filter(x => (x.state === 'offered' && x.to === me) || (isHost && x.state === 'agreed')).length;
  return (<>
    {a.awards.length > 0 && <FramePanel className="p-4"><SectionTitle title="Season awards" className="mb-3" /><ul className="grid gap-2.5 sm:grid-cols-2">{a.awards.map(w => <li key={w.what}><span className="block text-sm font-semibold text-cyan">{w.what}</span><span className="block truncate text-xl font-bold leading-tight">{w.name}</span><span className="copy text-[15px] text-fg-2">{w.note}</span></li>)}</ul></FramePanel>}
    <div role="tablist" aria-label="League" className="grid grid-cols-4 border-[1.5px] border-frame">
      {([['team', 'My team'], ['table', 'Table'], ['trades', 'Trades'], ['players', 'Players']] as const).map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cx('min-h-12 text-[16px] font-bold', tab === k ? 'bg-blue' : 'text-fg-2 hover:text-white')}>{label}{k === 'trades' && asks > 0 && <span className="ml-1 text-amber">{asks}</span>}</button>)}
    </div>
    {tab === 'team' && <MyTeam a={a} me={me} act={act} code={v.league.code} />}
    {tab === 'table' && <Tables v={v} a={a} me={me} t={t} setT={setT} />}
    {tab === 'trades' && <Trades a={a} me={me} isHost={isHost} act={act} />}
    {tab === 'players' && <Players a={a} me={me} act={act} />}
  </>);
}

/** A player's name with his side, role and what he cost. */
function Who({ id, extra }: { id: string; extra?: string }) {
  const { players } = useFantasy(), p = players.get(id);
  return <span className="min-w-0"><span className="block truncate text-[17px] font-semibold leading-tight">{p?.name ?? id}</span><span className="block truncate text-[13px] font-semibold text-fg-2">{p && <><Side id={p.team} /> · {roleOf(p)}{p.os ? ' · overseas' : ''}</>}{extra && ` · ${extra}`}</span></span>;
}

function MyTeam({ a, me, act, code }: { a: AuctionView; me: string; act: Do; code: string }) {
  const { players } = useFantasy(), now = useNow(), open = a.weeks.find(w => w.n === a.open), locked = a.weeks.filter(w => w.locked).map(w => w.n);
  const [view, setView] = useState<'next' | 'points'>('next');
  if (!a.mine) return <Note>You have no club in this league.</Note>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {locked.length > 0 && <div className="grid grid-cols-2 gap-2">{([['next', 'Next eleven'], ['points', 'Points']] as const).map(([k, l]) => <Button key={k} aria-pressed={view === k} className={cx('min-h-12', view === k && '!border-amber')} onClick={() => setView(k)}>{l}</Button>)}</div>}
      {view === 'points' && locked.length ? <Weeks weeks={locked} u={me} code={code} /> : open && now < open.lock
        ? <><p className="font-semibold text-fg-2">Gameweek {open.n} locks in <b className="tabular text-xl text-white">{until(open.lock - now)}</b> <span className="whitespace-nowrap">({dayOf(open.lock)}, {clockOf(open.lock)})</span></p><ElevenEditor key={JSON.stringify(a.mine)} team={a.mine} act={act} players={players} /></>
        : <Note>{a.weeks.length ? 'Every gameweek has locked.' : 'The gameweeks appear here once the fixtures are out. Your squad is safe.'}</Note>}
      {!a.weeks.length && <BTable cols="minmax(0,1fr)" head={['Your squad']} label="Your squad">{squadOf(a.mine).map(id => <BRow key={id} className="min-h-12"><Who id={id} /></BRow>)}</BTable>}
    </div>
  );
}

function ElevenEditor({ team, act, players }: { team: Eleven; act: Do; players: ReturnType<typeof useFantasy>['players'] }) {
  const [d, setD] = useState(team), [sel, setSel] = useState<string | null>(null), [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const have = useMemo(() => countRoles(squadOf(team).flatMap(id => players.get(id) ?? [])), [team, players]), dirty = JSON.stringify(d) !== JSON.stringify(team);
  if (squadOf(team).some(id => !players.has(id))) return <Note>Loading your squad…</Note>;
  const tap = (id: string) => {
    setNote('');
    if (!sel || sel === id) return setSel(sel === id ? null : id);
    const inXi = d.p.includes(sel) ? sel : d.p.includes(id) ? id : null, onBench = inXi === sel ? id : sel;
    if (inXi && d.b.includes(onBench)) {
      const next = { p: d.p.map(x => (x === inXi ? onBench : x)), b: d.b.map(x => (x === onBench ? inXi : x)), c: d.c === inXi ? onBench : d.c, v: d.v === inXi ? onBench : d.v }, bad = elevenError(next, players, have);
      if (bad) setNote(bad); else setD(next);
    } else if (!inXi) setD({ ...d, b: d.b.map(x => (x === sel ? id : x === id ? sel : x)) });
    else return setSel(id);
    setSel(null);
  };
  const arm = (id: string, as: 'c' | 'v') => { setD(as === 'c' ? { ...d, c: id, v: d.v === id ? d.c : d.v } : { ...d, v: id, c: d.c === id ? d.v : d.c }); setSel(null); };
  const save = async () => { setBusy(true); const e = await act({ op: 'auctionTeam', p: d.p, b: d.b, c: d.c, v: d.v }); setBusy(false); setNote(e ?? ''); };
  const row = (id: string, i: number, bench: boolean) => { const p = players.get(id)!, on = sel === id; return (
    <BRow key={id} className="min-h-14" mine={on ? '#e8b53a' : null}>
      <span className="text-sm font-bold text-fg-2">{bench ? i + 1 : roleOf(p)}</span>
      <button type="button" aria-pressed={on} onClick={() => tap(id)} aria-label={`${p.name}: swap`} className="min-h-12 min-w-0 text-left"><Who id={id} /></button>
      <span className="flex justify-end gap-1.5">{!bench && (on ? (['c', 'v'] as const).map(k => <button key={k} type="button" aria-pressed={d[k] === id} aria-label={`${p.name} as ${k === 'c' ? 'captain' : 'vice-captain'}`} onClick={() => arm(id, k)} className={cx('size-11 border-[1.5px] font-bold', d[k] === id ? 'border-amber bg-amber text-black' : 'border-frame text-fg-2')}>{k === 'c' ? 'C' : 'VC'}</button>) : d.c === id || d.v === id ? <b className="grid size-11 place-items-center bg-amber text-black">{d.c === id ? 'C' : 'VC'}</b> : null)}</span>
    </BRow>); };
  return (
    <section aria-label="Your eleven" className="grid gap-3 pb-24">
      <p className="copy text-fg-2">{sel ? 'Now tap who to swap with, or give him an armband.' : 'Tap a player to swap him or to make him captain. The eleven play every match of the gameweek.'}</p>
      <BTable cols="2.75rem minmax(0,1fr) auto" head={['', 'Eleven', '']} label="The eleven">{GROUPS.flatMap(g => d.p.filter(id => groupOf(players.get(id)!.role) === g)).map((id, i) => row(id, i, false))}</BTable>
      <BTable cols="2.75rem minmax(0,1fr) auto" head={['', 'Bench, in order', '']} label="The bench">{d.b.map((id, i) => row(id, i, true))}</BTable>
      <div data-bar="" className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t-[1.5px] border-frame bg-night px-4 pt-3"><div className="mx-auto flex max-w-[1100px] items-center gap-3">
        <p role="status" className={cx('copy min-w-0 flex-1 text-[15px]', note ? 'text-[#ff9a8f]' : 'text-fg-2')}>{note || (dirty ? 'Ready to save' : 'This is your eleven')}</p>
        {dirty && <Button className="min-h-12" onClick={() => { setD(team); setNote(''); setSel(null); }}>Undo</Button>}
        <Button variant="primary" className="min-h-12 flex-none !px-6" disabled={!dirty || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save eleven'}</Button>
      </div></div>
    </section>
  );
}

function Weeks({ weeks, u, code, start }: { weeks: number[]; u: string; code: string; start?: number }) {
  const { api } = useFantasy(), [n, setN] = useState(start ?? weeks.at(-1)!), [team, setTeam] = useState<{ k: string; t: LockedSide | null } | null>(null), { players } = useFantasy(), k = `${n}${u}`;
  useEffect(() => { void api<{ team: LockedSide | null }>({ op: 'auctionSide', code, n, u }).then(r => { if (!failed(r)) setTeam({ k: `${n}${u}`, t: r.team }); }); }, [api, code, n, u]);
  const have = useMemo(() => (team?.t ? countRoles(squadOf(team.t).flatMap(id => players.get(id) ?? [])) : undefined), [team, players]);
  return <div className="grid gap-4"><WeekPicker weeks={weeks} value={n} onChange={setN} />{team?.k !== k ? <Note>Loading the team…</Note> : team.t ? <SideView team={team.t} n={n} have={have} /> : <Note>No team in this gameweek.</Note>}</div>;
}

function Tables({ v, a, me, t, setT }: { v: View; a: AuctionView; me: string; t: string; setT: (t: string) => void }) {
  const locked = a.weeks.filter(w => w.locked).map(w => w.n), [rival, setRival] = useState<Named | null>(null), week = t.startsWith('w:') ? Number(t.slice(2)) : null;
  const wins = useMemo(() => { const m = new Map<string, number>(); for (const us of Object.values(a.won)) for (const u of us) m.set(u, (m.get(u) ?? 0) + 1); return m; }, [a.won]);
  const best = week && a.won[week]?.map(u => a.names[u]).join(', ');
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {locked.length > 0 && <div className="grid grid-cols-2 gap-2"><Button aria-pressed={!week} className={cx('min-h-12', !week && '!border-amber')} onClick={() => setT('')}>Season</Button><Button aria-pressed={!!week} className={cx('min-h-12', !!week && '!border-amber')} onClick={() => setT(`w:${locked.at(-1)}`)}>By gameweek</Button></div>}
      {week && <WeekPicker weeks={locked} value={week} onChange={n => setT(`w:${n}`)} />}
      <Standings rows={week ? v.table ?? [] : a.table} me={me} label={week ? `Gameweek ${week}` : 'Season table'} onOpen={setRival} won={week ? undefined : wins} />
      {best && <p className="font-semibold"><span className="text-amber">Gameweek award:</span> {best}</p>}
      <p className="copy text-[14px] text-muted">Level on points: most captain points wins the award, then the earliest team saved.</p>
      {a.log.length > 0 && <section className="mt-3"><SectionTitle size="md" title="What’s happened" className="mb-2" /><ul className="grid gap-1.5">{a.log.slice().reverse().map((x, i) => <li key={i} className="copy text-[15px] text-fg-2"><span className="text-muted">{dayOf(x.at)}</span> · {x.what}</li>)}</ul></section>}
      <Sheet open={!!rival} onClose={() => setRival(null)} title={rival?.name ?? ''} sub={rival && `${a.squads[rival.u]?.length ?? 0} players`}>
        {rival && <div className="grid gap-6">{locked.length > 0 && <Weeks weeks={locked} u={rival.u} code={v.league.code} start={week ?? undefined} />}
          <BTable cols="minmax(0,1fr) 5.5rem" head={['Squad now', 'Cost']} label="Squad">{(a.squads[rival.u] ?? []).map(p => <BRow key={p.id} className="min-h-12"><Who id={p.id} /><span className="text-right text-sm font-bold">{p.lakh ? money(p.lakh) : p.via === 'claim' ? 'Pickup' : 'Trade'}</span></BRow>)}</BTable><ReportName u={rival.u} name={rival.name} /></div>}
      </Sheet>
    </div>
  );
}

// ---------- trades ----------

const TRADE_SAYS: Record<Trade['state'], string> = { offered: 'Offered', agreed: 'Agreed', done: 'Done', declined: 'Declined', withdrawn: 'Withdrawn', vetoed: 'Stopped by the host', off: 'Fell through' };

function Trades({ a, me, isHost, act }: { a: AuctionView; me: string; isHost: boolean; act: Do }) {
  const { players } = useFantasy(), now = useNow(30_000), [making, setMaking] = useState(false), [error, setError] = useState('');
  const go = (id: number, answer: string) => void act({ op: 'auctionTrade', id, answer }).then(e => setError(e ?? ''));
  const names = (ids: string[]) => ids.map(id => players.get(id)?.name ?? id).join(', ');
  const live = (t: Trade) => t.state === 'offered' || t.state === 'agreed', list = a.trades.slice().sort((x, y) => Number(live(y)) - Number(live(x)) || y.id - x.id);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="copy max-w-[52ch] text-fg-2">Both owners agree, then the host has 24 hours to stop it. It counts from the next gameweek to lock.</p><Button variant="primary" className="min-h-12 !px-5" onClick={() => setMaking(true)}>Offer a trade</Button></div>
      {error && <Note tone="bad">{error}</Note>}
      {!list.length && <Note>No trades yet.</Note>}
      {list.map(t => { const mine = t.from === me || t.to === me; return (
        <FramePanel key={t.id} className={cx('grid gap-3 p-4', !live(t) && 'opacity-70')}>
          <div className="flex items-baseline justify-between gap-3"><h3 className="min-w-0 truncate text-lg font-bold">{a.names[t.from]} and {a.names[t.to]}</h3><span className={cx('flex-none text-sm font-bold', live(t) ? 'text-amber' : 'text-fg-2')}>{TRADE_SAYS[t.state]}</span></div>
          <div className="grid gap-1 text-[16px]"><p><span className="font-semibold text-fg-2">{t.to === me ? 'You get' : `${a.names[t.to]} gets`}:</span> <b>{names(t.give)}</b></p><p><span className="font-semibold text-fg-2">{t.from === me ? 'You get' : `${a.names[t.from]} gets`}:</span> <b>{names(t.get)}</b></p></div>
          {t.why && <p className="copy text-[15px] text-fg-2">{t.why}</p>}
          {t.state === 'agreed' && <p className="copy text-[15px] text-fg-2">Goes through in {until((t.due ?? 0) - now)} unless the host stops it.</p>}
          <div className="flex flex-wrap gap-2 empty:hidden">
            {t.state === 'offered' && t.to === me && <><Button variant="primary" className="min-h-12" onClick={() => go(t.id, 'accept')}>Accept</Button><Button className="min-h-12" onClick={() => go(t.id, 'decline')}>Decline</Button></>}
            {t.state === 'offered' && t.from === me && <Button className="min-h-12" onClick={() => go(t.id, 'withdraw')}>Withdraw</Button>}
            {t.state === 'agreed' && isHost && <><Button className="min-h-12" onClick={() => go(t.id, 'veto')}>Stop it</Button>{!mine && <Button className="min-h-12" onClick={() => go(t.id, 'approve')}>Let it through now</Button>}</>}
          </div>
        </FramePanel>); })}
      <Sheet open={making} onClose={() => setMaking(false)} title="Offer a trade" sub="One to three players each way">{making && <Offer a={a} me={me} act={act} done={() => setMaking(false)} />}</Sheet>
    </div>
  );
}

function Offer({ a, me, act, done }: { a: AuctionView; me: string; act: Do; done: () => void }) {
  const others = Object.keys(a.squads).filter(u => u !== me && !u.startsWith('bot:'));
  const [to, setTo] = useState(others[0] ?? ''), [give, setGive] = useState<string[]>([]), [get, setGet] = useState<string[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  if (!others.length) return <p className="copy text-fg-2">Computer clubs don’t trade. In a league with friends you could swap players here.</p>;
  const pick = (ids: string[], set: (x: string[]) => void, own: string[], label: string) => (
    <BTable cols="minmax(0,1fr) 2rem" head={[`${label} · ${ids.length}`, '']} label={label}>{own.map(id => { const on = ids.includes(id); return <BRow key={id} className="min-h-12" pressed={on} mine={on ? '#e8b53a' : null} onClick={() => set(on ? ids.filter(x => x !== id) : ids.length < 3 ? [...ids, id] : ids)}><Who id={id} /><span aria-hidden="true" className="text-right text-xl font-bold text-amber">{on ? '✓' : ''}</span></BRow>; })}</BTable>);
  const send = async () => { setBusy(true); const e = await act({ op: 'auctionOffer', to, give, get }); setBusy(false); if (e) setError(e); else done(); };
  return (
    <div className="grid gap-4">
      <label className="grid gap-1.5 text-sm font-semibold text-fg-2">Trade with<select value={to} onChange={e => { setTo(e.target.value); setGet([]); }} className={FIELD}>{others.map(u => <option key={u} value={u}>{a.names[u]}</option>)}</select></label>
      {pick(give, setGive, (a.squads[me] ?? []).map(p => p.id), 'You give')}
      {pick(get, setGet, (a.squads[to] ?? []).map(p => p.id), 'You get')}
      <div className="sticky -bottom-4 -mx-4 -mb-4 grid gap-2 border-t border-frame bg-[#0a123a] p-4">{error && <Note tone="bad">{error}</Note>}<Button variant="primary" className="min-h-12" disabled={busy || !give.length || give.length !== get.length} onClick={() => void send()}>{give.length && give.length !== get.length ? 'Pick the same number each way' : 'Send the offer'}</Button></div>
    </div>
  );
}

// ---------- unowned players ----------

function Players({ a, me, act }: { a: AuctionView; me: string; act: Do }) {
  const { players, now } = useFantasy(), t = useNow(30_000), [g, setG] = useState<Group>('BAT'), [find, setFind] = useState(''), [add, setAdd] = useState<string | null>(null), [error, setError] = useState('');
  const owned = useMemo(() => new Set(Object.values(a.squads).flatMap(s => s.map(p => p.id))), [a.squads]), own = a.squads[me] ?? [], place = a.order.indexOf(me) + 1;
  const q = find.trim().toLowerCase(), free = [...players.values()].filter(p => !owned.has(p.id) && (!p.joined || Date.parse(p.joined) <= now()) && (q ? p.name.toLowerCase().includes(q) || p.team.toLowerCase() === q : groupOf(p.role) === g)).sort((x, y) => y.rating - x.rating).slice(0, 60);
  const claim = async (drop: string | null) => { const e = await act({ op: 'auctionClaim', add, ...(drop ? { drop } : {}) }); if (e) setError(e); else { setAdd(null); setError(''); } };
  const p = add ? players.get(add) : null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <p className="copy max-w-[60ch] text-fg-2">Claim players nobody owns. Claims are settled every day at 11 am: whoever is first in the order gets his man and goes to the back. You are <b className="text-white">{place ? `number ${place} of ${a.order.length}` : 'not in the order'}</b>. Next in {until(a.waiver - t)}.</p>
      {a.claims.length > 0 && <BTable cols="minmax(0,1fr) auto" head={['Your claims, in order', '']} label="Your claims">{a.claims.map(c => <BRow key={c.id} className="min-h-14"><Who id={c.add} extra={c.drop ? `for ${players.get(c.drop)?.name}` : undefined} /><button type="button" className="min-h-11 px-2 text-sm font-bold text-fg-2" onClick={() => void act({ op: 'auctionUnclaim', id: c.id }).then(e => setError(e ?? ''))}>Cancel</button></BRow>)}</BTable>}
      {error && !add && <Note tone="bad">{error}</Note>}
      <input value={find} onChange={e => setFind(e.target.value)} placeholder="Name or side" aria-label="Find a player" className={FIELD} />
      {!q && <div role="tablist" aria-label="Role" className="grid grid-cols-4 gap-1.5">{GROUPS.map(x => <button key={x} type="button" role="tab" aria-selected={g === x} aria-label={GROUP_NAME[x]} onClick={() => setG(x)} className={cx('min-h-11 border-[1.5px] font-bold', g === x ? 'border-amber' : 'border-frame text-fg-2')}>{x}</button>)}</div>}
      <BTable cols="minmax(0,1fr) 3.5rem 2rem" head={['Nobody owns', 'Rating', '']} label="Unowned players">
        {free.map(x => <BRow key={x.id} className="min-h-14" onClick={() => { setAdd(x.id); setError(''); }} label={`Claim ${x.name}`}><Who id={x.id} /><span className="tabular text-right text-lg font-bold">{Math.round(x.rating)}</span><span aria-hidden="true" className="text-right text-2xl font-bold text-cyan">+</span></BRow>)}
        {!free.length && <BRow className="min-h-12 !grid-cols-1"><span className="copy text-fg-2">Nobody here</span></BRow>}
      </BTable>
      <Sheet open={!!p} onClose={() => setAdd(null)} title={p ? `Claim ${p.name}` : ''} sub={own.length >= a.rules.squad ? 'Your squad is full: pick who goes' : 'Pick who goes, or keep everyone'}>
        <div className="grid gap-3">
          {error && <Note tone="bad">{error}</Note>}
          {own.length < a.rules.squad && <Button variant="primary" className="min-h-12" onClick={() => void claim(null)}>Keep everyone</Button>}
          <BTable cols="minmax(0,1fr) 5rem" head={['Let go', '']} label="Let go">{own.slice().sort((x, y) => (players.get(x.id)?.rating ?? 0) - (players.get(y.id)?.rating ?? 0)).map(x => <BRow key={x.id} className="min-h-12" onClick={() => void claim(x.id)} label={`Let ${players.get(x.id)?.name} go`}><Who id={x.id} /><span className="text-right text-sm font-bold text-cyan">Let go</span></BRow>)}</BTable>
        </div>
      </Sheet>
    </div>
  );
}
