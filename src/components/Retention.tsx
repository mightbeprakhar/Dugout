'use client';
// The retention round, before lot 1: each human franchise keeps or releases last season's squad,
// then everyone's retentions are revealed together. Works for solo, shared-screen and online rooms.
// The rules and the purse maths live in src/engine/retention.ts; the room checks everything again.

import { useEffect, useMemo, useState } from 'react';
import type { PlayerId, Retentions, SeasonData, SquadPlayer, TeamId } from '../engine/types';
import { applyRetentions, checkRetention, choosable, realKeep, squadOf, squadRating } from '../engine/retention';
import type { Control, RoomClient } from '../client/types';
import { seasonYear } from '../data/draft';
import { getSeasonModel } from '../data/load';
import { cardFor } from '../lib/playerCard';
import { money } from '../lib/format';
import { teamMeta } from '../lib/squads';
import { teamInk } from '../lib/teamInk';
import { useWide } from '../client/useWide';
import { Backdrop } from './Backdrop';
import { ChatPanel } from './Chat';
import { usePlayerCard } from './PlayerSheet';
import { BRow, BTable, BottomBar, Button, FramePanel, HeaderBar, SectionTitle, TeamCode, Wordmark, cx } from './ui';

interface Props {
  client: RoomClient; controls: Control[]; base: SeasonData; isHost: boolean; onExit: () => void;
  /** Career mode: the scouts' picks, offered where a real auction offers the real choices, and what the reveal's button says. */
  suggested?: PlayerId[]; next?: string;
}

const ROLE: Record<string, string> = { BAT: 'Bat', WK: 'WK', AR: 'AR', PACE: 'Pace', SPIN: 'Spin' };
const REAL_LABEL: Record<SquadPlayer['real'], string> = { kept: 'Kept', released: 'Released', traded: 'Traded', left: 'Left' };

/** The retention clock, ticking locally from the last view. */
function useClock(client: RoomClient): number | null {
  const clock = client.view?.clock;
  const [, tick] = useState(0);
  useEffect(() => { if (!clock) return; const id = setInterval(() => tick(x => x + 1), 500); return () => clearInterval(id); }, [clock]);
  if (!clock) return null;
  return Math.max(0, clock.remainingMs - (performance.now() - client.receivedAt));
}
const mmss = (ms: number) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function RetentionScreen({ client, controls, base, isHost, onExit, suggested }: Props) {
  const view = client.view!;
  const rv = view.retention!;
  const mine = controls.map(c => c.team).filter(t => rv.teams.includes(t));
  const [tab, setTab] = useState<TeamId | null>(mine[0] ?? null);
  const team = tab && mine.includes(tab) ? tab : mine[0] ?? null;
  const left = useClock(client);
  const [endAsk, setEndAsk] = useState(false);
  const [toast, setToast] = useState('');
  useEffect(() => { if (client.error) { setToast(client.error.message); const id = setTimeout(() => setToast(''), 2600); return () => clearTimeout(id); } }, [client.error]);
  const waiting = rv.teams.filter(t => !rv.locked.includes(t));

  return (
    <div className="min-h-dvh pb-40">
      <Backdrop />
      <HeaderBar home={<Wordmark onClick={onExit} label="Leave" />} sub={['Indian Premier League', `${seasonYear(base.season)} retentions · ${base.type === 'mega' ? 'mega auction' : 'mini auction'}`]}>
        {left !== null && (
          <span className={cx('tabular text-[26px] font-bold leading-none', left < 30_000 ? 'text-amber' : 'text-white')} role="timer" aria-label={`${mmss(left)} left to retain`}>{mmss(left)}</span>
        )}
        {isHost && !client.local && <Button variant="secondary" onClick={() => client.send({ t: 'retentionClock', addMs: 60_000 })}>+1 min</Button>}
        {isHost && !client.local && (
          <Button variant="quiet" onClick={() => { if (endAsk) { client.send({ t: 'retentionClock', end: true }); setEndAsk(false); } else { setEndAsk(true); setTimeout(() => setEndAsk(false), 3000); } }}>
            {endAsk ? 'Tap to end' : 'End now'}
          </Button>
        )}
      </HeaderBar>
      <main className="mx-auto max-w-[1440px] px-4 pt-5 lg:px-8 lg:pt-7">
        {mine.length > 1 && (
          <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Franchise">
            {mine.map(t => {
              const m = teamMeta(base, t);
              return (
                <button key={t} role="tab" aria-selected={t === team} onClick={() => setTab(t)}
                  className={cx('min-h-11 border-[1.5px] px-4 font-bold', t === team ? 'border-cyan bg-[rgb(41_182_255/0.15)]' : 'border-frame')}>
                  <span style={{ color: teamInk(m.colors.primary) }}>{t}</span>{rv.locked.includes(t) && <span className="text-good"> ✓</span>}
                </button>
              );
            })}
          </div>
        )}
        {team ? <TeamRetention key={team} client={client} base={base} team={team} control={controls.find(c => c.team === team)!} suggested={suggested} draft={rv.drafts[team] ?? realKeep(base, team)} locked={rv.locked.includes(team)} /> : (
          <FramePanel className="p-5">
            <SectionTitle title="The others are choosing" sub={controls.length ? 'Your franchise has no squad from last season, so it keeps its real picks' : 'You’re watching: their choices stay secret until everyone is done'} />
          </FramePanel>
        )}
        <p className="mt-5 text-sm font-semibold text-fg-2" aria-live="polite">
          {waiting.length ? <>Still choosing: {waiting.map((t, i) => <span key={t}>{i ? ', ' : ''}<TeamCode id={t} colors={teamMeta(base, t).colors} /></span>)}</> : 'Everyone is locked in'}
          {left !== null && ' · anyone not locked in when time runs out keeps their real retentions'}
        </p>
        <ChatPanel client={client} className="mt-5 lg:max-w-[720px]" />
      </main>
      {toast && <div role="alert" className="fixed inset-x-4 bottom-28 z-30 mx-auto max-w-md bg-amber px-4 py-2 text-center font-bold text-black">{toast}</div>}
    </div>
  );
}

function TeamRetention({ client, base, team, control, draft, locked, suggested }: { client: RoomClient; base: SeasonData; team: TeamId; control: Control; draft: PlayerId[]; locked: boolean; suggested?: PlayerId[] }) {
  const sq = squadOf(base, team)!;
  const rules = base.retention!.rules;
  const mega = rules.kind === 'mega';
  const [keep, setKeep] = useState<PlayerId[]>(draft);
  const wide = useWide();
  const open = usePlayerCard();
  const meta = teamMeta(base, team);
  const chk = useMemo(() => checkRetention(base, team, keep), [base, team, keep]);
  const stats = getSeasonModel(base.season).stats;
  const rows = useMemo(() => sq.players.map(p => {
    let line = '';
    try { line = cardFor(base, stats, p.id).headline?.map(s => `${s.value} ${s.label.toLowerCase()}`).join(' · ') ?? 'No IPL record'; } catch { line = ''; }
    return { p, rating: squadRating(base, p), line };
  }), [sq, base, stats]);
  const realSet = useMemo(() => (base.career && suggested) || realKeep(base, team), [base, team, suggested]);

  const set = (next: PlayerId[]) => {
    if (locked) return;
    setKeep(next);
    client.send({ t: 'retain', team, keep: next }, control.memberId);
  };
  // a career's choices turn on how long a player has left
  const age = (id: PlayerId) => (base.career && stats[id]?.age !== undefined ? ` · ${stats[id]!.age}` : '');
  const toggle = (id: PlayerId) => set(keep.includes(id) ? keep.filter(x => x !== id) : [...keep, id]);
  // What the next mega pick would cost, if this player were it.
  const nextCost = (id: PlayerId) => { const c = checkRetention(base, team, [...keep, id]); return { cost: c.costs[c.costs.length - 1]!, ok: !c.errors.length || c.errors.every(e => chk.errors.includes(e)) }; };

  const cols = wide ? 'minmax(0,1.6fr) 56px 40px 88px 52px minmax(0,1.4fr) 132px' : 'minmax(0,1fr) 64px 36px 92px';
  const head = wide ? ['Player', 'Role', 'OS', mega ? 'Salary' : 'Salary', 'Rtg', 'Record before the auction', mega ? 'Retain' : 'Keep'] : ['Player', 'Salary', 'Rtg', mega ? 'Retain' : 'Keep'];

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
      <div className="min-w-0">
        <SectionTitle title={<>Last season’s <span style={{ color: teamInk(meta.colors.primary) }}>{meta.name}</span></>}
          sub={mega ? `Pick your retentions in order: each pick costs its slab${base.rules.rtm ? '; unused retentions become RTM cards' : ''}` : 'Kept players stay on their contract salary; released players go into the auction'} className="mb-3" />
        <div className="mb-3 flex flex-wrap gap-2">
          <Button variant="secondary" disabled={locked} onClick={() => set(realSet)}>{base.career ? 'Scouts’ picks' : 'Real choices'}</Button>
          <Button variant="secondary" disabled={locked} onClick={() => set([])}>Release all</Button>
        </div>
        {mega && keep.length > 0 && (
          <BTable cols={wide ? '36px minmax(0,1fr) 96px 88px' : '24px minmax(0,1fr) 76px 64px'} head={['#', 'Your picks', 'Costs', '']} className="mb-4" label="Your retention picks">
            {chk.keep.map((id, i) => {
              const p = sq.players.find(x => x.id === id)!;
              return (
                <BRow key={id} className="min-h-11 text-[15px]" mine={teamInk(meta.colors.primary)}>
                  <span className="font-bold text-cyan">{i + 1}</span>
                  <button type="button" onClick={() => open(id)} className="min-h-11 truncate text-left font-bold">{p.name}{p.overseas && <span className="text-cyan"> ✈</span>}</button>
                  <span className="tabular font-bold">{money(chk.costs[i]!)}</span>
                  <button type="button" disabled={locked} onClick={() => toggle(id)} className="min-h-11 text-right text-sm font-semibold text-fg-2 hover:text-white disabled:opacity-40">Remove</button>
                </BRow>
              );
            })}
          </BTable>
        )}
        <BTable cols={cols} head={head} label={`${meta.name} squad`}>
          {rows.map(({ p, rating, line }) => {
            const kept = keep.includes(p.id);
            const can = choosable(p);
            const nc = mega && !kept && can ? nextCost(p.id) : null;
            const why = p.real === 'traded' ? `Traded to ${p.to}` : p.real === 'left' ? 'Not in this auction' : null;
            return (
              <BRow key={p.id} className={cx('min-h-12 py-1 text-[15px]', !can && 'opacity-55')} mine={kept ? teamInk(meta.colors.primary) : null}>
                <button type="button" onClick={() => open(p.id)} className="min-h-11 min-w-0 text-left">
                  <span className="block truncate font-bold">{p.name}{!wide && p.overseas && <span className="text-cyan"> ✈</span>}</span>
                  <span className="block truncate text-[13px] font-semibold text-muted">
                    {wide ? (p.status === 'capped' ? 'Capped' : 'Uncapped') : `${ROLE[p.role]}${age(p.id)} · ${p.status === 'capped' ? 'capped' : 'uncapped'}`}{wide && age(p.id)}{!base.career && ` · real: ${wide ? REAL_LABEL[p.real] : REAL_LABEL[p.real].toLowerCase()}`}
                  </span>
                </button>
                {wide && <span className="font-semibold">{ROLE[p.role]}</span>}
                {wide && <span className="font-bold text-cyan">{p.overseas ? '✈' : ''}</span>}
                <span className="tabular font-semibold">{money(p.salaryLakh)}{p.est && <span className="text-muted" title="Estimated: not in our sources">*</span>}</span>
                <span className="tabular font-bold">{rating}</span>
                {wide && <span className="truncate text-[13px] font-semibold text-fg-2">{line}</span>}
                {why ? <span className="text-right text-[13px] font-semibold text-muted">{why}</span> : (
                  <button type="button" aria-pressed={kept} disabled={locked || (!!nc && !nc.ok)} onClick={() => toggle(p.id)}
                    className={cx('min-h-11 border-[1.5px] px-2 text-sm font-bold disabled:opacity-40', kept ? 'border-blue bg-blue text-white' : 'border-frame enabled:hover:bg-[rgb(41_182_255/0.12)]')}>
                    {mega ? (kept ? `#${chk.keep.indexOf(p.id) + 1}` : wide ? `Retain · ${money(nc!.cost)}` : money(nc!.cost)) : kept ? 'Kept' : 'Released'}
                  </button>
                )}
              </BRow>
            );
          })}
        </BTable>
        {rows.some(r => r.p.est) && <p className="mt-2 text-[13px] font-semibold text-muted">* Salary not in our sources: estimated at the minimum price.</p>}
      </div>
      <LivePanel base={base} team={team} chk={chk} locked={locked} onLock={on => client.send({ t: 'lock', team, on }, control.memberId)} />
    </div>
  );
}

function LivePanel({ base, team, chk, locked, onLock }: { base: SeasonData; team: TeamId; chk: ReturnType<typeof checkRetention>; locked: boolean; onLock: (on: boolean) => void }) {
  const sq = squadOf(base, team)!;
  const rules = base.retention!.rules;
  const stat = (label: string, value: string, tone?: string) => (
    <div className="grid gap-0.5"><span className="text-[13px] font-semibold text-fg-2">{label}</span><span className={cx('tabular text-[26px] font-bold leading-none', tone)}>{value}</span></div>
  );
  const limits = rules.kind === 'mega' ? [
    rules.maxRetain != null && `up to ${rules.maxRetain}`,
    rules.maxCapped != null && `${rules.maxCapped} capped`,
    rules.maxCappedIndian != null && `${rules.maxCappedIndian} capped Indians`,
    rules.maxIndian != null && `${rules.maxIndian} Indians`,
    rules.maxOverseas != null && `${rules.maxOverseas} overseas`,
    rules.maxUncapped != null && `${rules.maxUncapped} uncapped`,
  ].filter(Boolean).join(' · ') : '';
  return (
    <>
      <FramePanel className="hidden gap-4 p-5 lg:sticky lg:top-4 lg:grid">
        <SectionTitle title="Your purse" sub={`Cap ${money(sq.capLakh)} less ${money(chk.spentLakh)} kept`} size="md" />
        <div className="grid grid-cols-2 gap-4">
          {stat('Purse', money(chk.purseLakh), chk.purseLakh < 0 ? 'text-amber' : 'text-cyan')}
          {stat('Kept', String(chk.squad))}
          {stat('Slots left', String(chk.slotsLeft))}
          {stat('Overseas left', String(chk.overseasLeft))}
          {base.rules.rtm && rules.kind === 'mega' && stat('RTM cards', `${chk.rtmCards}${chk.rtmUncappedOnly ? ' (uncapped)' : ''}`)}
        </div>
        {limits && <p className="text-[13px] font-semibold text-fg-2">Limits: {limits}</p>}
        <Errors chk={chk} career={!!base.career} />
        <LockButton chk={chk} locked={locked} onLock={onLock} />
      </FramePanel>
      {/* Phones: the same numbers in a bar fixed at the foot of the screen. */}
      <div className="lg:hidden">
        <BottomBar>
          <div className="grid min-w-0 flex-1 grid-cols-3 gap-2 pb-3">
            <MiniStat label="Purse" value={money(chk.purseLakh)} tone={chk.purseLakh < 0 ? 'text-amber' : 'text-cyan'} />
            <MiniStat label="Slots" value={`${chk.slotsLeft}`} />
            <MiniStat label={base.rules.rtm && rules.kind === 'mega' ? 'OS · RTM' : 'Overseas'} value={base.rules.rtm && rules.kind === 'mega' ? `${chk.overseasLeft} · ${chk.rtmCards}` : `${chk.overseasLeft}`} />
            {chk.errors.length > 0 && <p className="col-span-3 truncate text-[13px] font-semibold text-amber">{chk.errors[0]}</p>}
          </div>
          <div className="pb-3"><LockButton chk={chk} locked={locked} onLock={onLock} compact /></div>
        </BottomBar>
      </div>
    </>
  );
}

function MiniStat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return <div className="min-w-0"><div className="text-[12px] font-semibold text-fg-2">{label}</div><div className={cx('tabular truncate text-[20px] font-bold leading-none', tone)}>{value}</div></div>;
}

function Errors({ chk, career }: { chk: ReturnType<typeof checkRetention>; career: boolean }) {
  if (!chk.errors.length) return <p className="text-sm font-semibold text-good">{chk.real && !career ? 'Your real retentions' : 'All within the rules'}</p>;
  return <ul className="grid gap-1 text-sm font-semibold text-amber" aria-live="polite">{chk.errors.map(e => <li key={e}>{e}</li>)}</ul>;
}

function LockButton({ chk, locked, onLock, compact }: { chk: ReturnType<typeof checkRetention>; locked: boolean; onLock: (on: boolean) => void; compact?: boolean }) {
  if (locked) return <Button variant="secondary" className={cx(compact ? 'min-h-12 px-3' : 'min-h-14 text-xl')} onClick={() => onLock(false)}>✓ Locked<span className={compact ? 'sr-only' : ''}> · unlock</span></Button>;
  return <Button variant="primary" className={cx(compact ? 'min-h-12 px-4' : 'min-h-14 text-xl')} disabled={chk.errors.length > 0} onClick={() => onLock(true)}>Lock in</Button>;
}

// ---------- the reveal ----------

export function RevealScreen({ client, controls, base, isHost, onExit, next }: Props) {
  const view = client.view!;
  const final = view.retention?.final as Retentions;
  const after = useMemo(() => applyRetentions(base, final), [base, final]);
  const wide = useWide();
  const mine = controls.map(c => c.team);
  const open = usePlayerCard();
  const humans = new Set(view.members.filter(m => m.team).map(m => m.team!));
  const host = view.members.find(m => m.id === view.hostId);
  const rtm = !!base.rules.rtm && base.retention?.rules.kind === 'mega';
  const cols = wide ? `minmax(0,1.3fr) 56px 104px 56px 56px${rtm ? ' 56px' : ''} minmax(0,2.4fr)` : `minmax(0,1fr) 44px 92px 44px${rtm ? ' 44px' : ''}`;
  const head = wide ? ['Franchise', 'Kept', 'Purse', 'Slots', 'OS', ...(rtm ? ['RTM'] : []), 'Retained'] : ['Team', 'Kept', 'Purse', 'Slots', ...(rtm ? ['RTM'] : [])];

  return (
    <div className="min-h-dvh pb-36">
      <Backdrop />
      <HeaderBar home={<Wordmark onClick={onExit} label="Leave" />} sub={['Indian Premier League', `${seasonYear(base.season)} retentions revealed`]} />
      <main className="mx-auto max-w-[1440px] px-4 pt-6 lg:px-8 lg:pt-8">
        <h1 className="text-[40px] font-bold leading-[0.95] lg:text-[58px]">Retentions are in</h1>
        <p className="copy mt-2 max-w-[64ch] text-base text-fg-2 lg:text-lg">Everyone’s choices, side by side. Released players go into the auction pool{rtm ? '; unused retentions are RTM cards' : ''}.</p>
        <BTable cols={cols} head={head} className="mt-6" label="Retentions by franchise">
          {after.teams.map(t => {
            const os = t.retained.filter(r => r.overseas).length;
            const real = base.teams.find(x => x.id === t.id)!;
            const pick = final[t.id];
            const same = !base.career && (!pick || (pick.length === real.retained.length && real.retained.every(r => pick.includes(r.id))));
            return (
              <BRow key={t.id} className="min-h-12 py-1 text-[15px]" mine={mine.includes(t.id) ? teamInk(t.colors.primary) : null}>
                <span className="min-w-0">
                  <TeamCode id={t.id} colors={t.colors} className="mr-1.5" />
                  {wide && <span className="font-semibold">{t.name}</span>}
                  <span className="block truncate text-[13px] font-semibold text-muted">{humans.has(t.id) ? 'Player' : 'AI'}{same ? ' · as in reality' : ''}</span>
                </span>
                <span className="tabular font-bold">{t.retained.length}</span>
                <span className="tabular font-bold text-cyan">{money(t.purseLakh)}</span>
                <span className="tabular font-semibold">{base.rules.squadMax - t.retained.length}</span>
                {wide && <span className="tabular font-semibold">{base.rules.overseasMax - os}</span>}
                {rtm && <span className="tabular font-semibold">{t.rtmCards ?? 0}</span>}
                {wide && (
                  <span className="text-[13px] font-semibold leading-snug text-fg-2">
                    {t.retained.length ? t.retained.map((r, i) => <span key={r.id}>{i ? ', ' : ''}<button type="button" className="hover:underline" onClick={() => open(r.id)}>{r.name}</button></span>) : 'Nobody'}
                  </span>
                )}
              </BRow>
            );
          })}
        </BTable>
        {!wide && (
          <div className="mt-5 grid gap-3">
            {after.teams.map(t => (
              <p key={t.id} className="text-sm font-semibold text-fg-2"><TeamCode id={t.id} colors={t.colors} />: {t.retained.map(r => r.name).join(', ') || 'nobody'}</p>
            ))}
          </div>
        )}
        <p className="mt-4 text-sm font-semibold text-fg-2">{after.pool.length} players in the auction{!base.career && after.fresh?.length ? `, ${after.fresh.length} of them released here but kept in reality` : ''}.</p>
        <ChatPanel client={client} className="mt-5 lg:max-w-[720px]" />
      </main>
      <BottomBar>
        <span className="mr-auto min-w-0 truncate text-sm font-semibold text-fg-2">{isHost ? 'Ready when you are' : `Waiting for ${host?.name ?? 'the host'} to start`}</span>
        {isHost && <Button variant="primary" className="min-h-14 flex-none !px-6 text-xl lg:!px-10 lg:text-2xl" onClick={() => client.send({ t: 'begin' })}>{next ?? 'Start lot 1'}</Button>}
      </BottomBar>
    </div>
  );
}
