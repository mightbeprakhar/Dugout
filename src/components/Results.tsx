'use client';
// After the hammer: the season simulator plays every squad's season, then title odds, each squad's
// outlook, cap races, a sample season, a reality check on each buy, the room vote and a share card.

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useMemo, useState, type ReactNode } from 'react';
import { grade, type Grade } from '../engine/grade';
import type { SeasonData, SquadEntry, TeamId } from '../engine/types';
import type { Control, RoomClient } from '../client/types';
import { money, ROLE_LABEL } from '../lib/format';
import { teamMeta, teamState } from '../lib/squads';
import type { PublicAuction } from '../room/protocol';
import { Backdrop } from './Backdrop';
import { Button, TeamDot, cx } from './ui';
import { usePlayerCard } from './PlayerSheet';
import { battingOrder } from '../lib/battingOrder';
import type { SimInput } from '../sim/model';
import { getSeasonMeta, getSeasonModel } from '../data/load';
import type { PlayerLine, SeasonSummary, TeamOdds } from '../sim/season';
import { useSeasonSim } from '../sim/useSeasonSim';

interface Props {
  client: RoomClient;
  data: SeasonData;
  auction: PublicAuction;
  controls: Control[];
  isHost: boolean;
  roomCode?: string;
  onExit: () => void;
}

interface Ranked { id: TeamId; g: Grade; spent: number; left: number; bought: SquadEntry[]; odds: TeamOdds | null }

const pct = (x: number) => (x >= 0.995 ? '99%+' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`);
const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

export function Results({ client, data, auction, controls, isHost, onExit }: Props) {
  const view = client.view!;
  const reduce = useReducedMotion();
  const mine = controls.map(c => c.team);
  const squads = useMemo(() => data.teams.map(t => teamState(data, auction, t.id)), [data, auction]);
  const input: SimInput = useMemo(() => ({ season: data.season, teams: squads.map(t => ({ id: t.id, squad: t.squad })) }), [data.season, squads]);
  // Every device in a room has the same log, so the same seed and the same odds.
  const seed = useMemo(() => `season:${auction.log.map(e => (e.kind === 'sold' ? `${e.playerId}>${e.team}@${e.priceLakh}` : e.playerId)).join('|')}`, [auction.log]);
  const sim = useSeasonSim(input, seed, SIM_RUNS);
  const summary = sim.summary;
  const running = sim.done < sim.total;

  const ranked: Ranked[] = useMemo(() => squads.map(st => {
    const bought = st.squad.filter(p => p.priceLakh !== null);
    return { id: st.id, g: inBattingOrder(grade(st, data.rules), data.season), spent: bought.reduce((a, p) => a + p.priceLakh!, 0), left: st.purseLakh, bought, odds: summary?.teams.find(o => o.id === st.id) ?? null };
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
  const canVote = !client.local || controls.length > 1;
  const maxTitle = Math.max(0.01, ...ranked.map(r => r.odds?.title ?? 0));

  return (
    <div className="min-h-dvh pb-16">
      <Backdrop tint={topMeta.colors.primary} intensity={0.6} />
      <header className="mx-auto flex max-w-[1200px] items-center gap-3 px-4 pt-5">
        <button onClick={onExit} className="font-display mr-auto flex items-center gap-2 text-2xl font-extrabold uppercase tracking-wide">
          <span className="size-3 rounded-full bg-brass shadow-[0_0_16px_#f2b544]" />Dugout
        </button>
        {isHost && !client.local && <Button variant="ghost" onClick={() => client.send({ t: 'rematch' })}>Back to the lobby</Button>}
        {client.local && <Button variant="ghost" onClick={onExit}>New auction</Button>}
      </header>

      <section className="mx-auto max-w-[1200px] px-4 pt-10">
        <p className="text-mute">{summary ? `Title favourites for IPL ${data.season}` : `Hammer’s down on the ${data.season} auction`}</p>
        <AnimatePresence mode="wait">
          <motion.h1
            key={summary ? top.id : 'waiting'}
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 120, damping: 18 }}
            className="font-display mt-1 text-[clamp(3rem,10vw,7.5rem)] font-black uppercase leading-[0.85]"
            style={{ color: summary ? topMeta.colors.primary : undefined, textShadow: summary ? `0 0 60px ${topMeta.colors.primary}55` : undefined }}
          >
            {summary ? topMeta.name : 'Playing the season'}
          </motion.h1>
        </AnimatePresence>
        <p className="mt-3 max-w-[60ch] text-lg">
          {summary
            ? <>{mine.includes(top.id) ? 'That’s you. ' : ''}Lifts the trophy in <b className="tabular">{pct(top.odds!.title)}</b> of {sim.done.toLocaleString('en-IN')} simulated seasons. Every match is played ball by ball, with injuries, rain and the playoffs.</>
            : 'Every franchise’s squad plays the full league and playoffs, ball by ball, a thousand times over.'}
        </p>
        <SimProgress done={sim.done} total={sim.total} />
      </section>

      <section className="mx-auto mt-8 grid max-w-[1200px] gap-4 px-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="rounded-[24px] border border-line bg-hall-2/60 p-4 backdrop-blur-md">
          <h2 className="font-display text-2xl font-bold uppercase tracking-wide">Title odds</h2>
          <p className="mb-3 text-sm text-mute">{canVote ? 'Vote for the best squad that isn’t yours. ' : ''}Tap a franchise to see its squad and season.</p>
          <ol className="grid gap-1">
            {ranked.map((r, i) => {
              const t = teamMeta(data, r.id);
              const owner = view.members.find(m => m.team === r.id);
              const n = voteCount(r.id);
              const own = client.local ? false : myTeamOnline === r.id;
              return (
                <motion.li key={r.id} layout={!reduce} transition={{ type: 'spring', stiffness: 400, damping: 36 }}>
                  <div className={cx('grid grid-cols-[22px_36px_minmax(0,1fr)_auto] items-center gap-2 rounded-xl px-2 py-1.5', focus === r.id && 'bg-hall-3')}>
                    <span className="tabular text-sm text-mute">{i + 1}</span>
                    <button onClick={() => setFocus(r.id)} className="font-display grid size-9 place-items-center rounded-full text-[13px] font-extrabold" style={{ background: t.colors.primary, color: t.colors.onPrimary }} aria-label={`Show ${t.name}`}>{t.id}</button>
                    <button onClick={() => setFocus(r.id)} className="min-w-0 text-left">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-sm font-semibold">{owner ? owner.name : 'AI'}{mine.includes(r.id) && owner?.name !== 'You' && <span className="text-brass"> · you</span>}</span>
                        {r.odds && <span className="tabular flex-none text-xs text-mute">top four {pct(r.odds.playoffs)} · {r.odds.avgPoints.toFixed(1)} pts</span>}
                      </span>
                      <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-white/8">
                        <span className="block h-full rounded-full transition-[width] duration-300" style={{ background: t.colors.primary, width: `${((r.odds?.title ?? 0) / maxTitle) * 100}%` }} />
                      </span>
                    </button>
                    <span className="flex items-center gap-2">
                      <span className="font-display tabular w-12 text-right text-2xl font-bold">{r.odds ? pct(r.odds.title) : '…'}</span>
                      {!client.local && (
                        <button
                          disabled={own}
                          onClick={() => client.send({ t: 'vote', team: r.id })}
                          aria-pressed={myVote === r.id}
                          className={cx('min-h-9 min-w-14 rounded-lg px-2 text-xs font-bold disabled:opacity-25', myVote === r.id ? 'bg-brass text-hall' : 'border border-line')}
                          title={own ? 'You can’t vote for your own squad' : 'Vote for this squad'}
                          aria-label={own ? 'Your squad' : `Vote for ${t.name}`}
                        >
                          {n > 0 ? `★ ${n}` : 'Vote'}
                        </button>
                      )}
                    </span>
                  </div>
                </motion.li>
              );
            })}
          </ol>
          {!client.local && votes.length > 0 && (
            <p className="mt-3 text-sm text-mute">Room pick: <b className="text-chalk">{roomPick(ranked.map(r => r.id), voteCount, data)}</b> · {votes.length} vote{votes.length === 1 ? '' : 's'} in · model pick: <b className="text-chalk">{topMeta.name}</b></p>
          )}
        </div>

        <SquadCard data={data} r={ranked.find(r => r.id === focus)!} rank={ranked.findIndex(r => r.id === focus) + 1} ownerName={view.members.find(m => m.team === focus)?.name ?? 'AI'} summary={summary} running={running} />
      </section>

      {summary && <SeasonPreview data={data} summary={summary} mine={mine} />}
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
    <div className="mt-4 flex max-w-md items-center gap-3 text-sm text-mute" role="status">
      <span className="relative block h-1.5 flex-1 overflow-hidden rounded-full bg-hall-3">
        <span className="absolute inset-y-0 left-0 rounded-full bg-brass transition-[width] duration-200" style={{ width: `${(done / total) * 100}%` }} />
      </span>
      <span className="tabular flex-none">Season {done.toLocaleString('en-IN')} of {total.toLocaleString('en-IN')}</span>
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
        <span className="font-semibold">Where they finish the league</span>
        <span className="tabular text-mute" aria-live="polite">{ordinal(shown + 1)}: {pct(positions[shown]!)}</span>
      </div>
      <div className="flex h-20 items-end gap-[2px]" role="img" aria-label={`${name} league finish: ${positions.map((p, i) => `${ordinal(i + 1)} ${pct(p)}`).join(', ')}`} onMouseLeave={() => setHover(null)}>
        {positions.map((p, i) => (
          <span key={i} className="relative flex h-full flex-1 items-end" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
            <span
              className="block w-full rounded-t-[4px] transition-[height,opacity] duration-300"
              style={{ height: `${Math.max(2, (p / max) * 100)}%`, background: color, opacity: hover === null || hover === i ? (i < 4 ? 1 : 0.55) : 0.35 }}
            />
          </span>
        ))}
      </div>
      <div className="mt-1 flex gap-[2px] text-center text-[11px] text-mute">
        {positions.map((_, i) => <span key={i} className="flex-1 tabular">{i + 1}</span>)}
      </div>
      <div className="mt-1 text-[11px] text-mute">Solid bars are playoff places.</div>
    </div>
  );
}

function SeasonPreview({ data, summary, mine }: { data: SeasonData; summary: SeasonSummary; mine: TeamId[] }) {
  const orange = summary.players.slice().sort((a, b) => b.orangeCap - a.orangeCap).slice(0, 5);
  const purple = summary.players.slice().sort((a, b) => b.purpleCap - a.purpleCap).slice(0, 5);
  const s = summary.sample;
  return (
    <section className="mx-auto mt-4 grid max-w-[1200px] gap-4 px-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <div className="grid content-start gap-4 rounded-[24px] border border-line bg-hall-2/60 p-4 backdrop-blur-md">
        <h2 className="font-display text-2xl font-bold uppercase tracking-wide">Cap races</h2>
        <CapList title="Orange cap · most runs" rows={orange.map(p => ({ p, chance: p.orangeCap, line: `${Math.round(p.runs)} runs · SR ${Math.round(p.strikeRate)}` }))} data={data} mine={mine} />
        <CapList title="Purple cap · most wickets" rows={purple.map(p => ({ p, chance: p.purpleCap, line: `${p.wickets.toFixed(1)} wkts · econ ${p.economy.toFixed(2)}` }))} data={data} mine={mine} />
        <p className="text-xs text-mute">Chance of finishing top of the charts; season averages beside.</p>
      </div>
      {s && (
        <div className="rounded-[24px] border border-line bg-hall-2/60 p-4 backdrop-blur-md">
          <h2 className="font-display text-2xl font-bold uppercase tracking-wide">One season, played out</h2>
          <p className="mb-3 text-sm text-mute">The first of the simulated seasons: {teamMeta(data, s.champion).name} won it.</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm tabular">
              <thead className="text-xs text-mute">
                <tr>{['', 'Team', 'P', 'W', 'L', 'NR', 'Pts', 'NRR'].map(h => <th key={h} className={cx('py-1 font-medium', h === 'Team' || !h ? 'text-left' : 'text-right')}>{h}</th>)}</tr>
              </thead>
              <tbody>
                {s.table.map((r, i) => {
                  const t = teamMeta(data, r.id);
                  return (
                    <tr key={r.id} className={cx('border-t border-line', i === 3 && 'border-b-2 border-b-brass/40', mine.includes(r.id) && 'text-brass')}>
                      <td className="py-1.5 pr-1 text-mute">{i + 1}</td>
                      <td className="py-1.5"><span className="flex items-center gap-2"><TeamDot color={t.colors.primary} />{t.id}</span></td>
                      <td className="text-right">{r.played}</td><td className="text-right">{r.won}</td><td className="text-right">{r.lost}</td><td className="text-right">{r.nr}</td>
                      <td className="text-right font-semibold">{r.points}</td>
                      <td className="text-right">{r.nrr > 0 ? '+' : ''}{r.nrr.toFixed(3)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="mt-4 grid gap-2 text-sm">
            {s.playoffs.map(m => (
              <li key={m.stage}><span className="font-semibold">{m.stage}</span> <span className="text-mute">· {m.line}</span></li>
            ))}
          </ul>
        </div>
      )}
      <details className="rounded-[24px] border border-line bg-hall-2/60 p-4 text-sm backdrop-blur-md lg:col-span-2">
        <summary className="cursor-pointer font-semibold">How the season model works</summary>
        <div className="mt-3 grid max-w-[75ch] gap-2 text-mute">
          <p>Each of the {summary.runs.toLocaleString('en-IN')} seasons plays all {getSeasonModel(data.season).format.kind === 'groups' ? 70 : data.teams.length * (data.teams.length - 1)} league matches and the playoffs. Sides are picked from fit players with at most four overseas{getSeasonMeta(data.season).impactPlayer ? ' and an Impact Player' : ''}. Every ball depends on the batter against the bowler (pace or spin, adjusted for the ground), the phase of the innings and the chase. Players get injured and miss games, some overseas players arrive late or leave early, rain can wash out or shorten a match (DLS settles cut chases) and ties go to super overs.</p>
          <p>Each player’s batting and bowling come from his IPL record before the auction, measured against the league in the same seasons, with recent seasons counting most (Cricsheet ball-by-ball data). Players with no IPL record yet are rated from their price.</p>
          <p>{data.season >= 2027 ? `No ${data.season} matches have been played, so these are predictions.` : `This plays the ${data.season} season again with your squads, not the real one.`} Average first-innings score in the model: {Math.round(summary.avgFirstInnings)}.</p>
          <ul className="list-disc pl-5">{summary.notes.map(n => <li key={n}>{n}</li>)}</ul>
        </div>
      </details>
    </section>
  );
}

function CapList({ title, rows, data, mine }: { title: string; rows: { p: PlayerLine; chance: number; line: string }[]; data: SeasonData; mine: TeamId[] }) {
  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold">{title}</h3>
      <ol className="grid gap-0.5 text-sm">
        {rows.map(({ p, chance, line }) => {
          const t = teamMeta(data, p.team);
          return (
            <li key={p.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-b border-line py-1.5 last:border-0">
              <TeamDot color={t.colors.primary} />
              <span className="min-w-0"><Name id={p.id} className={cx('block max-w-full truncate', mine.includes(p.team) && 'text-brass')}>{p.name} <span className="text-mute">{p.team}</span></Name><span className="block text-xs text-mute">{line}</span></span>
              <span className="font-display tabular text-xl font-bold">{pct(chance)}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function roomPick(ids: TeamId[], count: (t: TeamId) => number, data: SeasonData) {
  const best = ids.slice().sort((a, b) => count(b) - count(a))[0]!;
  return teamMeta(data, best).name;
}

function verdict(data: SeasonData, p: SquadEntry, team: TeamId): { text: string; tone: 'good' | 'bad' | 'plain' } {
  const real = data.results.find(r => r.playerId === p.playerId);
  if (!real) return { text: 'Unsold in reality', tone: 'plain' };
  const diff = p.priceLakh! - real.priceLakh;
  const where = real.team === team ? '' : ` to ${real.team}`;
  if (diff <= -Math.max(50, real.priceLakh * 0.2)) return { text: `Steal · real ${money(real.priceLakh)}${where}`, tone: 'good' };
  if (diff >= Math.max(50, real.priceLakh * 0.2)) return { text: `Overpay · real ${money(real.priceLakh)}${where}`, tone: 'bad' };
  return { text: `Fair · real ${money(real.priceLakh)}${where}`, tone: 'plain' };
}

function SquadCard({ data, r, rank, ownerName, summary, running }: { data: SeasonData; r: Ranked; rank: number; ownerName: string; summary: SeasonSummary | null; running: boolean }) {
  const t = teamMeta(data, r.id);
  const [copied, setCopied] = useState('');
  const keyPlayers = (summary?.players ?? []).filter(p => p.team === r.id).slice(0, 3);

  const shareText = () => [
    `${t.name} · Dugout ${data.season} auction`,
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

  return (
    <div className="overflow-hidden rounded-[24px] border border-line bg-hall-2/60 backdrop-blur-md">
      <div className="flex items-end justify-between gap-3 px-5 pb-4 pt-5" style={{ background: `linear-gradient(135deg, ${t.colors.primary}, color-mix(in oklab, ${t.colors.primary} 40%, #110d27))`, color: t.colors.onPrimary }}>
        <div className="min-w-0">
          <div className="text-sm font-semibold opacity-80">{ownerName} · #{rank}</div>
          <div className="font-display text-[clamp(1.75rem,8vw,2.25rem)] font-black uppercase leading-[0.92] [overflow-wrap:anywhere] [text-wrap:balance]">{t.name}</div>
          {r.odds && <div className="tabular mt-1 text-sm font-semibold opacity-85">Final {pct(r.odds.final)} · top four {pct(r.odds.playoffs)} · {r.odds.avgPoints.toFixed(1)} pts</div>}
        </div>
        <div className="flex-none text-right">
          <div className="font-display tabular text-[clamp(3.25rem,15vw,4.5rem)] font-black leading-none">{r.odds ? pct(r.odds.title) : '…'}</div>
          <div className="text-xs font-semibold opacity-80">title chance</div>
        </div>
      </div>
      {r.odds && (
        <div className="grid gap-5 border-b border-line p-5 sm:grid-cols-2">
          <FinishChart positions={r.odds.positions} color={t.colors.primary} name={t.name} />
          <div>
            <div className="mb-2 text-sm font-semibold">Key players{running ? ' so far' : ''}</div>
            <ul className="grid gap-1.5 text-sm">
              {keyPlayers.map(p => (
                <li key={p.id} className="border-b border-line pb-1.5 last:border-0">
                  <Name id={p.id} className="block max-w-full truncate font-semibold">{p.name}</Name>
                  <div className="text-xs text-mute">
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
          <h3 className="mb-2 font-semibold">Likely XI</h3>
          <ol className="grid gap-0.5 text-sm">
            {r.g.xi.map((p, i) => (
              <li key={p.playerId} className="flex justify-between gap-2 border-b border-line py-1 last:border-0">
                <Name id={p.playerId} className="truncate"><span className="tabular mr-2 text-mute">{i + 1}</span>{p.name}{p.overseas && <span className="text-[#ff9aa9]"> ✈</span>}</Name>
                <span className="text-mute">{ROLE_LABEL[p.role]}</span>
              </li>
            ))}
          </ol>
          <ul className="mt-3 grid gap-1 text-sm text-mute">{r.g.notes.map(n => <li key={n}>{n}</li>)}</ul>
        </div>
        <div>
          <h3 className="mb-2 font-semibold">Bought tonight{r.spent > 0 && <span className="font-normal text-mute"> · {money(r.spent)} spent, {money(r.left)} left</span>}</h3>
          {r.bought.length === 0 && <p className="text-sm text-mute">No buys.</p>}
          <ul className="grid gap-1.5 text-sm">
            {r.bought.map(p => {
              const v = verdict(data, p, r.id);
              return (
                <li key={p.playerId} className="border-b border-line pb-1.5 last:border-0">
                  <div className="flex justify-between gap-2"><Name id={p.playerId} className="truncate font-semibold">{p.name}</Name><span className="tabular">{money(p.priceLakh)}</span></div>
                  <div className={cx('text-xs', v.tone === 'good' ? 'text-[#9fe3c4]' : v.tone === 'bad' ? 'text-[#ff9aa9]' : 'text-mute')}>{v.text}</div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <div className="flex items-center gap-3 border-t border-line p-4">
        <Button variant="brass" onClick={share} disabled={running}>{running ? 'Waiting for the season…' : 'Share squad card'}</Button>
        <span className="text-sm text-mute" aria-live="polite">{copied}</span>
      </div>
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
  g.fillStyle = '#110d27';
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W * 0.3, 0, 0, W * 0.3, 0, H);
  glow.addColorStop(0, t.colors.primary + '88');
  glow.addColorStop(1, '#110d2700');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);
  const display = (size: number, weight = 800) => `${weight} ${size}px "Big Shoulders Display Variable", Impact, sans-serif`;
  const body = (size: number, weight = 500) => `${weight} ${size}px "Onest Variable", system-ui, sans-serif`;
  g.fillStyle = '#f2b544';
  g.font = display(44);
  g.fillText(`DUGOUT · ${data.season} AUCTION`, 72, 110);
  g.font = display(240, 900);
  g.fillStyle = '#f1ecf8';
  g.fillText(r.odds ? pct(r.odds.title) : '–', 64, 350);
  g.font = body(34, 600);
  g.fillStyle = '#a69fc7';
  g.fillText(r.odds ? `title chance · top four ${pct(r.odds.playoffs)} · ${r.odds.avgPoints.toFixed(1)} pts` : 'title chance', 72, 400);
  g.fillStyle = t.colors.primary;
  g.font = display(96, 900);
  const lastY = wrap(g, t.name.toUpperCase(), 72, 520, W - 144, 92);
  g.fillStyle = '#f1ecf8';
  g.font = body(34);
  g.fillText(`${owner} · #${rank} of ${data.teams.length}`, 72, lastY + 70);
  const top = lastY + 160;
  g.fillStyle = '#a69fc7';
  g.font = body(28, 600);
  g.fillText('Likely XI', 72, top);
  g.fillText('Bought', 590, top);
  g.font = body(30);
  r.g.xi.forEach((p, i) => { g.fillStyle = '#f1ecf8'; g.fillText(`${i + 1}. ${p.name}`, 72, top + 56 + i * 44, 480); });
  r.bought.slice(0, 11).forEach((p, i) => {
    g.fillStyle = '#f1ecf8';
    g.fillText(p.name, 590, top + 56 + i * 44, 280);
    g.fillStyle = '#f2b544';
    g.textAlign = 'right';
    g.fillText(money(p.priceLakh), W - 72, top + 56 + i * 44);
    g.textAlign = 'left';
  });
  g.fillStyle = '#a69fc7';
  g.font = body(26);
  g.fillText(`From ${SIM_RUNS.toLocaleString('en-IN')} simulated seasons, ball by ball`, 72, H - 60);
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
