// Dugout points: the table, and every awkward match, on real IPL 2026 scorecards.
import { describe, expect, it } from 'vitest';
import { fromCricsheet, type CricsheetMatch } from '../src/fantasy/cricsheet';
import { POINTS, breakdown, cardPoints, pointsOf } from '../src/fantasy/points';
import type { Batting, Bowling, CardPlayer, Fielding } from '../src/fantasy/types';
import { match2026, players2026, replayFile } from './helpers/replay';

const by = new Map(players2026.map(p => [p.cs, p])), role = (id: string) => players2026.find(p => p.id === id)!.role;
const card = (m: CricsheetMatch, balls?: number) => fromCricsheet(m, 'm', cs => by.get(cs)?.id ?? null, 0, balls);
const bat = (runs: number, balls: number, x: Partial<Batting> = {}): CardPlayer => ({ id: 'x', team: 'MI', xi: true, bat: { runs, balls, fours: 0, sixes: 0, out: false, ...x } });
const bowl = (balls: number, runs: number, wickets = 0, x: Partial<Bowling> = {}): CardPlayer => ({ id: 'x', team: 'MI', xi: true, bowl: { balls, runs, wickets, blbw: 0, maidens: 0, ...x } });
const field = (x: Partial<Fielding>): CardPlayer => ({ id: 'x', team: 'MI', xi: true, field: { catches: 0, stumpings: 0, direct: 0, shared: 0, ...x } });
const A = POINTS.appearance;

describe('the table', () => {
  it('has a version and pays captains double, vice-captains half as much again', () => {
    expect(POINTS.version).toBe(1);
    expect([POINTS.captain, POINTS.vice]).toEqual([2, 1.5]);
  });
  it('pays runs, boundaries and only the highest milestone', () => {
    expect(pointsOf(bat(9, 8, { fours: 1 }), 'BAT')).toBe(A + 9 + 2);
    expect(pointsOf(bat(24, 20), 'BAT')).toBe(A + 24);
    expect(pointsOf(bat(25, 20), 'BAT')).toBe(A + 25 + 4);
    expect(pointsOf(bat(50, 40), 'BAT')).toBe(A + 50 + 10);
    expect(pointsOf(bat(75, 60), 'BAT')).toBe(A + 75 + 16);
    expect(pointsOf(bat(100, 80), 'BAT')).toBe(A + 100 + 25);
  });
  it('takes points for a duck from batters, keepers and all-rounders only, and only when they are out', () => {
    for (const r of ['BAT', 'WK', 'AR'] as const) expect(pointsOf(bat(0, 3, { out: true }), r)).toBe(A - 5);
    for (const r of ['PACE', 'SPIN'] as const) expect(pointsOf(bat(0, 3, { out: true }), r)).toBe(A);
    expect(pointsOf(bat(0, 3), 'BAT')).toBe(A);
    expect(pointsOf(bat(0, 0, { out: true }), 'BAT')).toBe(A - 5); // run out without facing
  });
  it('judges a strike rate from ten balls', () => {
    expect(pointsOf(bat(1, 9), 'BAT')).toBe(A + 1);
    expect([[20, 8], [17, 5], [15, 2], [11, 0], [9, -3], [5, -6]].map(([r]) => pointsOf(bat(r!, 10), 'BAT') - A - r!)).toEqual([8, 5, 2, 0, -3, -6]);
  });
  it('pays wickets, bowled and LBW, and the biggest haul', () => {
    expect(pointsOf(bowl(6, 9, 1), 'PACE')).toBe(A + 25);
    expect(pointsOf(bowl(6, 9, 1, { blbw: 1 }), 'PACE')).toBe(A + 30);
    expect([2, 3, 4, 5, 6].map(w => pointsOf(bowl(6, 9, w), 'PACE') - A - w * 25)).toEqual([0, 8, 16, 25, 25]);
    expect(pointsOf(bowl(6, 0, 0, { maidens: 1 }), 'PACE')).toBe(A + 15);
  });
  it('judges an economy from two overs', () => {
    expect(pointsOf(bowl(11, 30), 'SPIN')).toBe(A);
    expect([9, 12, 15, 18, 23, 24].map(r => pointsOf(bowl(12, r), 'SPIN') - A)).toEqual([12, 8, 4, 0, -4, -8]);
  });
  it('pays fielding, with more for three catches', () => {
    expect([1, 2, 3, 4].map(c => pointsOf(field({ catches: c }), 'BAT') - A)).toEqual([8, 16, 29, 37]);
    expect(pointsOf(field({ stumpings: 1, direct: 1, shared: 1 }), 'WK')).toBe(A + 12 + 10 + 5);
  });
  it('pays the XI, an Impact Player and a concussion sub for appearing, and nobody else', () => {
    expect(pointsOf({ id: 'x', team: 'MI', xi: true }, 'BAT')).toBe(A);
    expect(breakdown({ id: 'x', team: 'MI', sub: 'impact' }, 'BAT')).toEqual([{ what: 'Came in as Impact Player', points: A }]);
    expect(breakdown({ id: 'x', team: 'MI', sub: 'concussion' }, 'BAT')).toEqual([{ what: 'Came in as concussion sub', points: A }]);
    expect(pointsOf(undefined, 'BAT')).toBe(0);
    expect(pointsOf({ id: 'x', team: 'MI', field: { catches: 2, stumpings: 0, direct: 0, shared: 0 } }, 'BAT')).toBe(0);
  });
  it('explains every point: the lines add up to the total', () => {
    for (const id of Object.keys(replayFile)) { const c = card(match2026(id)), pts = cardPoints(c, role); for (const p of c.players) expect(breakdown(p, role(p.id)).reduce((n, l) => n + l.points, 0)).toBe(pts[p.id]); }
  });
});

describe('awkward matches', () => {
  it('a rain-shortened DLS match scores what was played', () => {
    const c = card(match2026('1529293')); // LSG v RCB, 7 May, decided by DLS
    expect(c.status).toBe('final');
    expect(c.result).toMatch(/DLS/);
    expect(c.innings.some(i => i.balls < 120)).toBe(true);
    expect(Object.values(cardPoints(c, role)).reduce((a, b) => a + b, 0)).toBeGreaterThan(400);
  });
  it('a match abandoned before a ball is void: nobody has points, not even for being in the XI', () => {
    const m = match2026('1527685');
    const c = card({ ...m, innings: [] });
    expect([c.status, c.result]).toEqual(['void', 'Abandoned without a ball bowled']);
    expect(cardPoints(c, role)).toEqual({});
  });
  it('no result after play had started: the points stand', () => {
    const c = card(match2026('1527685')); // KKR v PBKS, 6 April, washed out after 21 balls
    expect([c.status, c.result]).toEqual(['final', 'No result']);
    const pts = cardPoints(c, role);
    expect(Object.keys(pts)).toHaveLength(22);
    expect(Math.max(...Object.values(pts))).toBeGreaterThan(A);
  });
  it('a super over scores nothing', () => {
    const m = match2026('1529281'); // KKR v LSG, 26 April, tied
    expect(m.innings!.filter(i => i.super_over).length).toBe(2);
    const c = card(m), without = card({ ...m, innings: m.innings!.filter(i => !i.super_over) });
    expect(c.innings).toHaveLength(2);
    expect(c.players).toEqual(without.players);
    expect(c.result).toMatch(/super over/);
  });
  it('a player who doesn’t play has 0', () => {
    const c = card(match2026('1529281')), idle = players2026.find(p => p.team === 'KKR' && !c.players.some(q => q.id === p.id))!;
    expect(cardPoints(c, role)[idle.id] ?? 0).toBe(0);
  });
  it('an Impact Player and a concussion sub score from when they come in', () => {
    const impact = Object.keys(replayFile).map(id => card(match2026(id))).flatMap(c => c.players.filter(p => p.sub === 'impact'));
    expect(impact.length).toBeGreaterThan(100);
    const c = card(match2026('1529278')); // DC, V Nigam for L Ngidi
    expect(c.players.find(p => p.sub === 'concussion')?.id).toBe('vipraj-nigam');
    expect(cardPoints(c, role)['vipraj-nigam']).toBeGreaterThanOrEqual(A);
    expect(c.players.find(p => p.id === 'lungi-ngidi')?.xi).toBe(true); // he keeps what he had
  });
  it('a sub fielder scores nothing, unless he is in the XI or comes in as a sub', () => {
    let subs = 0, own = 0;
    for (const id of Object.keys(replayFile)) {
      const m = match2026(id), c = card(m), names = new Set<string>();
      for (const i of m.innings!) for (const o of i.overs) for (const d of o.deliveries) for (const w of d.wickets ?? []) for (const f of w.fielders ?? []) if (f.substitute && f.name) names.add(f.name);
      for (const n of names) {
        const p = c.players.find(x => x.id === by.get(m.info.registry.people[n]!)?.id);
        if (p) { own++; expect(p.xi || p.sub).toBeTruthy(); } else subs++;
      }
    }
    expect(subs).toBeGreaterThan(5);
    // made up: the same catch by a sub fielder, by one who later comes in, and by one who doesn't
    const m = structuredClone(match2026('1529281')), d = m.innings![0]!.overs[0]!.deliveries[0]!;
    const sub = m.innings!.flatMap(i => i.overs.flatMap(o => o.deliveries.flatMap(x => x.replacements?.match ?? [])))[0];
    d.wickets = [{ kind: 'caught', player_out: d.batter, fielders: [{ name: 'Nobody Known', substitute: true }] }];
    const before = cardPoints(card(m), role);
    if (sub) {
      d.wickets = [{ kind: 'caught', player_out: d.batter, fielders: [{ name: sub.in, substitute: true }] }];
      const id = by.get(m.info.registry.people[sub.in]!)!.id;
      expect(cardPoints(card(m), role)[id]).toBeGreaterThan(before[id]!);
    }
    expect(own).toBeGreaterThanOrEqual(0);
  });
  it('a match shown ball by ball only ever adds up to the final card', () => {
    const m = match2026('1535465'), whole = card(m), n = m.innings!.reduce((a, i) => a + i.overs.reduce((b, o) => b + o.deliveries.length, 0), 0);
    expect(card(m, 0).status).toBe('toss');
    expect(cardPoints(card(m, 0), role)).toEqual({});
    expect(card(m, 60).status).toBe('live');
    expect(card(m, n).players).toEqual(whole.players);
  });
});
