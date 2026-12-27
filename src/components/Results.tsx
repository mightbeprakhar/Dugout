'use client';
// After the hammer: the season simulator plays every squad's season, then title odds, each squad's
// outlook, cap races, a sample season, a reality check on each buy, the room vote and a share card.

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useMemo, useState, type ReactNode } from 'react';
import { grade, type Grade } from '../engine/grade';
import type { PlayerId, Retentions, SeasonData, SquadEntry, TeamId } from '../engine/types';
import type { Control, RoomClient } from '../client/types';
import { money, ROLE_LABEL } from '../lib/format';
import { teamMeta, teamState } from '../lib/squads';
import type { PublicAuction } from '../room/protocol';
import { Backdrop } from './Backdrop';
import { ChatPanel } from './Chat';
import { BTable, Button, Footer, FramePanel, HeaderBar, SectionTitle, Wordmark, cx } from './ui';
import { teamFill, teamInk } from '../lib/teamInk';
import { personalityOf } from '../engine/personality';
import { usePlayerCard } from './PlayerSheet';
import { battingOrder } from '../lib/battingOrder';
import type { SimInput } from '../sim/model';
import { getSeasonMeta, getSeasonModel } from '../data/load';
import { isDraft, seasonTitle, versionLabel } from '../data/draft';
import { checkRetention, realKeep, squadOf as squadOfTeam } from '../engine/retention';
import type { PlayerLine, SeasonSummary, TeamOdds } from '../sim/season';
import { useSeasonSim } from '../sim/useSeasonSim';
import { SIDE_SIZE } from '../sim/season';

interface Props {
  client: RoomClient;
  data: SeasonData;
  /** The season as it really was, before any retention round. */
  base: SeasonData;
  auction: PublicAuction;
  controls: Control[];
  isHost: boolean;
  roomCode?: string;
  onExit: () => void;
}

interface Ranked { id: TeamId; g: Grade; spent: number; left: number; bought: SquadEntry[]; size: number; odds: TeamOdds | null }

const pct = (x: number) => (x >= 0.995 ? '99%+' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`);
const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

export function Results({ client, data, base, auction, controls, isHost, onExit }: Props) {
  const view = client.view!;
  const reduce = useReducedMotion();
  const mine = controls.map(c => c.team);
  const squads = useMemo(() => data.teams.map(t => teamState(data, auction, t.id)), [data, auction]);
  const input: SimInput = useMemo(() => ({ season: data.season, teams: squads.map(t => ({ id: t.id, squad: t.squad })), overseasXI: data.rules.overseasInXIMax }), [data.season, data.rules.overseasInXIMax, squads]);
  // Every device in a room has the same log, so the same seed and the same odds.
  const seed = useMemo(() => `season:${auction.log.map(e => (e.kind === 'sold' ? `${e.playerId}>${e.team}@${e.priceLakh}` : e.playerId)).join('|')}`, [auction.log]);
  const sim = useSeasonSim(input, seed, SIM_RUNS);
  const summary = sim.summary;
  const running = sim.done < sim.total;

  const ranked: Ranked[] = useMemo(() => squads.map(st => {
    const bought = st.squad.filter(p => p.priceLakh !== null);
    return { id: st.id, g: inBattingOrder(grade(st, data.rules), data.season), spent: bought.reduce((a, p) => a + p.priceLakh!, 0), left: st.purseLakh, bought, size: st.squad.length, odds: summary?.teams.find(o => o.id === st.id) ?? null };
  // Hold the order steady while the odds tick up, then re-sort once when the season sim is done.
  }).sort((a, b) => !running && a.odds && b.odds ? b.odds.title - a.odds.title || b.odds.avgPoints - a.odds.avgPoints : b.g.score - a.g.score), [squads, data.rules, summary, running]);
  const favourite = summary ? ranked.reduce((x, y) => ((y.odds?.title ?? 0) > (x.odds?.title ?? 0) ? y : x)) : ranked[0]!;

  const votes = Object.values(view.votes);
  const voteCount = (t: TeamId) => votes.filter(v => v === t).length;
  const myVote = view.votes[client.me];
  const [focus, setFocus] = useState<TeamId>(mine[0] ?? data.teams[0]!.id);
  const top = favourite;
  const topMeta = teamMeta(data, top.id);
  const myTeamOnline = view.members.find(m => m.id === client.me)?.team ?? null;
  const watching = !!view.members.find(m => m.id === client.me)?.role;
  const canVote = client.local ? controls.length > 1 : !watching;
  const maxTitle = Math.max(0.01, ...ranked.map(r => r.odds?.title ?? 0));

  return (
    <div className="min-h-dvh">
      <Backdrop />
      <HeaderBar home={<Wordmark onClick={onExit} label="Leave" />} sub={['Indian Premier League', `${isDraft(data.season) ? seasonTitle(data.season) : `${data.season} season`} · simulated`]}>
        {isHost && !client.local && <Button variant="secondary" onClick={() => client.send({ t: 'rematch' })}>Back to the lobby</Button>}
        {client.local && <Button variant="secondary" onClick={onExit}>New auction</Button>}
      </HeaderBar>

      <section className="mx-auto max-w-[1440px] px-4 pt-8 lg:px-8 lg:pt-10">
        <p className="text-sm font-semibold text-cyan lg:text-[15px]">{summary ? `Title favourites · ${seasonTitle(data.season)}` : `Hammer’s down on the ${isDraft(data.season) ? 'all-time draft' : `${data.season} auction`}`}</p>
        <AnimatePresence mode="wait">
          <motion.h1
            key={summary ? top.id : 'waiting'}
            initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}
            className="mt-1 text-[clamp(2.4rem,9vw,4.5rem)] font-bold leading-[0.92] [overflow-wrap:anywhere] [text-wrap:balance]"
            style={{ color: summary ? teamInk(topMeta.colors.primary) : undefined }}
          >
            {summary ? topMeta.name : 'Playing the season'}
          </motion.h1>
        </AnimatePresence>
        <p className="copy mt-3 max-w-[64ch] text-lg text-fg-2">
          {summary
            ? <>{mine.includes(top.id) ? 'That’s you. ' : ''}Lifts the trophy in <b className="font-bold text-white">{pct(top.odds!.title)}</b> of {sim.done.toLocaleString('en-IN')} simulated seasons. Every match is played ball by ball, with injuries, rain and the playoffs.</>
            : 'Every franchise’s squad plays the full league and playoffs, ball by ball, a thousand times over.'}
        </p>
        <SimProgress done={sim.done} total={sim.total} />
      </section>

      <section className="mx-auto mt-8 grid max-w-[1440px] gap-6 px-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:px-8">
        <div>
          <SectionTitle title="Title odds" sub={`${canVote ? 'Vote for the best squad that isn’t yours · ' : ''}Tap a franchise for its season`} className="mb-2.5" />
          <BTable cols={`26px 52px minmax(0,1fr) 58px${client.local ? '' : ' 64px'}`} head={['#', 'Team', 'Top four · points', 'Title', ...(client.local ? [] : ['Vote'])]}>
            {ranked.map((r, i) => {
              const t = teamMeta(data, r.id);
              const owner = view.members.find(m => m.team === r.id);
              const n = voteCount(r.id);
              const own = client.local ? false : myTeamOnline === r.id;
              const ink = teamInk(t.colors.primary);
              return (
                <motion.div key={r.id} layout={!reduce} transition={{ type: 'spring', stiffness: 400, damping: 36 }}>
                  <div className={cx('brow min-h-[52px]', focus === r.id && 'bg-[rgb(36_54_130/0.85)]')} style={mine.includes(r.id) ? { boxShadow: `inset 3px 0 0 ${ink}` } : undefined}>
                    <span className="text-sm font-semibold text-muted">{i + 1}</span>
                    <button onClick={() => setFocus(r.id)} className="min-h-11 text-left text-lg font-bold" style={{ color: ink }} aria-label={`Show ${t.name}`} aria-pressed={focus === r.id}>{t.id}</button>
                    <button onClick={() => setFocus(r.id)} className="min-w-0 py-1 text-left" tabIndex={-1}>
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-semibold" style={mine.includes(r.id) ? { color: ink } : undefined}>{owner ? (mine.includes(r.id) && mine.length === 1 ? 'You' : owner.name) : `AI · ${personalityOf(r.id).label}`}</span>
                        {r.odds && <span className="hidden flex-none text-[13px] font-semibold text-muted sm:inline">{pct(r.odds.playoffs)} · {r.odds.avgPoints.toFixed(1)}</span>}
                      </span>
                      {r.odds && <span className="block text-[13px] font-semibold text-muted sm:hidden">Top four {pct(r.odds.playoffs)} · {r.odds.avgPoints.toFixed(1)} pts</span>}
                      <span className="mt-1 block h-1 bg-[rgb(120_170_255/0.14)]">
                        <span className="block h-full transition-[width] duration-300" style={{ background: t.colors.primary, width: `${((r.odds?.title ?? 0) / maxTitle) * 100}%` }} />
                      </span>
                    </button>
                    <span className="text-right text-xl font-bold">{r.odds ? pct(r.odds.title) : '…'}</span>
                    {!client.local && (
                      <button
                        disabled={own || watching}
                        onClick={() => client.send({ t: 'vote', team: r.id })}
                        aria-pressed={myVote === r.id}
                        className={cx('min-h-11 border-[1.5px] px-1 text-[13px] font-bold disabled:opacity-30', myVote === r.id ? 'border-blue bg-blue' : 'border-frame')}
                        title={own ? 'You can’t vote for your own squad' : watching ? 'Only players vote' : 'Vote for this squad'}
                        aria-label={own ? 'Your squad' : `Vote for ${t.name}`}
                      >
                        {n > 0 ? `★ ${n}` : 'Vote'}
                      </button>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </BTable>
          {!client.local && votes.length > 0 && (
            <p className="mt-3 text-sm font-semibold text-muted">Room pick: <b className="text-white">{roomPick(ranked.map(r => r.id), voteCount, data)}</b> · {votes.length} vote{votes.length === 1 ? '' : 's'} in · model pick: <b className="text-white">{topMeta.name}</b></p>
          )}
          <ChatPanel client={client} className="mt-5" />
        </div>

        <SquadCard data={data} r={ranked.find(r => r.id === focus)!} rank={ranked.findIndex(r => r.id === focus) + 1} ownerName={view.members.find(m => m.team === focus)?.name ?? 'AI'} summary={summary} running={running} base={base} retentions={auction.retentions} />
      </section>

      {summary && <SeasonPreview data={data} summary={summary} mine={mine} />}
      <Footer className="mt-10" />
    </div>
  );
}

const SIM_RUNS = 1000;

/** A player's name that opens his full card. */
function Name({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  const open = usePlayerCard();
  return (
    <button type="button" onClick={() => open(id)} className={cx('-my-1 min-h-8 text-left underline-offset-4 hover:underline focus-visible:underline', className)}>
      {children}
    </button>
  );
}

/** The XI as a batting order (grade() picks it by rating). */
function inBattingOrder(g: Grade, season: number): Grade {
  return { ...g, xi: battingOrder(g.xi, getSeasonModel(season).stats) };
}

function SimProgress({ done, total }: { done: number; total: number }) {
  if (done >= total) return null;
  return (
    <div className="mt-4 flex max-w-md items-center gap-3 text-sm font-semibold text-fg-2" role="status">
      <span className="relative block h-1.5 flex-1 overflow-hidden bg-[rgb(41_182_255/0.18)]">
        <span className="absolute inset-y-0 left-0 bg-cyan transition-[width] duration-200" style={{ width: `${(done / total) * 100}%` }} />
      </span>
      <span className="flex-none">Season {done.toLocaleString('en-IN')} of {total.toLocaleString('en-IN')}</span>
    </div>
  );
}

/** Chance of finishing in each league position: one bar per position, in the team's colour. */
function FinishChart({ positions, color, name }: { positions: number[]; color: string; name: string }) {
  const max = Math.max(...positions, 0.01);
  const likely = positions.indexOf(Math.max(...positions));
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? likely;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between text-sm">
        <span className="font-bold">League finish</span>
        <span className="font-semibold text-fg-2" aria-live="polite">{ordinal(shown + 1)}: {pct(positions[shown]!)}</span>
      </div>
      <div className="flex h-20 items-end gap-[2px]" role="img" aria-label={`${name} league finish: ${positions.map((p, i) => `${ordinal(i + 1)} ${pct(p)}`).join(', ')}`} onMouseLeave={() => setHover(null)}>
        {positions.map((p, i) => (
          <span key={i} className="relative flex h-full flex-1 items-end" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
            <span
              className="block w-full transition-[height,opacity] duration-300"
              style={{ height: `${Math.max(2, (p / max) * 100)}%`, background: color, opacity: hover === null || hover === i ? (i < 4 ? 1 : 0.55) : 0.35 }}
            />
          </span>
        ))}
      </div>
      <div className="mt-1 flex gap-[2px] text-center text-[13px] font-semibold text-muted">
        {positions.map((_, i) => <span key={i} className="flex-1 tabular">{i + 1}</span>)}
      </div>
      <div className="copy mt-1 text-[13px] text-muted">Solid bars are playoff places.</div>
    </div>
  );
}

function SeasonPreview({ data, summary, mine }: { data: SeasonData; summary: SeasonSummary; mine: TeamId[] }) {
  const orange = summary.players.slice().sort((a, b) => b.orangeCap - a.orangeCap).slice(0, 5);
  const purple = summary.players.slice().sort((a, b) => b.purpleCap - a.purpleCap).slice(0, 5);
  const s = summary.sample;
  return (
    <section className="mx-auto mt-8 grid max-w-[1440px] gap-6 px-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:px-8">
      <div className="grid content-start gap-4">
        <SectionTitle title="Cap races" sub="Chance of topping the charts · season averages" />
        <CapList title="Orange cap · most runs" rows={orange.map(p => ({ p, chance: p.orangeCap, line: `${Math.round(p.runs)} runs · SR ${Math.round(p.strikeRate)}` }))} data={data} mine={mine} />
        <CapList title="Purple cap · most wickets" rows={purple.map(p => ({ p, chance: p.purpleCap, line: `${p.wickets.toFixed(1)} wkts · econ ${p.economy.toFixed(2)}` }))} data={data} mine={mine} />
      </div>
      {s && (
        <div>
          <SectionTitle title="One season, played out" sub={`The first simulated season · ${teamMeta(data, s.champion).name} won it`} className="mb-2.5" />
          <div className="overflow-x-auto">
            <div className="min-w-[340px]">
              <BTable cols="24px minmax(0,1fr) repeat(4,30px) 38px 62px" head={['#', 'Team', 'P', 'W', 'L', 'NR', 'Pts', 'NRR']}>
                {s.table.map((r, i) => {
                  const t = teamMeta(data, r.id);
                  return (
                    <div key={r.id} className={cx('brow h-9 text-right text-[15px] font-semibold', i === 3 && '!border-b-2 !border-b-cyan')} style={mine.includes(r.id) ? { boxShadow: `inset 3px 0 0 ${teamInk(t.colors.primary)}` } : undefined}>
                      <span className="text-left text-muted">{i + 1}</span>
                      <span className="text-left font-bold" style={{ color: teamInk(t.colors.primary) }}>{t.id}</span>
                      <span>{r.played}</span><span>{r.won}</span><span>{r.lost}</span><span>{r.nr}</span>
                      <span className="font-bold">{r.points}</span>
                      <span>{r.nrr > 0 ? '+' : ''}{r.nrr.toFixed(3)}</span>
                    </div>
                  );
                })}
              </BTable>
            </div>
          </div>
          <ul className="mt-4 grid gap-2 text-sm">
            {s.playoffs.map(m => (
              <li key={m.stage}><span className="font-bold text-cyan">{m.stage}</span> <span className="copy text-fg-2">· {m.line}</span></li>
            ))}
          </ul>
        </div>
      )}
      <details className="frame p-4 text-sm lg:col-span-2">
        <summary className="min-h-8 cursor-pointer font-bold">How the season model works</summary>
        <div className="copy mt-3 grid max-w-[75ch] gap-2 text-fg-2">
          <p>Each of the {summary.runs.toLocaleString('en-IN')} seasons plays all {getSeasonModel(data.season).format.kind === 'groups' ? 70 : data.teams.length * (data.teams.length - 1)} league matches and the playoffs. Sides are picked from fit players with at most {data.rules.overseasInXIMax === 4 ? 'four' : data.rules.overseasInXIMax} overseas{getSeasonMeta(data.season).impactPlayer ? ' and an Impact Player' : ''}. Every ball depends on the batter against the bowler (pace or spin, adjusted for the ground), the phase of the innings and the chase. Players get injured and miss games, some overseas players arrive late or leave early, rain can wash out or shorten a match (DLS settles cut chases) and ties go to super overs.</p>
          <p>{isDraft(data.season)
            ? 'Each player’s batting and bowling come from the version of him you bought: his T20 cricket in that peak or career (or, as of a year, up to that season with recent seasons counting most), measured against the league he played it in (Cricsheet ball-by-ball data). Squads short of twelve are topped up with replacement-level players.'
            : 'Each player’s batting and bowling come from his T20 record before the auction, measured against the same league and season, with recent matches counting most (Cricsheet ball-by-ball data). Players with no T20 record yet are rated from their base price.'}</p>
          <p>{isDraft(data.season) ? `An all-time season: ${getSeasonModel(data.season).impactPlayer ? 'Impact Player rules, ' : ''}today’s scoring and neutral grounds, with at most ${data.rules.overseasInXIMax} overseas players in an XI.` : data.season >= 2027 ? `No ${data.season} matches have been played, so these are predictions.` : `This plays the ${data.season} season again with your squads, not the real one.`} Average first-innings score in the model: {Math.round(summary.avgFirstInnings)}.</p>
          <ul className="list-disc pl-5">{summary.notes.map(n => <li key={n}>{n}</li>)}</ul>
        </div>
      </details>
    </section>
  );
}

function CapList({ title, rows, data, mine }: { title: string; rows: { p: PlayerLine; chance: number; line: string }[]; data: SeasonData; mine: TeamId[] }) {
  return (
    <BTable cols="48px minmax(0,1fr) 60px" head={['Team', title, 'Chance']}>
      {rows.map(({ p, chance, line }) => {
        const t = teamMeta(data, p.team);
        const ink = teamInk(t.colors.primary);
        return (
          <div key={p.id} className="brow min-h-12 py-1" style={mine.includes(p.team) ? { boxShadow: `inset 3px 0 0 ${ink}` } : undefined}>
            <span className="font-bold" style={{ color: ink }}>{p.team}</span>
            <span className="min-w-0"><Name id={p.id} className="block max-w-full truncate text-[15px] font-bold">{p.name}</Name><span className="block truncate text-[13px] font-semibold text-muted">{line}</span></span>
            <span className="text-right text-xl font-bold">{pct(chance)}</span>
          </div>
        );
      })}
    </BTable>
  );
}

function roomPick(ids: TeamId[], count: (t: TeamId) => number, data: SeasonData) {
  const best = ids.slice().sort((a, b) => count(b) - count(a))[0]!;
  return teamMeta(data, best).name;
}

function verdict(data: SeasonData, p: SquadEntry, team: TeamId, base: SeasonData): { text: string; tone: 'good' | 'bad' | 'plain' } {
  // the draft has no history to check against: say which version of him was bought
  if (data.draft) {
    const ver = data.pool.find(x => x.id === p.playerId)?.ver;
    return { text: `${ver ? `${versionLabel(ver)} · ` : ''}rating ${Math.round(p.rating)}`, tone: 'plain' };
  }
  const real = data.results.find(r => r.playerId === p.playerId);
  if (!real && data.fresh?.includes(p.playerId)) {
    const by = base.teams.find(t => t.retained.some(x => x.id === p.playerId));
    return { text: `Retained${by ? ` by ${by.id}` : ''} in reality`, tone: 'plain' };
  }
  if (!real) return { text: 'Unsold in reality', tone: 'plain' };
  const diff = p.priceLakh! - real.priceLakh;
  const where = real.team === team ? '' : ` to ${real.team}`;
  if (diff <= -Math.max(50, real.priceLakh * 0.2)) return { text: `Steal · real ${money(real.priceLakh)}${where}`, tone: 'good' };
  if (diff >= Math.max(50, real.priceLakh * 0.2)) return { text: `Overpay · real ${money(real.priceLakh)}${where}`, tone: 'bad' };
  return { text: `Fair · real ${money(real.priceLakh)}${where}`, tone: 'plain' };
}

function SquadCard({ data, r, rank, ownerName, summary, running, base, retentions }: { data: SeasonData; r: Ranked; rank: number; ownerName: string; summary: SeasonSummary | null; running: boolean; base: SeasonData; retentions?: Retentions }) {
  const t = teamMeta(data, r.id);
  const [copied, setCopied] = useState('');
  const keyPlayers = (summary?.players ?? []).filter(p => p.team === r.id).slice(0, 3);

  const shareText = () => [
    `${t.name} · Dugout ${isDraft(data.season) ? seasonTitle(data.season).toLowerCase() : `${data.season} auction`}`,
    r.odds ? `Title ${pct(r.odds.title)} · top four ${pct(r.odds.playoffs)} · ${r.odds.avgPoints.toFixed(1)} pts (#${rank} of ${data.teams.length})` : `#${rank} of ${data.teams.length}`,
    `Bought: ${r.bought.map(p => `${p.name} ${money(p.priceLakh)}`).join(', ') || 'nobody'}`,
    `Likely XI: ${r.g.xi.map(p => p.name).join(', ')}`,
  ].join('\n');

  const share = async () => {
    const text = shareText();
    try {
      const blob = await drawCard(data, r, rank, ownerName);
      const file = new File([blob], `dugout-${t.id.toLowerCase()}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], text }); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setCopied('Card saved');
    } catch {
      await navigator.clipboard?.writeText(text);
      setCopied('Copied');
    }
    setTimeout(() => setCopied(''), 2000);
  };

  const f = teamFill(t.colors);
  return (
    <FramePanel className="!p-0">
      <div className="flex items-end justify-between gap-3 px-5 pb-4 pt-5" style={{ background: f.bg, color: f.fg }}>
        <div className="min-w-0">
          <div className="text-sm font-semibold">{ownerName} · #{rank}</div>
          <div className="text-[clamp(1.75rem,7vw,2.5rem)] font-bold leading-[0.95] [overflow-wrap:anywhere] [text-wrap:balance]">{t.name}</div>
          {r.odds && <div className="mt-1 text-sm font-semibold">Final {pct(r.odds.final)} · top four {pct(r.odds.playoffs)} · {r.odds.avgPoints.toFixed(1)} pts</div>}
        </div>
        <div className="flex-none pr-2 text-right">
          <div className="text-[clamp(3rem,13vw,4.5rem)] font-bold leading-none">{r.odds ? pct(r.odds.title) : '…'}</div>
          <div className="text-[13px] font-semibold">Title chance</div>
        </div>
      </div>
      {r.odds && (
        <div className="grid gap-5 border-b border-rule p-5 sm:grid-cols-2">
          <FinishChart positions={r.odds.positions} color={t.colors.primary} name={t.name} />
          <div>
            <div className="mb-2 font-bold">Key players{running ? ' so far' : ''}</div>
            <ul className="grid gap-1.5 text-sm">
              {keyPlayers.map(p => (
                <li key={p.id} className="border-b border-rule pb-1.5 last:border-0">
                  <Name id={p.id} className="block max-w-full truncate text-[15px] font-bold">{p.name}</Name>
                  <div className="text-[13px] font-semibold text-muted">
                    {[p.runs >= 60 && `${Math.round(p.runs)} runs, SR ${Math.round(p.strikeRate)}`, p.wickets >= 3 && `${p.wickets.toFixed(1)} wkts, econ ${p.economy.toFixed(2)}`].filter(Boolean).join(' · ') || 'Fringe role'} per season
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <div className="grid gap-5 p-5 sm:grid-cols-2">
        <div>
          <BTable cols="22px minmax(0,1fr) 84px" head={['', 'Likely XI', 'Role']}>
            {r.g.xi.map((p, i) => (
              <div key={p.playerId} className="brow min-h-9 text-[15px]">
                <span className="text-muted">{i + 1}</span>
                <Name id={p.playerId} className="truncate font-semibold">{p.name}{p.overseas && <span className="text-cyan"> ✈</span>}</Name>
                <span className="text-right text-[13px] font-semibold text-muted">{ROLE_LABEL[p.role]}</span>
              </div>
            ))}
          </BTable>
          <ul className="copy mt-3 grid gap-1 text-sm text-fg-2">
            {r.g.notes.map(n => <li key={n}>{n}</li>)}
            {r.size < SIDE_SIZE && <li className="text-amber">Only {r.size} player{r.size === 1 ? '' : 's'}: the season tops the squad up with {SIDE_SIZE - r.size} replacement-level players.</li>}
          </ul>
        </div>
        <div>
          {r.bought.length === 0 ? <p className="text-sm font-semibold text-muted">No buys</p> : (
            <BTable cols="minmax(0,1fr) 76px" head={['Bought tonight', 'Price']}>
              {r.bought.map(p => {
                const v = verdict(data, p, r.id, base);
                return (
                  <div key={p.playerId} className="brow min-h-12 py-1">
                    <span className="min-w-0">
                      <Name id={p.playerId} className="block max-w-full truncate text-[15px] font-bold">{p.name}</Name>
                      <span className={cx('block truncate text-[13px] font-semibold', v.tone === 'good' ? 'text-good' : v.tone === 'bad' ? 'text-amber' : 'text-muted')}>{v.text}</span>
                    </span>
                    <span className="text-right font-bold">{money(p.priceLakh)}</span>
                  </div>
                );
              })}
            </BTable>
          )}
          {r.spent > 0 && <p className="mt-2 text-sm font-semibold text-fg-2">{money(r.spent)} spent · {money(r.left)} left</p>}
        </div>
      </div>
      {retentions?.[r.id] && squadOfTeam(base, r.id) && <RetentionsVsReality base={base} team={r.id} keep={retentions[r.id]!} />}
      <div className="flex items-center gap-3 border-t border-rule p-4">
        <Button variant="primary" onClick={share} disabled={running}>{running ? 'Waiting for the season…' : 'Share squad card'}</Button>
        <span className="text-sm font-semibold text-fg-2" aria-live="polite">{copied}</span>
      </div>
    </FramePanel>
  );
}

/** The retention round, next to what the franchise really did. */
function RetentionsVsReality({ base, team, keep }: { base: SeasonData; team: TeamId; keep: PlayerId[] }) {
  const sq = squadOfTeam(base, team)!;
  const real = realKeep(base, team);
  const rows = sq.players.filter(p => keep.includes(p.id) || real.includes(p.id))
    .sort((a, b) => Number(real.includes(b.id) && keep.includes(b.id)) - Number(real.includes(a.id) && keep.includes(a.id)) || b.salaryLakh - a.salaryLakh);
  const same = rows.filter(p => keep.includes(p.id) && real.includes(p.id)).length;
  const chk = checkRetention(base, team, keep);
  const realPurse = base.teams.find(t => t.id === team)!.purseLakh;
  return (
    <div className="border-t border-rule p-5">
      <SectionTitle title="Your retentions vs reality" size="md" className="mb-2.5"
        sub={`${same} of ${real.length} real retentions kept · purse ${money(chk.purseLakh)} (real ${money(realPurse)})`} />
      <BTable cols="minmax(0,1fr) 72px 88px" head={['Player', 'You', 'Reality']}>
        {rows.map(p => {
          const you = keep.includes(p.id), them = real.includes(p.id);
          return (
            <div key={p.id} className="brow min-h-10 text-[15px]">
              <Name id={p.id} className="truncate font-semibold">{p.name}</Name>
              <span className={cx('font-bold', you ? 'text-white' : 'text-muted')}>{you ? 'Kept' : 'Released'}</span>
              <span className={cx('text-right text-[13px] font-semibold', you === them ? 'text-good' : 'text-amber')}>{them ? 'Kept' : p.real === 'released' ? 'Released' : p.real === 'traded' ? `To ${p.to}` : 'Left'}</span>
            </div>
          );
        })}
      </BTable>
    </div>
  );
}

/** Draw a 1080×1350 squad card for sharing. */
async function drawCard(data: SeasonData, r: Ranked, rank: number, owner: string): Promise<Blob> {
  const t = teamMeta(data, r.id);
  await document.fonts?.ready;
  const W = 1080, H = 1350;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#070b26');
  bg.addColorStop(0.45, '#050819');
  bg.addColorStop(1, '#020309');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  g.fillStyle = t.colors.primary;
  g.fillRect(0, 0, W, 14);
  g.fillStyle = '#29b6ff';
  g.fillRect(72, 140, W - 144, 3);
  const display = (size: number, weight = 700) => `${weight} ${size}px Rajdhani, "Arial Narrow", sans-serif`;
  const body = (size: number, weight = 600) => `${weight} ${size}px Rajdhani, "Arial Narrow", sans-serif`;
  g.fillStyle = '#29b6ff';
  g.font = display(44);
  g.fillText(`DUGOUT · ${isDraft(data.season) ? seasonTitle(data.season).toUpperCase() : `${data.season} AUCTION`}`, 72, 110);
  g.font = display(240);
  g.fillStyle = '#ffffff';
  g.fillText(r.odds ? pct(r.odds.title) : '–', 64, 350);
  g.font = body(34, 600);
  g.fillStyle = '#8fb0e8';
  g.fillText(r.odds ? `TITLE CHANCE · TOP FOUR ${pct(r.odds.playoffs)} · ${r.odds.avgPoints.toFixed(1)} PTS` : 'TITLE CHANCE', 72, 400);
  g.fillStyle = teamInk(t.colors.primary);
  g.font = display(96);
  const lastY = wrap(g, t.name.toUpperCase(), 72, 520, W - 144, 92);
  g.fillStyle = '#ffffff';
  g.font = body(34);
  g.fillText(`${owner} · #${rank} of ${data.teams.length}`.toUpperCase(), 72, lastY + 70);
  const top = lastY + 160;
  g.fillStyle = '#8fb0e8';
  g.font = body(28, 600);
  g.fillStyle = '#29b6ff';
  g.fillText('LIKELY XI', 72, top);
  g.fillText('BOUGHT', 590, top);
  g.font = body(30);
  r.g.xi.forEach((p, i) => { g.fillStyle = '#ffffff'; g.fillText(`${i + 1}. ${p.name}`.toUpperCase(), 72, top + 56 + i * 44, 480); });
  r.bought.slice(0, 11).forEach((p, i) => {
    g.fillStyle = '#ffffff';
    g.fillText(p.name.toUpperCase(), 590, top + 56 + i * 44, 280);
    g.fillStyle = '#ffffff';
    g.textAlign = 'right';
    g.fillText(money(p.priceLakh).toUpperCase(), W - 72, top + 56 + i * 44);
    g.textAlign = 'left';
  });
  g.fillStyle = '#8fb0e8';
  g.font = body(26);
  g.fillText(`FROM ${SIM_RUNS.toLocaleString('en-IN')} SIMULATED SEASONS, BALL BY BALL`, 72, H - 60);
  return new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Could not draw the card'))), 'image/png'));
}

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, lh: number): number {
  const words = text.split(' ');
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (g.measureText(test).width > max && line) { g.fillText(line, x, y); line = w; y += lh; }
    else line = test;
  }
  g.fillText(line, x, y);
  return y;
}
