'use client';
// The broadcast tables around the lot: the purse board, the bidding war, your squad's role counts,
// and the tabs for Up next, squads and the hammer log.

import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { player, ROLE_MIN } from '../engine/auction';
import { personalityOf } from '../engine/personality';
import type { PlayerId, Role, SeasonData, TeamId } from '../engine/types';
import { money, ROLE_LABEL, setLabel } from '../lib/format';
import { SlideFill } from './Motion';
import { firstSeason, keptPhrase } from '../lib/kept';
import { squadOf, summaries, teamCity, teamMeta, type TeamSummary } from '../lib/squads';
import { teamInk } from '../lib/teamInk';
import { blockedRuns, runSummary } from '../lib/bidding';
import type { Member, PublicAuction, PublicLot } from '../room/protocol';
import { BRow, BTable, SectionTitle, cx } from './ui';
import { usePlayerCard } from './PlayerSheet';
import type { Stars } from '../client/useStars';

interface BoardProps {
  data: SeasonData;
  auction: PublicAuction;
  lot: PublicLot | null;
  members: Member[];
  mine: TeamId[];
  passed: TeamId[];
  onPick?: (t: TeamId) => void;
  picked?: TeamId | null;
}

const ROLES: Role[] = ['WK', 'BAT', 'AR', 'PACE', 'SPIN'];
const ROLE_BRIEF: Record<Role, string> = { BAT: 'Batter', WK: 'Keeper', AR: 'All-rounder', PACE: 'Pace', SPIN: 'Spin' };

/** Who runs a franchise, in a few words: a player's name, "You", or the AI's strategy. */
function tagFor(id: TeamId, members: Member[], mine: TeamId[]) {
  const owner = members.find(m => m.team === id);
  if (owner?.standIn) return { tag: `AI for ${mine.includes(id) && mine.length === 1 ? 'you' : owner.name}`, owner };
  if (owner) return { tag: mine.includes(id) && mine.length === 1 ? 'You' : owner.name, owner };
  return { tag: `AI · ${personalityOf(id).label}`, owner: null };
}

function statusOf(id: TeamId, owner: Member | null, passed: TeamId[], lot: PublicLot | null) {
  const s: string[] = [];
  if (owner && !owner.online) s.push('offline');
  if (owner?.autoPass) s.push(owner.autoPass === 'away' ? 'away · auto-pass' : 'auto-pass');
  if (passed.includes(id) && lot?.status === 'open') s.push('out');
  return s;
}

/** Laptop: the full purse board, ten 56px rows (44px in a narrow column). `bare` leaves out the title, inside a tab. */
export function PurseBoard({ data, auction, lot, members, mine, passed, onPick, picked, compact, bare }: BoardProps & { compact?: boolean; bare?: boolean }) {
  const rows = useMemo(() => summaries(data, auction), [data, auction]);
  return (
    <section aria-label="Purse board">
      {!bare && <SectionTitle title="Purse board" sub={compact ? undefined : `Live · ${data.teams.length} franchises`} className="mb-2.5" />}
      <BTable cols={compact ? '46px minmax(0,1fr) 76px' : '58px minmax(0,1fr) 92px'} head={['Team', 'Slots', 'Purse']}>
        {rows.map(r => <PurseRow key={r.id} r={r} data={data} lot={lot} members={members} mine={mine} passed={passed} onPick={onPick} picked={picked} tall compact={compact} />)}
      </BTable>
    </section>
  );
}

function PurseRow({ r, data, lot, members, mine, passed, onPick, picked, tall, compact }: Omit<BoardProps, 'auction'> & { r: TeamSummary; tall?: boolean; compact?: boolean }) {
  const t = teamMeta(data, r.id);
  const leading = (lot?.status === 'open' || lot?.status === 'rtm') && lot.leader === r.id;
  const me = mine.includes(r.id);
  const ink = teamInk(t.colors.primary);
  const { tag, owner } = tagFor(r.id, members, mine);
  const status = statusOf(r.id, owner, passed, lot);
  const slots = `${r.slotsLeft} slots · ${r.overseasLeft} OS`;
  return (
    <BRow
      fill={leading ? t.colors : null}
      paint={leading && <SlideFill id={tall ? 'purse-lead' : 'purse-lead-phone'} colors={t.colors} />}
      mine={me ? ink : null}
      onClick={onPick ? () => onPick(r.id) : undefined}
      pressed={picked === r.id}
      label={`${t.name}${me ? ' (yours)' : ''}: ${money(r.purseLakh)} left, ${r.slotsLeft} slots, ${r.overseasLeft} overseas${leading ? ', leading' : ''}`}
      className={cx(compact ? 'h-11 !gap-x-1.5 !px-2' : tall ? 'h-14' : 'h-11', picked === r.id && !leading && 'bg-[rgb(36_54_130/0.85)]')}
    >
      <span className={cx('font-bold', compact ? 'text-[17px]' : tall ? 'text-xl' : 'text-base')} style={leading ? undefined : { color: ink }}>{t.id}</span>
      {tall ? (
        <span className="flex min-w-0 flex-col leading-[1.15]">
          <span className={cx('truncate font-semibold', compact ? 'text-xs tracking-normal' : tag.length > 17 ? 'text-[13px]' : 'text-[15px]')} style={leading ? undefined : { color: me ? ink : '#fff' }} title={owner ? undefined : personalityOf(r.id).blurb}>{compact ? tag.replace(/^AI · /, '') : tag}</span>
          <span className={cx('truncate font-semibold', compact ? 'text-xs' : 'text-[13px]', !leading && 'text-muted')}>{slots}{status.length > 0 && ` · ${status.join(' · ')}`}</span>
        </span>
      ) : (
        <span className={cx('truncate text-[13px] font-semibold', !leading && (me ? '' : 'text-muted'))} style={me && !leading ? { color: ink } : undefined}>
          {me ? `You · ${r.slotsLeft} slots` : slots}{status.length > 0 && ` · ${status[status.length - 1]}`}
        </span>
      )}
      <span className={cx('whitespace-nowrap text-right font-bold', compact ? 'text-[16px]' : tall ? 'text-xl' : 'text-[17px]')}>{money(r.purseLakh)}</span>
    </BRow>
  );
}

/** Phone: your team and the two most relevant others (the leader, then the last other bidder), with all ten a tap away. */
export function PursePhone(props: BoardProps) {
  const { data, auction, lot, mine } = props;
  const [all, setAll] = useState(false);
  const rows = useMemo(() => summaries(data, auction), [data, auction]);
  const pickIds = useMemo(() => {
    const ids: TeamId[] = [...mine];
    const want = (id: TeamId | null | undefined) => { if (id && !ids.includes(id)) ids.push(id); };
    want(lot?.leader);
    for (const b of (lot?.bids ?? []).slice().reverse()) { if (ids.length >= mine.length + 2) break; want(b.team); }
    for (const r of rows.slice().sort((a, b) => b.purseLakh - a.purseLakh)) { if (ids.length >= Math.max(3, mine.length + 2)) break; want(r.id); }
    return ids;
  }, [mine, lot?.leader, lot?.bids, rows]);
  const shown = all ? rows : pickIds.map(id => rows.find(r => r.id === id)!).filter(Boolean);
  return (
    <section aria-label="Purses">
      <BTable cols="56px minmax(0,1fr) 92px" head={['Team', 'Slots', 'Purse']}>
        {shown.map(r => <PurseRow key={r.id} r={r} {...props} />)}
        <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className="brow h-11 w-full !grid-cols-1 text-center text-[13px] font-bold text-cyan">
          {all ? 'Show fewer' : `All ${data.teams.length} franchises ▾`}
        </button>
      </BTable>
    </section>
  );
}

/** Every bid on this lot, newest first, the latest in the bidder's colour. */
export function BiddingWar({ data, lot, rows, title, compact }: { data: SeasonData; lot: PublicLot | null; rows: number; title?: boolean; compact?: boolean }) {
  const bids = (lot?.bids ?? []).slice().reverse();
  const shown = bids.slice(0, rows);
  const tall = rows > 3 && !compact;
  return (
    <section aria-label="Bidding war">
      {title && <SectionTitle title="Bidding war" sub={`${compact ? '' : 'This lot · '}${bids.length} bid${bids.length === 1 ? '' : 's'}`} className="mb-2.5" />}
      <BTable cols={tall ? '60px minmax(0,1fr) 96px' : compact ? '46px minmax(0,1fr) 84px' : '56px minmax(0,1fr) 92px'} head={['Team', title ? '' : 'Bidding war', 'Bid']}>
        {shown.map((b, i) => {
          const t = teamMeta(data, b.team);
          return (
            <BRow key={`${b.team}-${b.amountLakh}`} fill={i === 0 ? t.colors : null} className={tall ? 'h-10' : 'h-[34px]'}>
              <span className={cx('font-bold', tall ? 'text-lg' : 'text-base')} style={i === 0 ? undefined : { color: teamInk(t.colors.primary) }}>{t.id}</span>
              <span className={cx('truncate font-semibold', tall ? 'text-sm' : 'text-[13px]', i > 0 && 'text-muted')}>{teamCity(t)}</span>
              <span className={cx('whitespace-nowrap text-right font-bold', tall ? 'text-[19px]' : 'text-[17px]')}>{money(b.amountLakh)}</span>
            </BRow>
          );
        })}
        {shown.length === 0 && (
          <BRow className={cx('!grid-cols-1 text-muted', tall ? 'h-10 text-sm' : 'h-[34px] text-[13px]')}>{lot?.status === 'unsold' ? 'No bids. Unsold.' : 'No bids yet'}</BRow>
        )}
        {Array.from({ length: Math.max(0, rows - Math.max(1, shown.length)) }, (_, i) => <BRow key={`pad${i}`} className={tall ? 'h-10' : 'h-[34px]'}><span aria-hidden="true" /></BRow>)}
      </BTable>
    </section>
  );
}

/** One row: purse and slots, then how many of each role, the thin ones (below the minimum) in amber. */
export function SquadTable({ data, auction, team, mine }: { data: SeasonData; auction: PublicAuction; team: TeamId; mine: boolean }) {
  const squad = squadOf(data, auction, team);
  const purse = auction.teams[team]?.purseLakh ?? teamMeta(data, team).purseLakh;
  const slots = data.rules.squadMax - squad.length;
  const os = data.rules.overseasMax - squad.filter(p => p.overseas).length;
  const full = slots <= 0;
  return (
    <div className="btable" role="table" aria-label={`${mine ? 'Your squad' : 'Squad'}: ${team}`} style={{ ['--cols' as string]: 'minmax(0,2.5fr) repeat(5,minmax(0,1fr))' }}>
      <div role="row" className="bhead !px-3"><span role="columnheader" className="truncate">{mine ? 'Your squad' : 'Squad'} · {team}</span>{ROLES.map(r => <span role="columnheader" key={r}>{r}</span>)}</div>
      <div role="row" className="brow !px-3 py-1.5">
        <span role="cell" className="truncate whitespace-nowrap text-[15px] font-semibold text-fg-2">{money(purse)} · <span className={cx(slots <= 1 && 'text-amber')}>{slots} slots</span> · <span className={cx(os <= 1 && 'text-amber')} title={`${os} overseas slot${os === 1 ? '' : 's'} left`}>{os} OS</span></span>
        {ROLES.map(r => {
          const n = squad.filter(p => p.role === r).length;
          const thin = !full && n < ROLE_MIN[r];
          return <span role="cell" key={r} className={cx('text-[22px] font-bold', thin && 'text-amber')} title={thin ? `${ROLE_LABEL[r]}: ${n}, below ${ROLE_MIN[r]}` : `${ROLE_LABEL[r]}: ${n}`}>{n}</span>;
        })}
      </div>
    </div>
  );
}

type Tab = 'next' | 'squad' | 'log' | 'purse' | 'war' | 'chat';

export function InfoTabs({ data, auction, focus, setFocus, mine, stars, className, scrollClass, compact, extra = [], chat }: { data: SeasonData; auction: PublicAuction; focus: TeamId; setFocus: (t: TeamId) => void; mine: TeamId[]; stars?: Stars; className?: string; scrollClass?: string; compact?: boolean; extra?: [Tab, string, ReactNode][]; chat?: { panel: ReactNode; latest: number; unread: (seen: number) => number } }) {
  const [tab, setTab] = useState<Tab>(extra[0]?.[0] ?? 'next');
  const tabs: [Tab, string][] = [...extra.map(([k, label]) => [k, label] as [Tab, string]), ['next', 'Up next'], ['squad', mine.includes(focus) || !mine.length ? 'Squad' : compact ? focus : `${focus} squad`], ['log', compact || chat ? 'Log' : 'Hammer log'], ...(chat ? [['chat', 'Chat'] as [Tab, string]] : [])];
  const tight = compact && tabs.length > 5;
  // Messages since the chat tab was last open.
  const [seen, setSeen] = useState(chat?.latest ?? 0);
  useEffect(() => { if (tab === 'chat') setSeen(chat?.latest ?? 0); }, [tab, chat?.latest]);
  const unread = tab === 'chat' ? 0 : chat?.unread(seen) ?? 0;
  return (
    <section className={className} aria-label="Up next, squads and hammer log">
      <div className={cx('mb-2 flex', compact || chat ? cx('justify-between', tight ? 'gap-1' : 'gap-2') : 'gap-4')} role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cx('min-h-11 border-b-2 font-bold leading-none transition-colors', tight ? 'whitespace-nowrap text-[15px]' : compact || chat ? 'text-[17px]' : 'text-[20px] lg:text-[22px]', tab === k ? 'border-cyan text-white' : 'border-transparent text-muted hover:text-white')}>
            {label}{k === 'chat' && unread > 0 && <span className="ml-1 bg-blue px-1 text-[13px]" aria-label={`${unread} new`}>{unread > 9 ? '9+' : unread}</span>}
          </button>
        ))}
      </div>
      {tab === 'chat' && <div role="tabpanel">{chat?.panel}</div>}
      <div className={cx('scroll-thin overflow-y-auto', scrollClass, tab === 'chat' && 'hidden')} role="tabpanel">
        {extra.find(([k]) => k === tab)?.[2]}
        {tab === 'squad' && <SquadView data={data} auction={auction} team={focus} mine={mine} setFocus={setFocus} />}
        {tab === 'next' && <UpNext data={data} auction={auction} stars={stars} />}
        {tab === 'log' && <HammerLog data={data} auction={auction} mine={mine} />}
      </div>
    </section>
  );
}

function SquadView({ data, auction, team, mine, setFocus }: { data: SeasonData; auction: PublicAuction; team: TeamId; mine: TeamId[]; setFocus: (t: TeamId) => void }) {
  const squad = squadOf(data, auction, team);
  const t = teamMeta(data, team);
  const bought = squad.filter(p => p.priceLakh !== null);
  const kept = squad.filter(p => p.priceLakh === null);
  return (
    <div className="grid gap-3">
      {mine.length > 1 && (
        <div className="flex gap-1.5">
          {mine.map(id => {
            const m = teamMeta(data, id);
            return (
              <button key={id} onClick={() => setFocus(id)} aria-pressed={id === team} className={cx('min-h-11 border-[1.5px] px-3 text-base font-bold', id === team ? 'border-cyan bg-[rgb(41_182_255/0.14)]' : 'border-frame')} style={{ color: teamInk(m.colors.primary) }}>{id}</button>
            );
          })}
        </div>
      )}
      <div className="flex items-baseline justify-between gap-2 text-[15px]">
        <span className="truncate font-bold" style={{ color: teamInk(t.colors.primary) }}>{t.name}</span>
        <span className="flex-none text-sm text-muted"><span className={cx(data.rules.squadMax - squad.length <= 1 && 'font-bold text-amber')}>{squad.length}/{data.rules.squadMax}</span> · <span className={cx(data.rules.overseasMax - squad.filter(p => p.overseas).length <= 1 && 'font-bold text-amber')}>{squad.filter(p => p.overseas).length}/{data.rules.overseasMax} OS</span></span>
      </div>
      <SquadTable data={data} auction={auction} team={team} mine={mine.includes(team)} />
      {bought.length > 0 && (
        <BTable cols="minmax(0,1fr) 84px 76px" head={['Bought tonight', 'Role', 'Price']}>
          {bought.map(p => <PlayerRow key={p.playerId} id={p.playerId} name={p.name} role={p.role} overseas={p.overseas} right={money(p.priceLakh)} />)}
        </BTable>
      )}
      <BTable cols="minmax(0,1fr) 84px" head={[firstSeason(data.season, team) ? 'Signed before the auction' : 'Retained', 'Role']}>
        {kept.map(p => <PlayerRow key={p.playerId} id={p.playerId} name={p.name} role={p.role} overseas={p.overseas} />)}
        {kept.length === 0 && <BRow className="h-10 !grid-cols-1 text-sm text-muted">Nobody {keptPhrase(data.season, team)}</BRow>}
      </BTable>
    </div>
  );
}

function PlayerRow({ id, name, role, overseas, right }: { id: PlayerId; name: string; role: Role; overseas: boolean; right?: string }) {
  const open = usePlayerCard();
  return (
    <BRow onClick={() => open(id)} label={`${name}: full card`} className="min-h-10 text-[15px]">
      <span className="truncate font-semibold">{name}{overseas && <span className="text-cyan"> ✈</span>}</span>
      <span className={cx('text-[13px] text-muted', !right && 'text-right')}>{ROLE_BRIEF[role]}</span>
      {right !== undefined && <span className="whitespace-nowrap text-right font-bold">{right}</span>}
    </BRow>
  );
}

function UpNext({ data, auction, stars }: { data: SeasonData; auction: PublicAuction; stars?: Stars }) {
  const open = usePlayerCard();
  const upcoming = auction.order.slice(auction.cursor + 1, auction.cursor + 25).map(id => player(data, id));
  if (!upcoming.length) return <p className="copy text-sm text-muted">This is the last lot{auction.round === 1 ? ' before the accelerated round' : ''}.</p>;
  let lastSet = player(data, auction.order[auction.cursor] ?? upcoming[0]!.id).set;
  return (
    <div className="btable" style={{ ['--cols' as string]: stars ? 'minmax(0,1fr) 44px' : 'minmax(0,1fr)' }}>
      {upcoming.map(p => {
        const head = p.set !== lastSet && auction.round === 1;
        lastSet = p.set;
        return (
          <div key={p.id}>
            {head && <div className="bhead">{setLabel(p.set)}</div>}
            <div className="brow !pr-1">
              <button type="button" onClick={() => open(p.id)} aria-label={`${p.name}: full card`} className="min-w-0 py-2 text-left">
                <span className="block truncate text-[17px] font-bold leading-tight lg:text-[19px]">{p.name}</span>
                <span className="block truncate text-[13px] font-semibold text-muted">{p.country} · {ROLE_BRIEF[p.role]} · Base {money(p.basePriceLakh)}</span>
              </button>
              {stars && (
                <button type="button" onClick={() => stars.toggle(p.id)} aria-pressed={stars.has(p.id)} aria-label={`${stars.has(p.id) ? 'Unstar' : 'Star'} ${p.name}`}
                  title="Starred players are never auto-passed"
                  className={cx('grid size-11 place-items-center text-xl leading-none hover:text-white', stars.has(p.id) ? 'text-amber' : 'text-muted')}>
                  {stars.has(p.id) ? '★' : '☆'}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function HammerLog({ data, auction, mine }: { data: SeasonData; auction: PublicAuction; mine: TeamId[] }) {
  const open = usePlayerCard();
  const from = Math.max(0, auction.log.length - 60);
  const entries = auction.log.slice(from).reverse();
  // Runs of lots a franchise here couldn't bid on: one summary line above the newest of each run.
  const summaries = useMemo(() => {
    const at = new Map<number, string[]>();
    for (const team of mine) {
      for (const run of blockedRuns(data, auction, team)) {
        const newest = run.entries[run.entries.length - 1]!;
        if (newest < from) continue;
        at.set(newest, [...(at.get(newest) ?? []), runSummary(data, auction, run, mine.length > 1 ? `${team}: ` : '')]);
      }
    }
    return at;
  }, [data, auction, mine, from]);
  if (!entries.length) return <p className="copy text-sm text-muted">Every hammer lands here, newest first.</p>;
  return (
    <BTable cols="52px minmax(0,1fr) 76px">
      {entries.map((e, k) => {
        const i = auction.log.length - 1 - k;
        const p = player(data, e.playerId);
        const t = e.kind === 'sold' ? teamMeta(data, e.team) : null;
        const notes = summaries.get(i);
        return (
          <Fragment key={`${e.playerId}-${e.round}-${i}`}>
          {notes?.map(n => (
            <div key={n} className="brow !bg-[rgb(232_181_58/0.12)] py-1.5 text-[13px] font-semibold leading-snug text-amber lg:text-sm" style={{ gridTemplateColumns: 'minmax(0,1fr)' }}><span className="copy">{n}</span></div>
          ))}
          <BRow onClick={() => open(e.playerId)} label={`${p.name}: full card`} className="min-h-10 text-[15px]">
            <span className="font-bold" style={t ? { color: teamInk(t.colors.primary) } : undefined}>{t ? t.id : '—'}</span>
            <span className="truncate font-semibold">{p.name}</span>
            <span className={cx('whitespace-nowrap text-right font-bold', !t && 'text-[13px] text-muted')}>{e.kind === 'sold' ? money(e.priceLakh) : 'Unsold'}</span>
          </BRow>
          </Fragment>
        );
      })}
    </BTable>
  );
}
