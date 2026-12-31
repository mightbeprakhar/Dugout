'use client';
// /fantasy/admin: the feed's state, the call budget, players no source could place, fixtures, and scorecards by hand.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ask, failed, fantasyUrl } from '../../client/fantasyApi';
import type { FeedCore, Kept } from '../../fantasy/feed';
import type { Report } from '../../fantasy/accounts';
import { WHY, type Why } from '../../fantasy/reports';
import { byName } from '../../fantasy/names';
import { istDate } from '../../fantasy/time';
import type { Card, CardPlayer, FantasyPlayer, Fixture, Mode } from '../../fantasy/types';
import players2026 from '../../../data/fantasy/players-2026.json';
import players2027 from '../../../data/fantasy/players-2027.json';
import { Backdrop } from '../Backdrop';
import { Button, FramePanel, HeaderBar, SectionTitle, Wordmark, cx } from '../ui';

type Status = ReturnType<FeedCore['status']> & { mode: Mode; key: boolean; sockets: number };
type Send = (body: Record<string, unknown>) => Promise<string | null>;

const FIELD = 'min-h-11 border border-frame bg-slot px-3 text-base text-white';
const when = (at: number) => new Date(at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const KEY = 'dugout:fantasy-admin';

export function FeedAdmin() {
  const [key, setKey] = useState(''), [typed, setTyped] = useState('');
  const [mode, setMode] = useState<Mode>('live');
  const [st, setSt] = useState<Status | null>(null), [note, setNote] = useState('');

  const call = useCallback((body: Record<string, unknown>, k = key) => ask<Record<string, unknown>>(fantasyUrl(mode, 'admin'), { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': k }, body: JSON.stringify(body) }), [key, mode]);
  const load = useCallback(async (k = key) => {
    const r = await call({ op: 'status' }, k);
    if (failed(r)) { setNote(r.error); return false; }
    setSt(r as unknown as Status); setNote('');
    return true;
  }, [call, key]);
  useEffect(() => { const k = sessionStorage.getItem(KEY); if (k) setKey(k); }, []);
  useEffect(() => { if (!key) return; void load(); const id = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 20_000); return () => clearInterval(id); }, [key, load]);

  const send: Send = async body => {
    const r = await call(body);
    if (failed(r)) { setNote(r.error); return r.error; }
    await load();
    setNote('Saved');
    return null;
  };

  if (!key || !st) return (
    <Page note={note} mode={mode} onMode={setMode}>
      <form className="frame grid max-w-md gap-3 p-5" onSubmit={async e => { e.preventDefault(); if (await load(typed)) { sessionStorage.setItem(KEY, typed); setKey(typed); } }}>
        <h1 className="text-[28px] font-bold leading-none">Fantasy feed</h1>
        <p className="copy text-sm text-fg-2">Type the Worker’s FANTASY_ADMIN_KEY. It stays in this tab.</p>
        <input type="password" autoComplete="off" value={typed} onChange={e => setTyped(e.target.value)} aria-label="Admin key" className={FIELD} />
        <Button variant="primary" disabled={!typed}>Open</Button>
      </form>
    </Page>
  );

  const pct = Math.min(100, Math.round((st.day.used / st.plan.limit) * 100));
  return (
    <Page note={note} mode={mode} onMode={m => { setMode(m); setSt(null); }}>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="Feed" sub={st.live ? 'Live scores are on' : 'Live scores are off: final scores only'}>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <Row k="CricketData switch">{st.live ? 'On' : 'Off'}{st.key ? '' : ', and no key set'}</Row>
            <Row k="Cricsheet checked">{st.finals ? `${when(st.finals.at)}, next ${when(st.finals.next)}` : 'Not yet'}</Row>
            <Row k="Matches">{st.fixtures.length} in the list, {Object.values(st.cards).filter(c => c.status === 'final').length} final, {Object.values(st.cards).filter(c => c.fixed).length} corrected</Row>
            <Row k="Watching now">{st.sockets}</Row>
          </dl>
          <div className="mt-3 flex flex-wrap gap-2"><Button onClick={() => void send({ op: 'recheck' })}>Check Cricsheet now</Button>{mode === 'practice' && <Button onClick={() => { if (window.confirm('Start the practice season over? Everybody’s practice teams and leagues go.')) void send({ op: 'restart' }); }}>Start over</Button>}</div>
        </Panel>

        <Panel title="Call budget" sub={`${st.day.used} of ${st.plan.limit.toLocaleString('en-IN')} calls used today (UTC)`}>
          <div className="h-3 border border-frame bg-slot" role="img" aria-label={`${pct}% of today’s calls used`}><div className="h-full bg-cyan" style={{ width: `${pct}%` }} /></div>
          <p className="copy mt-2 text-sm text-fg-2">{st.plan.reserve} are kept for retries ({st.day.retries} used). A scorecard costs {st.plan.cost.scorecard}. {st.gap ? `Each live match is read every ${st.gap < 90_000 ? `${Math.round(st.gap / 1000)} s` : `${Math.round(st.gap / 60_000)} min`}.` : ''}</p>
          <Plan st={st} send={send} />
        </Panel>

        <Panel title="Players to place" sub={st.gaps.length ? `${st.gaps.length} names the feed couldn’t match` : 'Every name so far is matched'}>
          {st.gaps.map(g => <Gap key={`${g.source}${g.id}`} gap={g} send={send} />)}
          {!!st.unmapped.length && <p className="copy mt-2 text-sm text-muted">No Cricsheet id yet, matched by name when they first play: {st.unmapped.map(p => `${p.name} (${p.team})`).join(', ')}</p>}
          <AddPlayer send={send} />
        </Panel>

        <Fixtures st={st} send={send} />
        <Scorecard st={st} send={send} read={async id => { const r = await call({ op: 'card', match: id }); return failed(r) ? null : (r as unknown as Kept).card ?? null; }} />

        <Reports call={call} send={send} />
        <Panel title="Calls today" sub="Newest first">
          <Log rows={st.calls.map(c => [when(c.at), `${c.kind}${c.match ? ` ${c.match}` : ''}${c.retry ? ' (retry)' : ''}`, `${c.ok ? `cost ${c.cost}` : 'failed'}${c.note ? ` · ${c.note}` : ''}`])} empty="No calls yet today" />
        </Panel>
        <Panel title="Changes by hand" sub="Every one is kept">
          <Log rows={st.edits.map(e => [when(e.at), `${e.what}${e.match ? ` ${e.match}` : ''}`, e.after === undefined ? '' : JSON.stringify(e.after).slice(0, 160)])} empty="None yet" />
        </Panel>
      </div>
    </Page>
  );
}

function Page({ children, note, mode, onMode }: { children: ReactNode; note: string; mode: Mode; onMode: (m: Mode) => void }) {
  return (
    <Everyone.Provider value={(mode === 'practice' ? players2026 : players2027) as FantasyPlayer[]}>
    <div className="min-h-dvh pb-10">
      <Backdrop />
      <HeaderBar home={<Wordmark href="/" label="Dugout home" />} sub={['Fantasy', 'Feed and scorecards']} sticky>
        {(['live', 'practice'] as const).map(m => <Button key={m} variant={m === mode ? 'primary' : 'quiet'} aria-pressed={m === mode} onClick={() => onMode(m)}>{m === 'live' ? 'IPL 2027' : 'Practice'}</Button>)}
      </HeaderBar>
      <main className="mx-auto max-w-[1440px] px-4 pt-5 lg:px-8">
        <p role="status" className="mb-3 min-h-6 text-sm font-bold text-amber">{note}</p>
        {children}
      </main>
    </div>
    </Everyone.Provider>
  );
}
const Panel = ({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) => <FramePanel as="section" className="min-w-0 p-4 lg:p-5"><SectionTitle title={title} sub={sub} className="mb-3" />{children}</FramePanel>;
const Row = ({ k, children }: { k: string; children: ReactNode }) => <><dt className="text-muted">{k}</dt><dd>{children}</dd></>;
function Log({ rows, empty }: { rows: string[][]; empty: string }) {
  if (!rows.length) return <p className="copy text-sm text-muted">{empty}</p>;
  return <ul className="scroll-thin max-h-72 overflow-y-auto text-sm">{rows.map((r, i) => <li key={i} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 border-b border-rule py-1.5"><span className="text-muted">{r[0]}</span><span className="min-w-0 break-words">{r[1]}<span className="copy block text-fg-2">{r[2]}</span></span></li>)}</ul>;
}

/** Display names people have reported. They are the same in both seasons. */
function Reports({ call, send }: { call: (b: Record<string, unknown>) => Promise<Record<string, unknown> | { error: string }>; send: Send }) {
  const [x, setX] = useState<{ reports: Report[]; log: { at: number; u: string; was: string; to: string | null }[] }>({ reports: [], log: [] }), [name, setName] = useState<Record<string, string>>({});
  const load = useCallback(async () => { const r = await call({ op: 'reports' }); if (!failed(r)) setX(r as unknown as typeof x); }, [call]);
  useEffect(() => { void load(); }, [load]);
  const done = async (b: Record<string, unknown>) => { if (!await send(b)) await load(); };
  return (
    <Panel title="Reported names" sub={x.reports.length ? `${x.reports.length} to look at` : 'None to look at'}>
      {x.reports.map(r => (
        <div key={r.u} className="grid gap-2 border-b border-rule py-3">
          <p className="min-w-0 break-words"><b className="text-lg">{r.name}</b> <span className="text-sm text-muted">{r.n} {r.n === 1 ? 'report' : 'reports'}, last {when(r.at)}: {Object.entries(r.why).map(([k, n]) => `${WHY[k as Why]} (${n})`).join(', ')}</span></p>
          <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
            <input value={name[r.u] ?? `Player ${r.u.slice(1, 5)}`} maxLength={20} aria-label={`New name for ${r.name}`} onChange={e => setName({ ...name, [r.u]: e.target.value })} className={cx(FIELD, 'min-w-0')} />
            <Button onClick={() => void done({ op: 'reportRename', u: r.u, name: name[r.u] ?? `Player ${r.u.slice(1, 5)}` })}>Rename</Button>
            <Button variant="quiet" onClick={() => void done({ op: 'reportDone', u: r.u })}>Name is fine</Button>
          </div>
        </div>
      ))}
      <Log rows={x.log.map(l => [when(l.at), l.was, l.to === null ? 'Fine' : `now ${l.to}`])} empty="No answers yet" />
    </Panel>
  );
}

function Plan({ st, send }: { st: Status; send: Send }) {
  const [limit, setLimit] = useState<number>(st.settings.limit), [cost, setCost] = useState(String(st.settings.cost ?? '')), [series, setSeries] = useState(st.settings.series);
  return (
    <form className="mt-3 grid gap-2 sm:grid-cols-3" onSubmit={e => { e.preventDefault(); void send({ op: 'settings', limit, cost: Number(cost) || 0, series: series.trim() }); }}>
      <label className="grid gap-1 text-sm">Calls a day<select value={limit} onChange={e => setLimit(Number(e.target.value))} className={FIELD}>{[100, 2000, 10_000].map(n => <option key={n} value={n}>{n.toLocaleString('en-IN')}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Cost of a scorecard<input inputMode="numeric" value={cost} placeholder="As the plan says" onChange={e => setCost(e.target.value.replace(/\D/g, ''))} className={FIELD} /></label>
      <label className="grid gap-1 text-sm">CricketData series id<input value={series} onChange={e => setSeries(e.target.value)} className={FIELD} /></label>
      <Button className="sm:col-span-3">Save the plan</Button>
    </form>
  );
}

/** The season being looked at has its own players. */
const Everyone = createContext<FantasyPlayer[]>(players2027 as FantasyPlayer[]);
const useEveryone = () => useContext(Everyone);
function PlayerSelect({ team, value, onChange, label }: { team?: string; value: string; onChange: (id: string) => void; label: string }) {
  const everyone = useEveryone(), list = useMemo(() => everyone.filter(p => !team || p.team === team).sort((a, b) => a.name.localeCompare(b.name)), [everyone, team]);
  return <select value={value} aria-label={label} onChange={e => onChange(e.target.value)} className={cx(FIELD, 'min-w-0')}><option value="">Pick a player</option>{list.map(p => <option key={p.id} value={p.id}>{p.name} ({p.team})</option>)}</select>;
}
function Gap({ gap, send }: { gap: Status['gaps'][number]; send: Send }) {
  const [id, setId] = useState('');
  return (
    <div className="grid gap-2 border-b border-rule py-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center">
      <p className="text-sm">{gap.name} <span className="text-muted">{gap.team} · {gap.source}{gap.match ? ` · ${gap.match}` : ''}</span></p>
      <PlayerSelect team={gap.team} value={id} onChange={setId} label={`Who is ${gap.name}?`} />
      <Button disabled={!id} onClick={() => void send({ op: 'link', source: gap.source, ext: gap.id, id })}>It’s him</Button>
    </div>
  );
}
function AddPlayer({ send }: { send: Send }) {
  const everyone = useEveryone();
  const [p, setP] = useState({ id: '', name: '', team: 'CSK', role: 'BAT', os: false, rating: '60', cs: '' });
  const set = (x: Partial<typeof p>) => setP(o => ({ ...o, ...x }));
  return (
    <details className="mt-3">
      <summary className="flex min-h-11 cursor-pointer items-center font-bold text-cyan">Add a signing, or move a player</summary>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); void send({ op: 'player', player: { ...p, rating: Number(p.rating), cs: p.cs || undefined } }); }}>
        <input placeholder="Name" aria-label="Name" value={p.name} onChange={e => set({ name: e.target.value, id: e.target.value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') })} className={FIELD} />
        <input placeholder="His id" aria-label="His id" value={p.id} onChange={e => set({ id: e.target.value })} className={FIELD} />
        <select aria-label="Side" value={p.team} onChange={e => set({ team: e.target.value })} className={FIELD}>{[...new Set(everyone.map(x => x.team))].map(t => <option key={t}>{t}</option>)}</select>
        <select aria-label="Role" value={p.role} onChange={e => set({ role: e.target.value })} className={FIELD}>{['BAT', 'WK', 'AR', 'PACE', 'SPIN'].map(t => <option key={t}>{t}</option>)}</select>
        <input placeholder="Rating, 30 to 99" aria-label="Rating" inputMode="numeric" value={p.rating} onChange={e => set({ rating: e.target.value.replace(/\D/g, '') })} className={FIELD} />
        <input placeholder="Cricsheet id, if known" aria-label="Cricsheet id" value={p.cs} onChange={e => set({ cs: e.target.value })} className={FIELD} />
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={p.os} onChange={e => set({ os: e.target.checked })} className="size-5" />Overseas</label>
        <Button disabled={!p.name || !p.id}>Save him</Button>
      </form>
    </details>
  );
}

function Fixtures({ st, send }: { st: Status; send: Send }) {
  const everyone = useEveryone();
  const [text, setText] = useState(''), [edit, setEdit] = useState<Fixture | null>(null), [start, setStart] = useState('');
  const later = st.fixtures.filter(f => f.start > st.now);
  return (
    <Panel title="Fixtures" sub={st.fixtures.length ? `${st.fixtures.length} matches, ${later.length} still to start` : 'None yet: paste the list when the IPL announces it'}>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={5} aria-label="Fixtures to add" placeholder={'2027-03-27 19:30, RCB v SRH, Bengaluru, Match 1\n2027-05-30 19:30, TBC v TBC, Ahmedabad, Final'} className={cx(FIELD, 'w-full py-2')} />
      <p className="copy mb-2 mt-1 text-sm text-muted">One a line, Indian time. Lines for a match that is already here update it.</p>
      <Button disabled={!text.trim()} onClick={async () => { if (!await send({ op: 'fixtures', text })) setText(''); }}>Add or update</Button>
      <label className="mt-4 grid gap-1 text-sm">Change one that hasn’t started
        <select className={FIELD} value={edit?.id ?? ''} onChange={e => { const f = later.find(x => x.id === e.target.value) ?? null; setEdit(f); if (f) setStart(new Date(f.start + 5.5 * 3600_000).toISOString().slice(0, 16)); }}>
          <option value="">Pick a match</option>{later.map(f => <option key={f.id} value={f.id}>{f.label}: {f.home ?? 'TBC'} v {f.away ?? 'TBC'}, {when(f.start)}</option>)}
        </select>
      </label>
      {edit && (
        <form className="mt-2 grid grid-cols-2 gap-2" onSubmit={e => { e.preventDefault(); void send({ op: 'fixture', match: edit.id, start: Date.parse(`${start}:00Z`) - 5.5 * 3600_000, home: edit.home, away: edit.away, venue: edit.venue }); }}>
          <label className="col-span-2 grid gap-1 text-sm">Start, Indian time<input type="datetime-local" value={start} onChange={e => setStart(e.target.value)} className={FIELD} /></label>
          {(['home', 'away'] as const).map(k => <select key={k} aria-label={k} value={edit[k] ?? ''} onChange={e => setEdit({ ...edit, [k]: e.target.value || null })} className={FIELD}><option value="">TBC</option>{[...new Set(everyone.map(x => x.team))].map(t => <option key={t}>{t}</option>)}</select>)}
          <input aria-label="Venue" value={edit.venue} onChange={e => setEdit({ ...edit, venue: e.target.value })} className={cx(FIELD, 'col-span-2')} />
          <Button className="col-span-2">Save this match</Button>
        </form>
      )}
    </Panel>
  );
}

const NUMS = [['bat', 'runs', 'Runs'], ['bat', 'balls', 'Balls'], ['bat', 'fours', '4s'], ['bat', 'sixes', '6s'], ['bowl', 'balls', 'Balls bowled'], ['bowl', 'runs', 'Runs given'], ['bowl', 'wickets', 'Wickets'], ['bowl', 'blbw', 'Bowled or LBW'], ['bowl', 'maidens', 'Maidens'], ['field', 'catches', 'Catches'], ['field', 'stumpings', 'Stumpings'], ['field', 'direct', 'Run-outs, direct'], ['field', 'shared', 'Run-outs, shared']] as const;
const EMPTY = { bat: { runs: 0, balls: 0, fours: 0, sixes: 0, out: false }, bowl: { balls: 0, runs: 0, wickets: 0, blbw: 0, maidens: 0 }, field: { catches: 0, stumpings: 0, direct: 0, shared: 0 } };

/** A whole scorecard by hand: the XIs, then each player's numbers. */
function Scorecard({ st, send, read }: { st: Status; send: Send; read: (id: string) => Promise<Card | null> }) {
  const everyone = useEveryone();
  const [card, setCard] = useState<Card | null>(null), [open, setOpen] = useState('');
  const started = st.fixtures.filter(f => f.home && f.away && f.start < st.now + 3600_000).reverse();
  const fx = card && st.fixtures.find(f => f.id === card.match);
  const pick = async (id: string) => { if (!id) return setCard(null); const c = await read(id); setOpen(''); setCard(c ?? { match: id, status: 'live', source: 'manual', at: 0, innings: [], players: [] }); };
  const put = (id: string, f: (p: CardPlayer) => CardPlayer | null) => setCard(c => c && { ...c, players: c.players.flatMap(p => (p.id === id ? [f(p)].filter(x => x !== null) : [p])) });
  const names = (team: string, text: string) => {
    if (!card) return;
    const found = text.split(/[\n,]/).map(n => n.trim()).filter(Boolean).map(n => byName(everyone, n, team)).filter(p => !!p);
    setCard({ ...card, players: [...card.players.filter(p => p.team !== team || p.bat || p.bowl || p.field), ...found.filter(p => !card.players.some(q => q.id === p.id && (q.bat || q.bowl || q.field))).map(p => ({ id: p.id, team, xi: true as const }))] });
  };
  return (
    <Panel title="Scorecard by hand" sub="If both sources fail, or one got it wrong">
      <select aria-label="Match" className={cx(FIELD, 'w-full')} value={card?.match ?? ''} onChange={e => void pick(e.target.value)}>
        <option value="">Pick a match</option>{started.map(f => <option key={f.id} value={f.id}>{f.label}: {f.home} v {f.away}, {istDate(f.start)} ({st.cards[f.id]?.status ?? 'no scorecard'})</option>)}
      </select>
      {card && fx && (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <select aria-label="Status" value={card.status} onChange={e => setCard({ ...card, status: e.target.value as Card['status'] })} className={FIELD}><option value="toss">Toss done</option><option value="live">Being played</option><option value="done">Over</option><option value="void">Abandoned, no ball bowled</option>{card.status === 'final' && <option value="final">Final</option>}</select>
            <input aria-label="Result" placeholder="Result, in words" value={card.result ?? ''} onChange={e => setCard({ ...card, result: e.target.value })} className={FIELD} />
          </div>
          {[fx.home!, fx.away!].map(team => (
            <div key={team} className="mt-4">
              <h3 className="font-bold">{team} <span className="text-muted">{card.players.filter(p => p.team === team && p.xi).length} in the XI</span></h3>
              <input placeholder="Paste the XI: names with commas" aria-label={`${team} XI`} onBlur={e => { if (e.target.value.trim()) names(team, e.target.value); e.target.value = ''; }} className={cx(FIELD, 'mt-1 w-full')} />
              <Innings card={card} team={team} onChange={setCard} />
              {card.players.filter(p => p.team === team).map(p => (
                <div key={p.id} className="border-b border-rule">
                  <button type="button" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? '' : p.id)} className="flex min-h-11 w-full items-center gap-2 text-left text-sm">
                    <span className="flex-1">{everyone.find(x => x.id === p.id)?.name ?? p.id}{p.sub ? ` (${p.sub} sub)` : ''}</span>
                    <span className="text-muted">{p.bat ? `${p.bat.runs} (${p.bat.balls})` : ''} {p.bowl ? `${p.bowl.wickets}/${p.bowl.runs}` : ''}</span>
                  </button>
                  {open === p.id && (
                    <div className="grid grid-cols-3 gap-2 pb-3 sm:grid-cols-5">
                      {NUMS.map(([a, b, label]) => (
                        <label key={a + b} className="grid gap-0.5 text-[13px] text-muted">{label}
                          <input inputMode="numeric" value={String((p[a] as Record<string, number> | undefined)?.[b] ?? '')} className={cx(FIELD, 'w-full')}
                            onChange={e => put(p.id, q => ({ ...q, [a]: { ...EMPTY[a], ...q[a], [b]: Number(e.target.value.replace(/\D/g, '')) } }))} />
                        </label>
                      ))}
                      <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={!!p.bat?.out} onChange={e => put(p.id, q => ({ ...q, bat: { ...EMPTY.bat, ...q.bat, out: e.target.checked } }))} />Out</label>
                      <select aria-label="How he played" className={FIELD} value={p.sub ?? 'xi'} onChange={e => put(p.id, q => { const { xi: _x, sub: _s, ...rest } = q; return e.target.value === 'xi' ? { ...rest, xi: true } : { ...rest, sub: e.target.value as 'impact' }; })}><option value="xi">In the XI</option><option value="impact">Impact sub</option><option value="concussion">Concussion sub</option></select>
                      <Button variant="quiet" onClick={() => put(p.id, () => null)}>Take him out</Button>
                    </div>
                  )}
                </div>
              ))}
              <PlayerSelect team={team} value="" label={`Add a ${team} player`} onChange={id => { if (id && !card.players.some(p => p.id === id)) setCard({ ...card, players: [...card.players, { id, team, ...(card.players.filter(p => p.team === team && p.xi).length < 11 ? { xi: true as const } : { sub: 'impact' as const }) }] }); }} />
            </div>
          ))}
          <Button variant="primary" className="mt-4 w-full" onClick={() => void send({ op: 'setCard', card: { ...card, status: card.status === 'final' ? 'done' : card.status } })}>Save the scorecard</Button>
        </>
      )}
    </Panel>
  );
}
function Innings({ card, team, onChange }: { card: Card; team: string; onChange: (c: Card) => void }) {
  const line = card.innings.find(i => i.team === team);
  const set = (k: 'runs' | 'wickets' | 'balls', v: string) => { const next = { team, runs: 0, wickets: 0, balls: 0, ...line, [k]: Number(v.replace(/\D/g, '')) }; onChange({ ...card, innings: line ? card.innings.map(i => (i.team === team ? next : i)) : [...card.innings, next] }); };
  return <div className="mt-2 grid grid-cols-3 gap-2">{([['runs', 'Total'], ['wickets', 'Wickets down'], ['balls', 'Balls']] as const).map(([k, l]) => <label key={k} className="grid gap-0.5 text-[13px] text-muted">{l}<input inputMode="numeric" value={String(line?.[k] ?? '')} onChange={e => set(k, e.target.value)} className={cx(FIELD, 'w-full')} /></label>)}</div>;
}
