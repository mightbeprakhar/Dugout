'use client';
// /fantasy/rules: the points table, straight from data/fantasy/points.json, and how each game works.

import type { ReactNode } from 'react';
import { LEAGUE_OVERSEAS, LEAGUE_SQUAD_MAX, LEAGUE_SQUAD_MIN, MAX_OWNERS, MIN_OWNERS } from '../../data/league';
import { TRADE_MAX } from '../../fantasy/auction';
import { POINTS as P } from '../../fantasy/points';
import { BOOST_NAME, SEASON as S } from '../../fantasy/season';
import { BENCH, BUDGET, GROUPS, GROUP_NAME, LIMITS_XI, SIDE_MAX, XI } from '../../fantasy/squad';
import { BRow, BTable, SectionTitle } from '../ui';
import { plus } from './bits';

const Points = ({ title, rows }: { title: string; rows: [string, number][] }) => (
  <BTable cols="minmax(0,1fr) 4.5rem" head={[title, 'Points']} label={title}>
    {rows.map(([w, n]) => <BRow key={w} className="min-h-10"><span className="copy">{w}</span><span className="tabular text-right text-lg font-bold">{plus(n)}</span></BRow>)}
  </BTable>
);
export const RuleBlock = ({ title, children }: { title: string; children: ReactNode }) => <section className="grid gap-2"><SectionTitle size="md" title={title} /><div className="copy grid gap-2 text-[16px] text-fg-2">{children}</div></section>;

export function Rules() {
  const b = P.batting, w = P.bowling, f = P.fielding;
  const bands = (x: { below: number | null; points: number }[], unit: string): [string, number][] => x.filter(s => s.points).map((s) => { const i = x.indexOf(s), from = i ? x[i - 1]!.below : null; return [s.below === null ? `${unit} ${from} or more` : from === null ? `${unit} under ${s.below}` : `${unit} ${from} to ${s.below}`, s.points]; });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
      <section><h1 className="text-[40px] font-bold leading-none">How it works</h1><p className="copy mt-2 text-fg-2">Dugout points, table version {P.version}. Everything is scored from the scorecard, so live points and final points use the same numbers.</p></section>
      <div className="grid items-start gap-5 md:grid-cols-2">
        <Points title="Batting" rows={[['Each run', b.run], ['Each four', b.four], ['Each six', b.six], ...b.milestones.map(m => [`Reaching ${m.runs} (the highest counts)`, m.points] as [string, number]), ['Out for a duck (not bowlers)', b.duck], ...b.strikeRate.bands.filter(s => s.points).map((s) => { const i = b.strikeRate.bands.indexOf(s), top = b.strikeRate.bands[i - 1]?.from; return [top === undefined ? `Strike rate ${s.from} or more` : s.from <= 0 ? `Strike rate under ${top}` : `Strike rate ${s.from} to ${top}`, s.points] as [string, number]; })]} />
        <Points title="Bowling" rows={[['Each wicket', w.wicket], ['Bowled or LBW, extra', w.bowledLbw], ...w.hauls.map(h => [`${h.wickets} wickets (the highest counts)`, h.points] as [string, number]), ['Maiden over', w.maiden], ...bands(w.economy.bands, 'Economy')]} />
        <Points title="Fielding" rows={[['Each catch', f.catch], ['Three catches or more, extra', f.catches3], ['Stumping', f.stumping], ['Run-out, direct hit', f.runOutDirect], ['Run-out, shared', f.runOutShared]]} />
        <Points title="Playing" rows={[['In the XI, or in as Impact Player or concussion sub', P.appearance]]} />
      </div>
      <p className="copy text-fg-2">Strike rate counts from {b.strikeRate.minBalls} balls faced, economy from {w.economy.minBalls / 6} overs bowled. The captain scores ×{P.captain}, the vice-captain ×{P.vice}. Super overs score nothing. A match without a ball bowled is void; if play started, the points stand.</p>
      <RuleBlock title="Match contests">
        <p>{XI} players on {BUDGET} credits, at most {SIDE_MAX} from one side: {GROUPS.map(g => `${LIMITS_XI[g][0]}–${LIMITS_XI[g][1]} ${GROUP_NAME[g].toLowerCase()}`).join(', ')}. A match opens two days before it starts, and prices don’t move after that.</p>
        <p>Teams lock at the scheduled start, by the server’s clock. Nothing can change after that.</p>
        <p>Name {BENCH} on the bench, in order. Anyone who doesn’t play is replaced by the first of them who did: the same role first, then any role that keeps the team within its rules and credits. Someone who comes in as Impact Player has played.</p>
        <p>If the captain doesn’t play, the vice-captain scores double.</p>
      </RuleBlock>
      <RuleBlock title="Season-long">
        <p>{S.squad} players on {S.budget} credits, at most {S.side} from one side: {GROUPS.map(g => `${S.roles[g][0]}–${S.roles[g][1]} ${GROUP_NAME[g].toLowerCase()}`).join(', ')}.</p>
        <p>A gameweek is seven days and locks at its first match. Your eleven count in every match they play in it, and the captain’s double and the vice-captain’s 1.5 last all week. Someone who plays no match in the gameweek is replaced from the bench, in order.</p>
        <p>You have {S.allowance} transfers for the season and {S.freePerWeek} free ones each gameweek. Only what goes over the free ones comes off the {S.allowance}, and free ones don’t carry over. Join late and you start with a week’s share less for each gameweek already played.</p>
        <p>Three boosters, each once, one a gameweek: {BOOST_NAME.wild} (any number of transfers), {BOOST_NAME.triple} (three times his points) and {BOOST_NAME.hit} (any squad for one gameweek, then your old one comes back).</p>
        <p>Prices move after each gameweek, by {S.price.weekMax} at most, and never more than {S.price.seasonMax.toFixed(1)} from where a player started. You buy and sell at today’s price.</p>
      </RuleBlock>
      <RuleBlock title="Fantasy auction">
        <p>A private league of {MIN_OWNERS} to {MAX_OWNERS} friends buys squads in a live Dugout auction. Only players in real IPL squads are on offer, and each has one owner. Squads have {LEAGUE_SQUAD_MIN} to {LEAGUE_SQUAD_MAX} players, at most {LEAGUE_OVERSEAS} from overseas. Someone who leaves with fewer than {LEAGUE_SQUAD_MIN} is made up to that with unsold players.</p>
        <p>Pick an eleven, a captain and a vice-captain for each gameweek. The points and the bench work as in the season-long game. If you don’t pick, your last eleven plays.</p>
        <p>Trades swap one to {TRADE_MAX} players for the same number. Both owners agree, then the host has 24 hours to stop it. Claims on players nobody owns are settled every day at 11 am, in an order drawn after the auction: whoever gets a player goes to the back. Changes count from the next gameweek to lock.</p>
      </RuleBlock>
      <RuleBlock title="Tables"><p>Level points share a rank. For awards, the most captain points decide, then the team saved first.</p></RuleBlock>
      <RuleBlock title="Corrections"><p>After a match, points are worked out again from Cricsheet’s ball-by-ball. If anything differs, the new points count, the match says “Points corrected after the match”, and each player shows what he had before.</p></RuleBlock>
    </div>
  );
}
