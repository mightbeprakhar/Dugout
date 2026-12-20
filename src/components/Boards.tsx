'use client';
// The franchises' purses and slots, and the tabs for your squad, the lots coming up and the hammer log.

import { useMemo, useState } from 'react';
import { player } from '../engine/auction';
import { personalityOf } from '../engine/personality';
import type { PlayerId, Role, SeasonData, TeamId } from '../engine/types';
import { money, ROLE_LABEL, setLabel } from '../lib/format';
import { squadOf, summaries, teamMeta } from '../lib/squads';
import type { Member, PublicAuction, PublicLot } from '../room/protocol';
import { TeamDot, cx } from './ui';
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

export function TeamBoard({ data, auction, lot, members, mine, passed, onPick, picked }: BoardProps) {
  const rows = useMemo(() => summaries(data, auction), [data, auction]);
  const maxPurse = Math.max(...data.teams.map(t => t.purseLakh));
  return (
    <div className="no-scrollbar -mx-4 flex snap-x gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:grid lg:gap-1 lg:overflow-visible lg:px-0" role="list" aria-label="Franchises">
      {rows.map(r => {
        const t = teamMeta(data, r.id);
        const owner = members.find(m => m.team === r.id);
        const leading = lot?.status === 'open' && lot.leader === r.id;
        const me = mine.includes(r.id);
        return (
          <button
            key={r.id}
            role="listitem"
            onClick={() => onPick?.(r.id)}
            className={cx(
              'relative min-w-[150px] flex-none snap-start overflow-hidden rounded-2xl border px-3 py-2 text-left transition-colors lg:min-w-0',
              leading ? 'border-transparent' : 'border-line',
              picked === r.id ? 'bg-hall-3' : 'bg-hall-2/60 hover:bg-hall-3/70',
            )}
            style={leading ? { boxShadow: `inset 0 0 0 2px ${t.colors.primary}, 0 0 28px -8px ${t.colors.primary}` } : undefined}
            aria-label={`${t.name}: ${money(r.purseLakh)} left, ${r.slotsLeft} slots`}
          >
            {leading && <span aria-hidden="true" className="absolute inset-0" style={{ background: `linear-gradient(90deg, ${t.colors.primary}38, transparent 70%)` }} />}
            <span className="relative flex items-center gap-2">
              <span className="font-display grid size-8 flex-none place-items-center rounded-full text-[13px] font-extrabold" style={{ background: t.colors.primary, color: t.colors.onPrimary }}>{t.id}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-semibold leading-tight">
                  {owner ? owner.name : <span title={personalityOf(t.id).blurb}>AI <span className="font-normal text-mute">· {personalityOf(t.id).label}</span></span>}
                  {me && owner?.name !== 'You' && <span className="text-brass"> · you</span>}
                  {owner && !owner.online && <span className="text-mute"> · offline</span>}
                  {owner?.autoPass && <span className="text-[#ff9aa9]" title={owner.autoPass === 'away' ? 'No bid or pass for a while, so passing on every lot until they act' : 'Passing on lots except starred players and roles the team still needs'}> · {owner.autoPass === 'away' ? 'away, auto-pass' : 'auto-pass'}</span>}
                  {passed.includes(r.id) && lot?.status === 'open' && <span className="text-mute"> · out</span>}
                </span>
                <span className="block text-[11px] text-mute">{r.slotsLeft} slots · {r.overseasLeft} overseas</span>
              </span>
              <span className="font-display tabular flex-none text-lg font-bold">{money(r.purseLakh)}</span>
            </span>
            <span className="relative mt-1.5 block h-1 overflow-hidden rounded-full bg-white/8">
              <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${(r.purseLakh / maxPurse) * 100}%`, background: t.colors.primary }} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

const ROLES: Role[] = ['WK', 'BAT', 'AR', 'PACE', 'SPIN'];
const ROLE_COLOR: Record<Role, string> = { WK: '#9fe3c4', BAT: '#f2b544', AR: '#ff9aa9', PACE: '#7cb7ff', SPIN: '#c7a6ff' };

type Tab = 'squad' | 'next' | 'log';

export function InfoTabs({ data, auction, focus, setFocus, mine, stars }: { data: SeasonData; auction: PublicAuction; focus: TeamId; setFocus: (t: TeamId) => void; mine: TeamId[]; stars?: Stars }) {
  const [tab, setTab] = useState<Tab>('squad');
  const tabs: [Tab, string][] = [['squad', mine.includes(focus) || !mine.length ? 'Squad' : `${focus} squad`], ['next', 'Up next'], ['log', 'Hammer log']];
  return (
    <div className="rounded-[24px] border border-line bg-hall-2/55 backdrop-blur-md">
      <div className="flex gap-1 border-b border-line p-1.5" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={cx('min-h-10 flex-1 rounded-xl px-3 text-sm font-semibold transition-colors', tab === k ? 'bg-hall-3 text-chalk' : 'text-mute hover:text-chalk')}>
            {label}
          </button>
        ))}
      </div>
      <div className="scroll-thin max-h-[420px] overflow-y-auto p-3 lg:max-h-[calc(100dvh-420px)] lg:min-h-[280px]">
        {tab === 'squad' && <SquadView data={data} auction={auction} team={focus} mine={mine} setFocus={setFocus} />}
        {tab === 'next' && <UpNext data={data} auction={auction} stars={stars} />}
        {tab === 'log' && <HammerLog data={data} auction={auction} />}
      </div>
    </div>
  );
}

function SquadView({ data, auction, team, mine, setFocus }: { data: SeasonData; auction: PublicAuction; team: TeamId; mine: TeamId[]; setFocus: (t: TeamId) => void }) {
  const squad = squadOf(data, auction, team);
  const t = teamMeta(data, team);
  const counts = ROLES.map(r => [r, squad.filter(p => p.role === r).length] as const);
  const bought = squad.filter(p => p.priceLakh !== null);
  return (
    <div className="grid gap-3">
      {mine.length > 1 && (
        <div className="flex gap-1.5">
          {mine.map(id => {
            const m = teamMeta(data, id);
            return (
              <button key={id} onClick={() => setFocus(id)} className="min-h-9 rounded-lg px-3 text-sm font-bold" style={id === team ? { background: m.colors.primary, color: m.colors.onPrimary } : { background: 'var(--color-hall-3)' }}>{id}</button>
            );
          })}
        </div>
      )}
      <div className="flex items-baseline justify-between">
        <span className="font-semibold">{t.name}</span>
        <span className="tabular text-sm text-mute">{squad.length}/{data.rules.squadMax} · {squad.filter(p => p.overseas).length}/{data.rules.overseasMax} overseas</span>
      </div>
      <div className="flex h-7 overflow-hidden rounded-lg text-[11px] font-bold text-hall" aria-label="Role balance">
        {counts.filter(([, n]) => n).map(([r, n]) => (
          <span key={r} className="grid place-items-center" style={{ flex: n, background: ROLE_COLOR[r] }} title={`${ROLE_LABEL[r]}: ${n}`}>{r} {n}</span>
        ))}
      </div>
      {bought.length > 0 && (
        <div>
          <div className="mb-1 text-xs text-mute">Bought tonight</div>
          {bought.map(p => <Row key={p.playerId} id={p.playerId} name={p.name} role={p.role} overseas={p.overseas} right={money(p.priceLakh)} highlight />)}
        </div>
      )}
      <div>
        <div className="mb-1 text-xs text-mute">Retained</div>
        {squad.filter(p => p.priceLakh === null).map(p => <Row key={p.playerId} id={p.playerId} name={p.name} role={p.role} overseas={p.overseas} right="" />)}
      </div>
    </div>
  );
}

const ROW = 'grid w-full items-center gap-2 border-b border-line py-1.5 text-left text-sm last:border-0 min-h-10 rounded-sm hover:bg-hall-3/60 focus-visible:bg-hall-3/60';

function Row({ id, name, role, overseas, right, highlight }: { id: PlayerId; name: string; role: Role; overseas: boolean; right: string; highlight?: boolean }) {
  const open = usePlayerCard();
  return (
    <button type="button" onClick={() => open(id)} aria-label={`${name}: full card`} className={cx(ROW, 'grid-cols-[38px_minmax(0,1fr)_auto]')}>
      <span className="rounded-md px-1 py-0.5 text-center text-[10px] font-bold text-hall" style={{ background: ROLE_COLOR[role] }}>{role}</span>
      <span className={cx('truncate', highlight && 'font-semibold')}>{name}{overseas && <span className="text-[#ff9aa9]"> ✈</span>}</span>
      <span className="tabular text-mute">{right}</span>
    </button>
  );
}

function UpNext({ data, auction, stars }: { data: SeasonData; auction: PublicAuction; stars?: Stars }) {
  const upcoming = auction.order.slice(auction.cursor + 1, auction.cursor + 25).map(id => player(data, id));
  if (!upcoming.length) return <p className="text-sm text-mute">This is the last lot{auction.round === 1 ? ' before the accelerated round' : ''}.</p>;
  let lastSet = '';
  return (
    <div>
      {upcoming.map(p => {
        const head = p.set !== lastSet && auction.round === 1;
        lastSet = p.set;
        return (
          <div key={p.id}>
            {head && <div className="mb-1 mt-2 text-xs text-mute first:mt-0">{setLabel(p.set)}</div>}
            {stars ? (
              <div className="flex items-center gap-1">
                <div className="min-w-0 flex-1"><Row id={p.id} name={p.name} role={p.role} overseas={p.overseas} right={money(p.basePriceLakh)} /></div>
                <button type="button" onClick={() => stars.toggle(p.id)} aria-pressed={stars.has(p.id)} aria-label={`${stars.has(p.id) ? 'Unstar' : 'Star'} ${p.name}`}
                  title="Starred players are never auto-passed"
                  className={cx('grid size-10 flex-none place-items-center rounded-lg text-lg leading-none hover:bg-hall-3', stars.has(p.id) ? 'text-brass' : 'text-mute')}>
                  {stars.has(p.id) ? '★' : '☆'}
                </button>
              </div>
            ) : <Row id={p.id} name={p.name} role={p.role} overseas={p.overseas} right={money(p.basePriceLakh)} />}
          </div>
        );
      })}
    </div>
  );
}

function HammerLog({ data, auction }: { data: SeasonData; auction: PublicAuction }) {
  const open = usePlayerCard();
  const entries = auction.log.slice(-60).reverse();
  if (!entries.length) return <p className="text-sm text-mute">Every hammer lands here, newest first.</p>;
  return (
    <div>
      {entries.map((e, i) => {
        const p = player(data, e.playerId);
        const t = e.kind === 'sold' ? teamMeta(data, e.team) : null;
        return (
          <button type="button" onClick={() => open(e.playerId)} aria-label={`${p.name}: full card`} key={`${e.playerId}-${e.round}-${i}`} className={cx(ROW, 'grid-cols-[auto_minmax(0,1fr)_auto]')}>
            {t ? <TeamDot color={t.colors.primary} /> : <TeamDot color="#ffffff22" />}
            <span className="truncate">{p.name} <span className="text-mute">{t ? `to ${t.id}` : 'unsold'}</span></span>
            <span className="tabular text-mute">{e.kind === 'sold' ? money(e.priceLakh) : ''}</span>
          </button>
        );
      })}
    </div>
  );
}
