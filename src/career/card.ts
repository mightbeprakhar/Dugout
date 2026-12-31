// The shared squad card (src/lib/squadCard.ts) for a career year.

import { bestXI, grade } from '../engine/grade';
import type { SeasonData } from '../engine/types';
import { battingOrder } from '../lib/battingOrder';
import { money, ordinal } from '../lib/format';
import { keptWord } from '../lib/kept';
import { cardOwner, splitSquad, type SquadCardModel } from '../lib/squadCard';
import type { PlayerStats } from '../sim/model';
import { squadOf } from './career';
import { teamOf } from './rules';
import type { Career } from './types';

/** A career squad, after its auction or once its season has been played. `data` is the career year as a season (rosterSeason). */
export function careerCard(c: Career, data: SeasonData, stats: Record<string, PlayerStats>, club = c.club): SquadCardModel {
  const t = teamOf(c, club), squad = squadOf(c, club), s = c.stage === 'season' ? c.season : undefined;
  const xi = battingOrder(bestXI(squad, data.rules.overseasInXIMax), stats);
  const bill = squad.reduce((a, p) => a + c.players[p.playerId]!.pay, 0), left = data.teams.find(x => x.id === t.id)!.purseLakh;
  // before the season the squads are compared on paper; after it there's what the board expected
  const paper = c.teams.map(x => ({ club: x.club, score: grade({ id: x.id, human: false, purseLakh: 0, startPurseLakh: 0, squad: squadOf(c, x.club) }, data.rules).score })).sort((a, b) => b.score - a.score);
  const rank = s ? s.expected.indexOf(t.id) + 1 : 1 + paper.filter(x => x.score > paper.find(y => y.club === club)!.score).length;
  let result: string | null = null;
  if (s) {
    const pos = s.table.findIndex(r => r.id === t.id) + 1, where = `${ordinal(pos)} in the league, ${s.table[pos - 1]!.points} points`;
    result = s.champion === t.id ? `Champions · ${where}` : s.runnerUp === t.id ? `Runners-up · ${where}` : s.playoffs.some(m => m.home === t.id || m.away === t.id) ? `Playoffs · ${where}` : where;
  }
  return {
    team: { id: t.id, name: t.name, colors: t.colors },
    title: `Career · ${c.year}`,
    owner: club === c.club ? cardOwner(c.owner) : 'AI',
    ...splitSquad(squad, xi, p => ({ name: p.name, role: p.role, overseas: p.overseas, priceLakh: c.players[p.playerId]!.pay, kept: p.priceLakh === null })),
    stats: [{ label: s ? 'Expected' : 'Ranked', value: `${ordinal(rank)} of ${c.teams.length}` }, { label: 'Salary bill', value: money(bill) }, { label: 'Cap left', value: money(left) }],
    keptWord: keptWord(c.year, t.id),
    result,
  };
}
