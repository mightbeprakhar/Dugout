'use client';
// After the hammer: every squad ranked, a reality check on each buy, the room vote and a share card.

import { motion, useReducedMotion } from 'framer-motion';
import { useMemo, useState } from 'react';
import { grade, type Grade } from '../engine/grade';
import type { SeasonData, SquadEntry, TeamId } from '../engine/types';
import type { Control, RoomClient } from '../client/types';
import { money, ROLE_LABEL } from '../lib/format';
import { teamMeta, teamState } from '../lib/squads';
import type { PublicAuction } from '../room/protocol';
import { Backdrop } from './Backdrop';
import { Button, cx } from './ui';

interface Props {
  client: RoomClient;
  data: SeasonData;
  auction: PublicAuction;
  controls: Control[];
  isHost: boolean;
  roomCode?: string;
  onExit: () => void;
}

interface Ranked { id: TeamId; g: Grade; spent: number; left: number; bought: SquadEntry[] }

export function Results({ client, data, auction, controls, isHost, onExit }: Props) {
  const view = client.view!;
  const reduce = useReducedMotion();
  const mine = controls.map(c => c.team);
  const ranked: Ranked[] = useMemo(() => data.teams.map(t => {
    const st = teamState(data, auction, t.id);
    const bought = st.squad.filter(p => p.priceLakh !== null);
    return { id: t.id, g: grade(st, data.rules), spent: bought.reduce((a, p) => a + p.priceLakh!, 0), left: st.purseLakh, bought };
  }).sort((a, b) => b.g.score - a.g.score), [data, auction]);
  const votes = Object.values(view.votes);
  const voteCount = (t: TeamId) => votes.filter(v => v === t).length;
  const myVote = view.votes[client.me];
  const [focus, setFocus] = useState<TeamId>(mine[0] ?? ranked[0]!.id);
  const top = ranked[0]!;
  const topMeta = teamMeta(data, top.id);
  const myTeamOnline = view.members.find(m => m.id === client.me)?.team ?? null;
  const canVote = !client.local || controls.length > 1;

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
        <p className="text-mute">Hammer’s down on the {data.season} auction</p>
        <motion.h1
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 120, damping: 18 }}
          className="font-display mt-1 text-[clamp(3rem,10vw,7.5rem)] font-black uppercase leading-[0.85]"
          style={{ color: topMeta.colors.primary, textShadow: `0 0 60px ${topMeta.colors.primary}55` }}
        >
          {topMeta.name}
        </motion.h1>
        <p className="mt-3 max-w-[60ch] text-lg">
          {mine.includes(top.id) ? 'Your squad tops the table. ' : ''}Best squad on paper, scored on its best XI, bench depth and balance. The full season simulator replaces this score in a later update.
        </p>
      </section>

      <section className="mx-auto mt-8 grid max-w-[1200px] gap-4 px-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="rounded-[24px] border border-line bg-hall-2/60 p-4 backdrop-blur-md">
          <h2 className="font-display text-2xl font-bold uppercase tracking-wide">Table</h2>
          <p className="mb-3 text-sm text-mute">{canVote ? 'Vote for the best squad that isn’t yours. ' : ''}Tap a franchise to see its squad.</p>
          <ol className="grid gap-1">
            {ranked.map((r, i) => {
              const t = teamMeta(data, r.id);
              const owner = view.members.find(m => m.team === r.id);
              const n = voteCount(r.id);
              const own = client.local ? false : myTeamOnline === r.id;
              return (
                <li key={r.id}>
                  <div className={cx('grid grid-cols-[22px_36px_minmax(0,1fr)_auto] items-center gap-2 rounded-xl px-2 py-1.5', focus === r.id && 'bg-hall-3')}>
                    <span className="tabular text-sm text-mute">{i + 1}</span>
                    <button onClick={() => setFocus(r.id)} className="font-display grid size-9 place-items-center rounded-full text-[13px] font-extrabold" style={{ background: t.colors.primary, color: t.colors.onPrimary }} aria-label={`Show ${t.name}`}>{t.id}</button>
                    <button onClick={() => setFocus(r.id)} className="min-w-0 text-left">
                      <span className="block truncate text-sm font-semibold">{owner ? owner.name : 'AI'}{mine.includes(r.id) && <span className="text-brass"> · you</span>}</span>
                      <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-white/8">
                        <motion.span className="block h-full rounded-full" style={{ background: t.colors.primary }} initial={{ width: 0 }} animate={{ width: `${r.g.score}%` }} transition={{ delay: 0.1 + i * 0.05, duration: 0.6 }} />
                      </span>
                    </button>
                    <span className="flex items-center gap-2">
                      <span className="font-display tabular w-8 text-right text-2xl font-bold">{r.g.score}</span>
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
                </li>
              );
            })}
          </ol>
          {!client.local && votes.length > 0 && (
            <p className="mt-3 text-sm text-mute">Room pick: <b className="text-chalk">{roomPick(ranked.map(r => r.id), voteCount, data)}</b> · {votes.length} vote{votes.length === 1 ? '' : 's'} in</p>
          )}
        </div>

        <SquadCard data={data} r={ranked.find(r => r.id === focus)!} rank={ranked.findIndex(r => r.id === focus) + 1} ownerName={view.members.find(m => m.team === focus)?.name ?? 'AI'} />
      </section>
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

function SquadCard({ data, r, rank, ownerName }: { data: SeasonData; r: Ranked; rank: number; ownerName: string }) {
  const t = teamMeta(data, r.id);
  const [copied, setCopied] = useState('');

  const shareText = () => [
    `${t.name} · Dugout ${data.season} auction`,
    `Squad score ${r.g.score} (#${rank} of ${data.teams.length})`,
    `Bought: ${r.bought.map(p => `${p.name} ${money(p.priceLakh)}`).join(', ') || 'nobody'}`,
    `Best XI: ${r.g.xi.map(p => p.name).join(', ')}`,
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
          <div className="font-display truncate text-4xl font-black uppercase leading-none">{t.name}</div>
        </div>
        <div className="font-display tabular text-7xl font-black leading-none">{r.g.score}</div>
      </div>
      <div className="grid gap-5 p-5 sm:grid-cols-2">
        <div>
          <h3 className="mb-2 font-semibold">Best XI</h3>
          <ol className="grid gap-0.5 text-sm">
            {r.g.xi.map((p, i) => (
              <li key={p.playerId} className="flex justify-between gap-2 border-b border-line py-1 last:border-0">
                <span className="truncate"><span className="tabular mr-2 text-mute">{i + 1}</span>{p.name}{p.overseas && <span className="text-[#ff9aa9]"> ✈</span>}</span>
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
                  <div className="flex justify-between gap-2"><span className="truncate font-semibold">{p.name}</span><span className="tabular">{money(p.priceLakh)}</span></div>
                  <div className={cx('text-xs', v.tone === 'good' ? 'text-[#9fe3c4]' : v.tone === 'bad' ? 'text-[#ff9aa9]' : 'text-mute')}>{v.text}</div>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <div className="flex items-center gap-3 border-t border-line p-4">
        <Button variant="brass" onClick={share}>Share squad card</Button>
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
  g.fillText(String(r.g.score), 64, 350);
  g.font = body(34, 600);
  g.fillStyle = '#a69fc7';
  g.fillText('squad score', 72, 400);
  g.fillStyle = t.colors.primary;
  g.font = display(96, 900);
  const lastY = wrap(g, t.name.toUpperCase(), 72, 520, W - 144, 92);
  g.fillStyle = '#f1ecf8';
  g.font = body(34);
  g.fillText(`${owner} · #${rank} of ${data.teams.length}`, 72, lastY + 70);
  const top = lastY + 160;
  g.fillStyle = '#a69fc7';
  g.font = body(28, 600);
  g.fillText('Best XI', 72, top);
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
  g.fillText('Squad score from best XI, depth and balance', 72, H - 60);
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
