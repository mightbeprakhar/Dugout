'use client';
// A career year on screen after its auction: the squad, the season, and the look back on it.

import { useState } from 'react';
import { LAST_REAL, capOf, teamOf } from '../../career/rules';
import { squadOf } from '../../career/career';
import { careerCard } from '../../career/card';
import type { Career, CareerSeason, MatchLine } from '../../career/types';
import { getSeasonModel } from '../../data/load';
import type { PlayerId, SeasonData } from '../../engine/types';
import { money } from '../../lib/format';
import { teamFill } from '../../lib/teamInk';
import { GeneratedTag, usePlayerCard } from '../PlayerSheet';
import { ShareSquad } from '../ShareSquad';
import { BRow, BTable, FramePanel, SectionTitle, cx } from '../ui';
import { inkOf } from './parts';

const ROLE: Record<string, string> = { BAT: 'Bat', WK: 'WK', AR: 'AR', PACE: 'Pace', SPIN: 'Spin' };

/** A player's name that opens his card, when he's still in the career. */
function Name({ c, id, name, className }: { c: Career; id: PlayerId; name: string; className?: string }) {
  const open = usePlayerCard();
  if (!c.players[id]) return <span className={cx('truncate', className)}>{name}</span>;
  return <button type="button" onClick={() => open(id)} className={cx('min-h-11 max-w-full truncate text-left hover:underline', className)}>{name}</button>;
}

// ---------- after the auction ----------

/** `data`: this year as a season, with everyone's squads (rosterSeason). */
export function SquadStage({ c, data }: { c: Career; data: SeasonData }) {
  const [pick, setPick] = useState(c.club);
  const team = teamOf(c, pick), squad = squadOf(c, pick);
  const late = new Set((c.late ?? []).filter(x => x.club === pick).map(x => x.id));
  const total = squad.reduce((a, p) => a + c.players[p.playerId]!.pay, 0);
  return (
    <>
      <h1 className="mt-6 text-[36px] font-bold leading-[0.95] lg:text-[54px]">Your squad for {c.year}</h1>
      <ShareSquad key={pick} card={careerCard(c, data, getSeasonModel(data.season).stats, pick)} own={pick === c.club} className="mt-4 w-full sm:w-auto" />
      <div className="mt-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Franchise">
        {c.teams.map(t => (
          <button key={t.club} role="tab" aria-selected={t.club === pick} onClick={() => setPick(t.club)}
            className={cx('min-h-11 min-w-14 border-[1.5px] px-2.5 font-bold', t.club === pick ? 'border-cyan bg-[rgb(41_182_255/0.15)]' : 'border-frame')} style={{ color: inkOf(c, t.id) }}>{t.id}</button>
        ))}
      </div>
      <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <BTable cols="minmax(0,1fr) 44px 40px 84px" head={[team.name, 'Role', 'Rtg', 'Cost']} label={`${team.name} squad`}>
          {squad.map(p => (
            <BRow key={p.playerId} className="min-h-11 text-[15px]">
              <span className="flex min-w-0 items-center gap-2">
                <Name c={c} id={p.playerId} name={p.name} className="font-bold" />
                {p.overseas && <span className="flex-none text-cyan">✈</span>}
                {c.players[p.playerId]!.gen && <GeneratedTag className="hidden flex-none sm:inline-block" />}
                {late.has(p.playerId) && <span className="hidden flex-none text-[13px] font-semibold text-muted sm:inline">signed after the auction</span>}
              </span>
              <span className="font-semibold text-fg-2">{ROLE[p.role]}</span>
              <span className="tabular font-bold">{p.rating}</span>
              <span className={cx('tabular text-right font-semibold', p.priceLakh === null && 'text-muted')}>{money(c.players[p.playerId]!.pay)}</span>
            </BRow>
          ))}
        </BTable>
        <FramePanel className="grid grid-cols-2 gap-4 p-5">
          {([['Players', String(squad.length)], ['Overseas', String(squad.filter(p => p.overseas).length)], ['Salary bill', money(total)], ['Cap', money(capOf(c.year))], ['Bought', String(squad.filter(p => p.priceLakh !== null).length)], ['Kept', String(squad.filter(p => p.priceLakh === null).length)]] as const).map(([l, v]) => (
            <div key={l} className="grid gap-0.5"><span className="text-[13px] font-semibold text-fg-2">{l}</span><span className="tabular text-[24px] font-bold leading-none">{v}</span></div>
          ))}
          <p className="col-span-2 text-[13px] font-semibold text-muted">Kept players are at what they cost this year. A squad that came out of the auction short signs unsold players at their base price, or made-up youngsters when there’s nobody left.</p>
        </FramePanel>
      </div>
    </>
  );
}

// ---------- the season ----------

function Side({ c, id, won }: { c: Career; id: string; won: boolean }) {
  return (
    <span className={cx('flex min-h-10 items-center justify-between gap-2 px-3 text-lg font-bold', won ? 'bg-[rgb(31_116_214/0.4)]' : 'opacity-60')}>
      <span style={{ color: inkOf(c, id) }}>{id}</span>{won && <span className="text-sm text-good">✓<span className="sr-only"> won</span></span>}
    </span>
  );
}

/** The playoffs, first round on the left (on top on phones) to the final. */
function Bracket({ c, playoffs }: { c: Career; playoffs: MatchLine[] }) {
  const last = playoffs.length - 1;
  const rounds = playoffs.length === 4 ? [playoffs.slice(0, 2), [playoffs[2]!], [playoffs[3]!]] : [playoffs.slice(0, last), [playoffs[last]!]];
  return (
    <ol className="grid gap-3 md:grid-flow-col md:auto-cols-fr md:items-center md:gap-0" aria-label="Playoff bracket">
      {rounds.map((r, i) => (
        <li key={i} className="relative grid gap-3 md:px-3 md:first:pl-0 md:last:pr-0">
          {i > 0 && <span aria-hidden="true" className="absolute -left-3 top-1/2 hidden h-[2px] w-6 bg-cyan md:block" />}
          {r.map(m => (
            <div key={m.stage} className={cx('frame !p-0', m.stage === 'Final' && 'bg-[rgb(41_182_255/0.1)]')}>
              <div className="px-3 pb-1 pt-2 text-[13px] font-bold text-cyan">{m.stage}</div>
              <Side c={c} id={m.home} won={m.winner === m.home} />
              <Side c={c} id={m.away} won={m.winner === m.away} />
              <p className="copy px-3 pb-2.5 pt-1.5 text-[13px] leading-snug text-fg-2">{m.line}</p>
            </div>
          ))}
        </li>
      ))}
    </ol>
  );
}

function Leaders({ c, s, k }: { c: Career; s: CareerSeason; k: 'runs' | 'wickets' }) {
  const runs = k === 'runs', first = runs ? s.orange : s.purple, at = runs ? 1 : 4;
  const rest = Object.entries(s.figures).filter(([id]) => id !== first).sort((a, b) => b[1][at] - a[1][at] || (a[0] < b[0] ? -1 : 1)).slice(0, 4).map(x => x[0]);
  return (
    <BTable cols="44px minmax(0,1fr) auto" head={['Team', runs ? 'Orange cap · most runs' : 'Purple cap · most wickets', '']}>
      {[first, ...rest].map((id, i) => {
        const p = c.players[id]!, f = s.figures[id]!, t = c.teams.find(x => x.club === p.club)!.id;
        return (
          <BRow key={id} mine={p.club === c.club ? inkOf(c, t) : null} className={cx('min-h-11', i === 0 ? 'text-lg' : 'text-[15px]')}>
            <span className="font-bold" style={{ color: inkOf(c, t) }}>{t}</span>
            <Name c={c} id={id} name={p.name} className={i === 0 ? 'font-bold' : 'font-semibold'} />
            <span className="tabular whitespace-nowrap text-right font-bold">{f[at]} <span className="text-[13px] font-semibold text-muted">{runs ? `SR ${Math.round((100 * f[1]) / Math.max(1, f[2]))}` : `econ ${((6 * f[5]) / Math.max(1, f[6])).toFixed(2)}`}</span></span>
          </BRow>
        );
      })}
    </BTable>
  );
}

function Mine({ c, s }: { c: Career; s: CareerSeason }) {
  const rows = squadOf(c, c.club).filter(p => s.figures[p.playerId]?.[0]).map(p => ({ p, f: s.figures[p.playerId]! })).sort((a, b) => (b.f[1] + 25 * b.f[4]) - (a.f[1] + 25 * a.f[4])).slice(0, 6);
  return (
    <BTable cols="minmax(0,1fr) 28px 80px 92px" head={['Your best players', 'M', 'Runs · SR', 'Wkts · econ']}>
      {rows.map(({ p, f }) => (
        <BRow key={p.playerId} className="min-h-11 text-[15px]">
          <Name c={c} id={p.playerId} name={p.name} className="font-bold" />
          <span className="tabular text-muted">{f[0]}</span>
          <span className="tabular font-semibold">{f[2] ? `${f[1]} · ${Math.round((100 * f[1]) / f[2])}` : '–'}</span>
          <span className="tabular text-right font-semibold">{f[6] ? `${f[4]} · ${((6 * f[5]) / f[6]).toFixed(1)}` : '–'}</span>
        </BRow>
      ))}
    </BTable>
  );
}

export function SeasonStage({ c, data }: { c: Career; data: SeasonData }) {
  const s = c.season!, me = teamOf(c).id;
  const champ = c.teams.find(t => t.id === s.champion)!, f = teamFill(champ.colors);
  const mine = s.matches.filter(m => m.home === me || m.away === me);
  const [all, setAll] = useState(false);
  return (
    <>
      <FramePanel className="mt-5 px-5 py-4 lg:px-8 lg:py-6" style={{ background: f.bg, color: f.fg }}>
        <p className="text-sm font-bold lg:text-base">IPL {c.year} champions{s.champion === me ? ' · that’s you' : ''}</p>
        <h1 className="text-[36px] font-bold leading-[0.95] lg:text-[60px]">{champ.name}</h1>
      </FramePanel>
      <ShareSquad card={careerCard(c, data, getSeasonModel(data.season).stats)} own className="mt-4 w-full sm:w-auto" />
      <section className="mt-6" aria-label="Playoffs"><SectionTitle title="Playoffs" className="mb-3" /><Bracket c={c} playoffs={s.playoffs} /></section>
      <div className="mt-7 grid gap-6 lg:grid-cols-2 lg:items-start">
        <section aria-label="Standings">
          <SectionTitle title="Standings" sub={s.playoffs.length ? 'The top four went through' : undefined} className="mb-2.5" />
          <BTable cols="20px minmax(0,1fr) repeat(4,26px) 32px 56px" head={['#', 'Team', 'P', 'W', 'L', 'NR', 'Pts', 'NRR']}>
            {s.table.map((r, i) => (
              <BRow key={r.id} mine={r.id === me ? inkOf(c, me) : null} className={cx('min-h-9 text-[15px] font-semibold', i === 3 && '!border-b-2 !border-b-cyan', r.id === me && '!bg-[rgb(36_54_130/0.85)]')}>
                <span className="text-muted">{i + 1}</span>
                <span className="truncate font-bold" style={{ color: inkOf(c, r.id) }}>{r.id}<span className="hidden text-fg-2 xl:inline"> {c.teams.find(t => t.id === r.id)!.name}</span></span>
                <span className="tabular">{r.played}</span><span className="tabular">{r.won}</span><span className="tabular">{r.lost}</span><span className="tabular">{r.nr}</span>
                <span className="tabular font-bold">{r.points}</span>
                <span className="tabular text-right">{r.nrr > 0 ? '+' : ''}{r.nrr.toFixed(2)}</span>
              </BRow>
            ))}
          </BTable>
        </section>
        <section className="grid gap-5" aria-label="Caps"><Leaders c={c} s={s} k="runs" /><Leaders c={c} s={s} k="wickets" /></section>
        <section aria-label="Your top performers"><Mine c={c} s={s} /></section>
        <section aria-label="Results">
          <SectionTitle title={all ? 'Every league match' : 'Your league matches'} className="mb-2.5" />
          <ul className="scroll-thin max-h-[420px] overflow-y-auto border-y border-frame bg-row">
            {(all ? s.matches : mine).map((m, i) => (
              <li key={i} className="flex min-h-10 items-center gap-3 border-b border-rule px-3 py-1.5 text-[15px] last:border-0">
                {!all && <span className={cx('w-5 flex-none font-bold', m.winner === me ? 'text-good' : m.winner ? 'text-amber' : 'text-muted')}>{m.winner === me ? 'W' : m.winner ? 'L' : 'NR'}</span>}
                <span className="w-[92px] flex-none font-bold"><span style={{ color: inkOf(c, m.home) }}>{m.home}</span> <span className="text-muted">v</span> <span style={{ color: inkOf(c, m.away) }}>{m.away}</span></span>
                <span className="copy min-w-0 text-[13px] leading-snug text-fg-2">{m.line}</span>
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => setAll(x => !x)} className="mt-1 min-h-11 text-sm font-bold text-cyan hover:text-white">{all ? 'Only your matches' : `All ${s.matches.length} league matches`}</button>
        </section>
      </div>
    </>
  );
}

// ---------- the review ----------

export function ReviewStage({ c }: { c: Career }) {
  const h = c.history[c.history.length - 1]!, me = h.team;
  const mine = h.retired.filter(r => r.team === me), others = h.retired.filter(r => r.team !== me);
  // the biggest movers each way; every player's rating is on his card
  const up = h.moves.filter(m => m.to > m.from).slice(0, 6), down = h.moves.filter(m => m.to < m.from).slice(-6), moves = [...up, ...down];
  const signings = (title: string, rows: typeof h.best, empty: string) => (
    <BTable cols="minmax(0,1fr) 76px 76px" head={[title, 'Paid', 'Worth']}>
      {rows.length ? rows.map(x => (
        <BRow key={x.id} className="min-h-11 text-[15px]">
          <Name c={c} id={x.id} name={x.name} className="font-bold" />
          <span className="tabular font-semibold">{money(x.priceLakh)}</span>
          <span className={cx('tabular text-right font-bold', x.worthLakh > x.priceLakh ? 'text-good' : 'text-amber')}>{money(x.worthLakh)}</span>
        </BRow>
      )) : <BRow className="min-h-11 !grid-cols-1 text-[15px] text-muted"><span>{empty}</span></BRow>}
    </BTable>
  );
  return (
    <>
      <p className="mt-6 text-sm font-bold text-cyan lg:text-base">IPL {h.year} · the board’s verdict</p>
      <h1 className="text-[40px] font-bold leading-[0.95] lg:text-[60px]">{h.finish}</h1>
      <p className="copy mt-2 max-w-[64ch] text-lg text-white lg:text-xl">{h.verdict}</p>
      <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
        {([['League position', `${h.pos} of ${h.of}`], ['Points', String(h.points)], ['Expected', `${h.expected} of ${h.of}`], ['Champions', h.champion]] as const).map(([l, v]) => (
          <div key={l} className="border-l-[3px] border-cyan pl-3"><div className="text-[13px] font-semibold text-fg-2">{l}</div><div className="tabular text-[26px] font-bold leading-none">{v}</div></div>
        ))}
      </div>
      {h.trophies.length > 0 && (
        <ul className="mt-5 flex flex-wrap gap-2" aria-label="Trophies">{h.trophies.map(t => <li key={t} className="border-[1.5px] border-amber px-3 py-2 text-lg font-bold text-amber">{t}</li>)}</ul>
      )}
      <div className="mt-7 grid gap-6 lg:grid-cols-2 lg:items-start">
        <div className="contents lg:grid lg:gap-7">
        <section className="grid gap-4" aria-label="Signings">
          <SectionTitle title="Your signings" sub="What each played like, at this auction’s prices, against what you paid" />
          {signings('Best', h.best, 'Nobody beat his price this year')}
          {signings('Worst', h.worst, 'Nobody fell short of his price')}
        </section>
          <section aria-label="Retired">
            <SectionTitle title="Retired" sub={h.retired.length ? `${h.retired.length} player${h.retired.length === 1 ? '' : 's'} left the game${mine.length ? `, ${mine.length} of them yours` : ''}` : 'Nobody this year'} className="mb-2.5" />
            {h.retired.length > 0 && (
              <ul className="grid gap-x-6 sm:grid-cols-2">
                {[...mine, ...others].slice(0, 14).map(r => (
                  <li key={r.id} className="flex min-h-9 items-center justify-between gap-3 border-b border-rule text-[15px]">
                    <span className="min-w-0 truncate font-semibold">{r.team && <span className="font-bold" style={{ color: inkOf(c, r.team) }}>{r.team} </span>}{r.name}</span>
                    <span className="flex-none text-[13px] font-semibold text-muted">{r.age !== null && `${r.age} · `}rated {r.rating}</span>
                  </li>
                ))}
              </ul>
            )}
            {h.retired.length > 14 && <p className="mt-2 text-sm font-semibold text-muted">and {h.retired.length - 14} more free agents</p>}
          </section>
        </div>
        <section className="grid gap-4" aria-label="Players">
          <SectionTitle title="Your players" sub={h.moves.length ? 'Age, and a season’s form: four points at most' : 'Next year’s ratings come from the real record up to that auction'} />
          <BTable cols="minmax(0,1fr) auto" head={['Top performers', '']}>
            {h.top.map(p => <BRow key={p.id} className="min-h-11 text-[15px]"><Name c={c} id={p.id} name={p.name} className="font-bold" /><span className="tabular text-right text-[13px] font-semibold text-fg-2 sm:text-[15px]">{p.line}</span></BRow>)}
          </BTable>
          {h.moves.length > 0 && (
            <BTable cols="minmax(0,1fr) 44px 44px 48px" head={['Biggest rating moves', 'Was', 'Now', '']}>
              {moves.map(m => (
                <BRow key={m.id} className="min-h-10 text-[15px]">
                  <span className="flex min-w-0 items-center gap-2"><Name c={c} id={m.id} name={m.name} className="font-semibold" />{c.players[m.id]?.gen && <GeneratedTag className="hidden flex-none sm:inline-block" />}</span>
                  <span className="tabular text-muted">{m.from}</span><span className="tabular font-bold">{m.to}</span>
                  <span className={cx('tabular text-right font-bold', m.to > m.from ? 'text-good' : 'text-amber')}>{m.to > m.from ? '+' : '−'}{Math.abs(m.to - m.from)}</span>
                </BRow>
              ))}
            </BTable>
          )}
        </section>
      </div>
      {c.year === LAST_REAL && (
        <p className="copy mt-6 max-w-[80ch] border-l-[3px] border-amber pl-3 text-base text-fg-2">
          {LAST_REAL} is the last season we have real data for. From next year ratings move with age and your seasons, the purse grows 5% a year, and new players are made up: they carry a “Generated player” tag.
        </p>
      )}
    </>
  );
}
