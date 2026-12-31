// Dugout points: a player's match, scored from what its scorecard shows and nothing else, so the live card and
// Cricsheet's agree whenever they show the same thing. The numbers are in data/fantasy/points.json; change them
// only with a new version, and never during a season.

import type { Role } from '../engine/types';
import type { Card, CardPlayer } from './types';
import table from '../../data/fantasy/points.json';

export type PointsTable = typeof table;
export const POINTS: PointsTable = table;

/** One reason for points: "4 fours", +8. */
export interface PointsLine { what: string; points: number }

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const overs = (balls: number) => `${Math.floor(balls / 6)}${balls % 6 ? `.${balls % 6}` : ''}`;

/** How a player earned his points in one match, a line for each reason. Nothing for someone who didn't play. */
export function breakdown(p: CardPlayer | undefined, role: Role, t: PointsTable = POINTS): PointsLine[] {
  if (!p || (!p.xi && !p.sub)) return [];
  const out: PointsLine[] = [];
  const add = (what: string, points: number) => { if (points) out.push({ what, points }); };
  add(p.xi ? 'In the XI' : p.sub === 'concussion' ? 'Came in as concussion sub' : 'Came in as Impact Player', t.appearance);

  if (p.bat) {
    const b = p.bat, x = t.batting;
    add(many(b.runs, 'run'), b.runs * x.run);
    add(many(b.fours, 'four'), b.fours * x.four);
    add(many(b.sixes, 'six', 'sixes'), b.sixes * x.six);
    const m = x.milestones.filter(s => b.runs >= s.runs).at(-1);
    if (m) add(`Reached ${m.runs}`, m.points);
    if (b.out && b.runs === 0 && x.duckRoles.includes(role)) add('Out for a duck', x.duck);
    if (b.balls >= x.strikeRate.minBalls) {
      const sr = (b.runs * 100) / b.balls;
      add(`Strike rate ${sr.toFixed(0)}`, x.strikeRate.bands.find(s => sr >= s.from)!.points);
    }
  }
  if (p.bowl) {
    const b = p.bowl, x = t.bowling;
    add(many(b.wickets, 'wicket'), b.wickets * x.wicket);
    add(`${b.blbw} bowled or LBW`, b.blbw * x.bowledLbw);
    const h = x.hauls.filter(s => b.wickets >= s.wickets).at(-1);
    if (h) add(`${h.wickets === 5 ? 'Five' : h.wickets === 4 ? 'Four' : 'Three'}-wicket haul`, h.points);
    add(many(b.maidens, 'maiden'), b.maidens * x.maiden);
    if (b.balls >= x.economy.minBalls) {
      const e = (b.runs * 6) / b.balls;
      add(`Economy ${e.toFixed(1)} in ${overs(b.balls)} overs`, x.economy.bands.find(s => s.below === null || e < s.below)!.points);
    }
  }
  if (p.field) {
    const f = p.field, x = t.fielding;
    add(many(f.catches, 'catch', 'catches'), f.catches * x.catch);
    if (f.catches >= 3) add('Three catches or more', x.catches3);
    add(many(f.stumpings, 'stumping'), f.stumpings * x.stumping);
    add(many(f.direct, 'direct-hit run-out'), f.direct * x.runOutDirect);
    add(many(f.shared, 'shared run-out'), f.shared * x.runOutShared);
  }
  return out;
}

export const pointsOf = (p: CardPlayer | undefined, role: Role, t: PointsTable = POINTS): number => breakdown(p, role, t).reduce((n, l) => n + l.points, 0);

/** Everyone's points in a match, by player id. A void match has none. */
export function cardPoints(card: Card, role: (id: string) => Role): Record<string, number> {
  if (card.status === 'void') return {};
  // before the first ball an XI is only a list of names: points start with the match
  if (card.status === 'upcoming' || card.status === 'toss') return {};
  return Object.fromEntries(card.players.map(p => [p.id, pointsOf(p, role(p.id))]));
}
