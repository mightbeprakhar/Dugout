// Cricsheet's ball-by-ball (JSON 1.x) → a Card. The final word on every match.
// `balls` cuts it short: the practice season shows a match as it stood after that many deliveries.

import type { Card, CardPlayer, Fielding, InningsLine } from './types';
import { teamId } from './teams';

export interface CricsheetMatch {
  info: {
    dates: string[];
    event: { name: string; match_number?: number; stage?: string };
    outcome: { winner?: string; by?: { runs?: number; wickets?: number }; method?: string; result?: string; eliminator?: string };
    players: Record<string, string[]>;
    registry: { people: Record<string, string> };
    teams: string[];
    toss?: { winner: string; decision: string; uncontested?: boolean };
    venue: string;
  };
  innings?: Innings[];
}
interface Innings { team: string; super_over?: boolean; target?: { runs?: number; overs?: number }; overs: { over: number; deliveries: Delivery[] }[] }
export interface Delivery {
  batter: string; bowler: string; non_striker: string;
  runs: { batter: number; extras: number; total: number; non_boundary?: boolean };
  extras?: { wides?: number; noballs?: number; byes?: number; legbyes?: number; penalty?: number };
  wickets?: { kind: string; player_out: string; fielders?: { name?: string; substitute?: boolean }[] }[];
  replacements?: { match?: { in: string; out: string; team: string; reason: string }[]; role?: unknown[] };
}

/** Wickets a bowler is credited with. */
const BOWLERS = new Set(['bowled', 'lbw', 'caught', 'caught and bowled', 'stumped', 'hit wicket']);

/** Who a Cricsheet person is to us: our id, or null (reported as a gap). */
export type Who = (cs: string, name: string, team: string) => string | null;

/** Every delivery that counts, in order, without super overs. */
export const deliveries = (m: CricsheetMatch): Delivery[] => (m.innings ?? []).filter(i => !i.super_over).flatMap(i => i.overs.flatMap(o => o.deliveries));

export function fromCricsheet(m: CricsheetMatch, match: string, who: Who, at: number, balls = Infinity): Card {
  const people = m.info.registry.people;
  const side = new Map<string, string>(); // scorecard name → our short name for his team
  const players = new Map<string, CardPlayer>(); // by scorecard name
  const enter = (name: string, team: string, how: { xi?: true; sub?: CardPlayer['sub'] }) => {
    side.set(name, team);
    const id = who(people[name] ?? '', name, team);
    if (id) players.set(name, { id, team, ...how });
  };

  // `players` lists everyone who took part, the subs included: the XI is those who didn't come in later
  const subs = new Map<string, { reason: string; team: string }>();
  for (const d of deliveries(m)) for (const r of d.replacements?.match ?? []) subs.set(r.in, { reason: r.reason, team: r.team });
  for (const [club, names] of Object.entries(m.info.players)) for (const n of names) if (!subs.has(n)) enter(n, teamId(club)!, { xi: true });

  const bat = (n: string) => { const p = players.get(n); return p && (p.bat ??= { runs: 0, balls: 0, fours: 0, sixes: 0, out: false }); };
  const bowl = (n: string) => { const p = players.get(n); return p && (p.bowl ??= { balls: 0, runs: 0, wickets: 0, blbw: 0, maidens: 0 }); };
  // kept to the end: a sub fielder scores only if he is in this match in his own right, and he may come in later
  const fielded: [string, keyof Fielding][] = [];

  const innings: InningsLine[] = [];
  let left = balls;
  for (const inn of m.innings ?? []) {
    if (inn.super_over || left <= 0) continue;
    const line: InningsLine = { team: teamId(inn.team)!, runs: 0, wickets: 0, balls: 0 };
    innings.push(line);
    for (const over of inn.overs) {
      if (left <= 0) break;
      let legal = 0, conceded = 0;
      const bowlers = new Set<string>();
      for (const d of over.deliveries) {
        if (left-- <= 0) break;
        for (const r of d.replacements?.match ?? []) enter(r.in, teamId(r.team)!, { sub: r.reason.startsWith('concussion') ? 'concussion' : 'impact' });
        const wide = d.extras?.wides ?? 0, no = d.extras?.noballs ?? 0;
        const isLegal = !wide && !no;
        line.runs += d.runs.total;
        if (isLegal) { line.balls++; legal++; }
        const b = bat(d.batter);
        bat(d.non_striker); // at the crease: he has batted, even if he never faces
        if (b) {
          b.runs += d.runs.batter;
          if (!wide) b.balls++;
          if (!d.runs.non_boundary) { if (d.runs.batter === 4) b.fours++; if (d.runs.batter === 6) b.sixes++; }
        }
        const w = bowl(d.bowler), off = d.runs.batter + wide + no;
        bowlers.add(d.bowler);
        conceded += off;
        if (w) { w.runs += off; if (isLegal) w.balls++; }
        for (const x of d.wickets ?? []) {
          if (x.kind === 'retired hurt' || x.kind === 'retired not out') continue;
          line.wickets++;
          const o = bat(x.player_out);
          if (o) o.out = true;
          if (w && BOWLERS.has(x.kind)) { w.wickets++; if (x.kind === 'bowled' || x.kind === 'lbw') w.blbw++; }
          const by = [...new Set((x.fielders ?? []).flatMap(f => (f.name ? [f.name] : [])))];
          if (x.kind === 'caught and bowled') fielded.push([d.bowler, 'catches']);
          else if (x.kind === 'caught' && by[0]) fielded.push([by[0], 'catches']);
          else if (x.kind === 'stumped' && by[0]) fielded.push([by[0], 'stumpings']);
          else if (x.kind === 'run out') for (const n of by) fielded.push([n, (x.fielders ?? []).length === 1 ? 'direct' : 'shared']);
        }
      }
      if (legal >= 6 && conceded === 0 && bowlers.size === 1) { const w = bowl([...bowlers][0]!); if (w) w.maidens++; }
    }
  }

  for (const [n, what] of fielded) { const p = players.get(n); if (p) (p.field ??= { catches: 0, stumpings: 0, direct: 0, shared: 0 })[what]++; }

  const whole = left >= 0 && balls === Infinity;
  const played = innings.some(i => i.balls > 0 || i.runs > 0);
  return {
    match, source: 'cricsheet', at, innings, players: [...players.values()], xi: true,
    status: whole ? (played ? 'final' : 'void') : played ? 'live' : 'toss',
    ...(m.info.toss ? { toss: `${teamId(m.info.toss.winner)} won the toss and chose to ${m.info.toss.decision}` } : {}),
    ...(whole ? { result: resultLine(m) } : {}),
  };
}

export function resultLine(m: CricsheetMatch): string {
  const o = m.info.outcome;
  if (o.winner) {
    const by = o.by?.runs ? ` by ${o.by.runs} run${o.by.runs === 1 ? '' : 's'}` : o.by?.wickets ? ` by ${o.by.wickets} wicket${o.by.wickets === 1 ? '' : 's'}` : '';
    return `${teamId(o.winner)} won${by}${o.method ? ` (${o.method === 'D/L' ? 'DLS' : o.method})` : ''}`;
  }
  if (o.result === 'tie') return o.eliminator ? `Tied: ${teamId(o.eliminator)} won the super over` : 'Tied';
  return deliveries(m).length ? 'No result' : 'Abandoned without a ball bowled';
}
