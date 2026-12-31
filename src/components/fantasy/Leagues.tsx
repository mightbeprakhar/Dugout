'use client';
// /fantasy/leagues: the private leagues you're in, starting one, and joining one with its code.

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { failed } from '../../client/fantasyApi';
import { useFantasy } from '../../client/useFantasy';
import { LEAGUE_DEFAULTS, LEAGUE_PURSES, LEAGUE_SQUAD_MAX, LEAGUE_SQUAD_MIN } from '../../data/league';
import { KINDS, KIND_NAME, readLeagueCode, type LeagueCard, type LeagueKind } from '../../fantasy/leagues';
import { money } from '../../lib/format';
import { BTable, Button, FramePanel, SectionTitle, cx } from '../ui';
import { Note, pts } from './bits';
import { PersonSheet } from './Report';
import { TableView, useTable, type Row } from './Table';

export const FIELD = 'min-h-12 w-full border-[1.5px] border-frame bg-slot px-4 text-lg font-bold text-white placeholder:font-semibold';
const SAYS: Record<LeagueKind, string> = {
  match: 'Everyone picks a team for each match. The table adds them up.',
  season: 'Everyone’s season-long squad, ranked among yourselves.',
  auction: 'Four to ten of you buy squads in a live Dugout auction. Every player has one owner.',
};
const STAGE: Record<string, string> = { lobby: 'Waiting for the auction', auction: 'Auction open', season: '' };

export function Leagues() {
  const { me, api, ask, href, mode, state } = useFantasy(), router = useRouter(), q = useSearchParams();
  const [list, setList] = useState<LeagueCard[] | null>(null), [error, setError] = useState(''), [code, setCode] = useState(''), [making, setMaking] = useState(false), [busy, setBusy] = useState(false), [then, setThen] = useState(0);
  const [form, setForm] = useState<{ name: string; kind: LeagueKind; squad: number; purseLakh: number }>({ name: '', kind: 'auction', ...LEAGUE_DEFAULTS });
  const { table } = useTable('auction', Object.values(state?.matches ?? {}).reduce((n, l) => Math.max(n, l.at), 0)), [rank, setRank] = useState<{ rank: number; p: number } | null>(null), [who, setWho] = useState<Row | null>(null);
  const load = useCallback(() => { if (me) void api<{ leagues: LeagueCard[]; rank: { rank: number; p: number } | null }>({ op: 'leagues' }).then(r => { if (failed(r)) setError(r.error); else { setList(r.leagues); setRank(r.rank); } }); else setList([]); }, [me?.id, api]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const c = readLeagueCode(q.get('join')); if (c) setCode(c); }, [q]);

  const go = async (body: Record<string, unknown>) => {
    if (!me) return ask({ why: 'Pick a name first. No email, no password.', then: () => setThen(body.op === 'leagueNew' ? 1 : 2) });
    setBusy(true); setError('');
    const r = await api<{ league: { code: string } }>(body);
    setBusy(false);
    if (failed(r)) setError(r.error); else router.push(href('league', { code: r.league.code }));
  };
  const make = () => go({ op: 'leagueNew', ...form }), join = () => go({ op: 'leagueJoin', code });
  useEffect(() => { if (!then || !me) return; setThen(0); void (then === 1 ? make() : join()); }, [then, me]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-7">
      <section>
        <p className="text-sm font-semibold text-cyan">Private leagues</p>
        <h1 className="mt-1 text-[40px] font-bold leading-[0.95] lg:text-[56px]">Play your friends</h1>
        <p className="copy mt-3 max-w-[56ch] text-lg text-fg-2">Start a league and share its code, or join one you’ve been sent.</p>
      </section>

      <form onSubmit={e => { e.preventDefault(); void join(); }} className="grid gap-2 sm:max-w-md">
        <label htmlFor="join" className="font-bold">Join with a code</label>
        <div className="flex gap-2">
          <input id="join" value={code} onChange={e => setCode(e.target.value.toUpperCase().slice(0, 8))} placeholder="ABC234" autoComplete="off" autoCapitalize="characters" className={cx(FIELD, 'min-w-0 tracking-[0.14em]')} />
          <Button type="submit" variant="primary" className="min-h-12 flex-none !px-6" disabled={busy || !readLeagueCode(code)}>Join</Button>
        </div>
      </form>
      {error && <Note tone="bad">{error}</Note>}

      {list && list.length > 0 && <section>
        <SectionTitle title="Your leagues" className="mb-3" />
        <BTable cols="minmax(0,1fr) 5rem" head={['League', 'Rank']} label="Your leagues">
          {list.map(l => (
            <Link key={l.code} href={href('league', { code: l.code })} className="brow min-h-14 hover:bg-[rgb(36_54_130/0.8)]" style={{ gridTemplateColumns: 'minmax(0,1fr) 5rem' }}>
              <span className="min-w-0"><span className="block truncate text-lg font-bold leading-tight">{l.name}</span><span className="block truncate text-[13px] font-semibold text-fg-2">{KIND_NAME[l.kind]} · {l.n} {l.n === 1 ? 'member' : 'members'}{l.stage && STAGE[l.stage] && <b className="text-amber"> · {STAGE[l.stage]}</b>}</span></span>
              <span className="tabular text-right"><span className="block text-xl font-bold leading-tight">{l.rank ? `#${l.rank}` : '–'}</span><span className="block text-[13px] font-semibold text-fg-2">{l.p !== undefined && `${pts(l.p)} pts`}</span></span>
            </Link>))}
        </BTable>
      </section>}
      {me && !list && !error && <Note>Loading your leagues…</Note>}

      {!making ? <Button className="min-h-14 justify-self-start !px-6 text-xl" onClick={() => setMaking(true)}>Start a league</Button> : (
        <FramePanel className="grid gap-4 p-4 sm:p-5">
          <SectionTitle title="Start a league" />
          <label className="grid gap-1.5 text-sm font-semibold text-fg-2">Name<input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} maxLength={30} placeholder="3 to 30 characters" autoComplete="off" className={FIELD} /></label>
          <div role="radiogroup" aria-label="What the league plays" className="grid gap-2 sm:grid-cols-3">
            {KINDS.slice().reverse().map(k => <button key={k} type="button" role="radio" aria-checked={form.kind === k} onClick={() => setForm({ ...form, kind: k })} className={cx('min-h-16 border-[1.5px] p-3 text-left', form.kind === k ? 'border-amber bg-[rgb(232_181_58/0.14)]' : 'border-frame')}><span className="block text-lg font-bold">{KIND_NAME[k]}</span><span className="copy mt-0.5 block text-[14px] text-fg-2">{SAYS[k]}</span></button>)}
          </div>
          {form.kind === 'auction' && <Rules squad={form.squad} purseLakh={form.purseLakh} onChange={x => setForm({ ...form, ...x })} />}
          {mode === 'practice' && form.kind === 'auction' && <p className="copy text-[15px] text-fg-2">In the practice season, computer clubs fill the empty places.</p>}
          <div className="flex gap-2"><Button variant="primary" className="min-h-12 !px-6" disabled={busy || form.name.trim().length < 3} onClick={() => void make()}>{busy ? 'Starting…' : 'Start it'}</Button><Button className="min-h-12" onClick={() => setMaking(false)}>Cancel</Button></div>
        </FramePanel>)}

      {!!table?.n && <section>
        <SectionTitle title="Every auction club" sub="All fantasy auction leagues, each owner’s best club" className="mb-3" />
        <TableView table={table} mine={rank} onOpen={setWho} label="All auction clubs" empty="" />
        <PersonSheet who={who} onClose={() => setWho(null)} />
      </section>}
    </div>
  );
}

/** An auction league's squad size and purse. */
export function Rules({ squad, purseLakh, onChange, disabled }: { squad: number; purseLakh: number; onChange: (x: { squad?: number; purseLakh?: number }) => void; disabled?: boolean }) {
  const sizes = Array.from({ length: LEAGUE_SQUAD_MAX - LEAGUE_SQUAD_MIN + 1 }, (_, i) => LEAGUE_SQUAD_MIN + i);
  const pick = <T extends number>(label: string, xs: T[], value: number, show: (x: T) => string, set: (x: T) => void) => (
    <div role="radiogroup" aria-label={label} className="min-w-0"><p className="mb-1.5 text-sm font-semibold text-fg-2">{label}</p>
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${xs.length}, minmax(0, 1fr))` }}>{xs.map(x => <button key={x} type="button" role="radio" aria-checked={value === x} disabled={disabled} onClick={() => set(x)} className={cx('min-h-12 border-[1.5px] text-[17px] font-bold', value === x ? 'border-amber bg-[rgb(232_181_58/0.14)]' : 'border-frame text-fg-2', disabled && value !== x && 'opacity-40')}>{show(x)}</button>)}</div></div>);
  return <div className="grid gap-4 sm:grid-cols-2">{pick('Most players in a squad', sizes, squad, String, x => onChange({ squad: x }))}{pick('Purse for each club', LEAGUE_PURSES, purseLakh, x => money(x), x => onChange({ purseLakh: x }))}</div>;
}
