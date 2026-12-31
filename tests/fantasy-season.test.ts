// The season-long game: gameweeks, transfers and the allowance, boosters, prices, scoring and the table.
import { describe, expect, it } from 'vitest';
import { autoSquad } from '../src/fantasy/auto';
import { GameCore } from '../src/fantasy/game';
import { SEASON, allowance, cost, firstPrice, moves, nextPrice, pickEleven, rollTo, scoreSide, squadOf, weeksOf, type Eleven, type SeasonTeam } from '../src/fantasy/season';
import { MemoryStore } from '../src/fantasy/store';
import { DAY, HOUR, istTime } from '../src/fantasy/time';
import type { Card, Fixture } from '../src/fantasy/types';
import { players2026 } from './helpers/replay';

const T0 = istTime('2026-03-28', '19:30');
const fx = (no: number, day: number, home: string, away: string): Fixture => ({ id: `m${no}`, no, label: `Match ${no}`, start: T0 + day * DAY, home, away, venue: '' });
// three gameweeks; CSK and MI play twice in the first, and KKR and LSG not at all
const FX = [fx(1, 0, 'CSK', 'MI'), fx(2, 2, 'RCB', 'SRH'), fx(3, 4, 'CSK', 'GT'), fx(4, 6, 'MI', 'RR'), fx(5, 7, 'KKR', 'LSG'), fx(6, 9, 'CSK', 'RCB'), fx(7, 14, 'MI', 'SRH'), fx(8, 16, 'DC', 'PBKS')];
const role = (id: string) => players2026.find(p => p.id === id)!.role;

function season(at = T0 - DAY) {
  const clock = { now: at }, store = new MemoryStore(), make = () => new GameCore({ store, now: () => clock.now, mode: 'live', players: players2026 });
  const g = make();
  g.sync({ fixtures: FX });
  /** Play a match: these made this many runs (no other points but playing), everyone else in both sides sat out. */
  const play = (id: string, runs: Record<string, number>, fixed?: number) => {
    const f = FX.find(x => x.id === id)!;
    clock.now = Math.max(clock.now, f.start + 4 * HOUR);
    const card: Card = { match: id, status: 'done', source: 'live', at: clock.now, xi: true, innings: [{ team: f.home!, runs: 1, wickets: 0, balls: 1 }], players: Object.entries(runs).map(([p, r]) => ({ id: p, team: players2026.find(x => x.id === p)!.team, xi: true, bat: { runs: r, balls: 9, fours: 0, sixes: 0, out: false } })) };
    g.sync({ cards: [{ card, ...(fixed ? { fixed } : {}) }] });
  };
  return { g, clock, store, make, play };
}
const first = (g: GameCore): Eleven => { const w = new Map(players2026.map(p => [p.id, p.rating])); return autoSquad(g.season.pool(), p => w.get(p.id)!)!; };
/** Swap `n` of the bench for others of the same role who cost no more. */
function change(g: GameCore, t: Eleven, n: number): Eleven {
  const pool = g.season.pool(), have = new Set(squadOf(t)), out = t.b.slice(0, n);
  const b = t.b.map(id => {
    if (!out.includes(id)) return id;
    const p = [...pool.values()].find(x => !have.has(x.id) && role(x.id) === role(id) && x.credits <= pool.get(id)!.credits && x.team !== pool.get(id)!.team)!;
    have.add(p.id);
    return p.id;
  });
  return { ...t, b };
}

describe('gameweeks', () => {
  it('are seven days from the first match, and lock at their first match', () => {
    expect(weeksOf(FX).map(w => [w.n, w.matches.length, w.lock])).toEqual([[1, 4, FX[0]!.start], [2, 2, FX[4]!.start], [3, 2, FX[6]!.start]]);
  });
});

describe('the squad', () => {
  it('is fifteen on a hundred credits, eight from a side at most, saved until the deadline', () => {
    const { g, clock } = season(), t = first(g);
    expect(squadOf(t)).toHaveLength(15);
    expect(g.season.save('u', { ...t, b: t.b.slice(1) }, null)).toMatch(/15 players/);
    expect(g.season.save('u', { ...t, b: [t.p[0]!, ...t.b.slice(1)] }, null)).toMatch(/twice/);
    expect(g.season.save('u', { ...t, b: ['nobody', ...t.b.slice(1)] }, null)).toMatch(/isn’t in the IPL/);
    expect(g.season.save('u', { ...t, c: t.b[0]! }, null)).toMatch(/captain/);
    const dear = pickEleven([...g.season.pool().values()].sort((a, b) => b.credits - a.credits).slice(0, 60), p => p.credits);
    expect(g.season.save('u', { ...dear, b: dear.b.slice(0, 4) }, null)).toMatch(/Over budget|squad|from/);
    const csk = [...g.season.pool().values()].filter(p => p.team === 'CSK').sort((a, b) => a.credits - b.credits);
    const nine = pickEleven([...csk.slice(0, 11), ...[...g.season.pool().values()].filter(p => p.team === 'MI').sort((a, b) => a.credits - b.credits).slice(0, 4)], p => -p.credits);
    expect(g.season.save('u', nine, null)).toMatch(/8 from CSK|squad/);
    expect(g.season.save('u', t, 'wild')).toMatch(/later/);
    expect(g.season.save('u', t, null)).toBeNull();
    clock.now = FX[0]!.start;
    expect(g.season.open()!.n).toBe(2);
    expect(g.season.save('u', change(g, t, 1), null)).toBeNull(); // counts for gameweek 2
    expect(g.season.lockedTeam(1, 'u')!.b).toEqual(t.b);
  });
  it('starts everyone affordable: the average fifteen fits, the best doesn’t', () => {
    const c = players2026.map(p => firstPrice(p.rating)).sort((a, b) => b - a);
    expect(c.reduce((a, b) => a + b, 0) / c.length * 15).toBeLessThan(100);
    expect(c.slice(0, 15).reduce((a, b) => a + b, 0)).toBeGreaterThan(130);
  });
});

describe('transfers', () => {
  it('are free twice a gameweek, then come out of the allowance', () => {
    const { g, clock } = season(), t = first(g);
    g.season.save('u', t, null);
    g.season.save('u', change(g, t, 4), null); // before the first deadline nothing counts
    expect(g.season.mine('u').used).toBe(0);
    g.season.save('u', t, null);
    clock.now = FX[0]!.start + HOUR;
    const t2 = change(g, t, 4);
    expect(g.season.save('u', t2, null)).toBeNull();
    expect([moves(t2, t), g.season.mine('u').used]).toEqual([4, 2]);
    expect(g.season.save('u', t, null)).toBeNull(); // taking them back costs nothing
    expect(g.season.mine('u').used).toBe(0);
    g.season.save('u', t2, null);
    clock.now = FX[4]!.start + HOUR;
    expect(g.season.mine('u')).toMatchObject({ used: 2, gw: 3 });
    g.season.save('u', change(g, t2, 3), null);
    expect(g.season.mine('u').used).toBe(3);
  });
  it('stop when the allowance is gone', () => {
    const { g, clock, store } = season(), t = first(g);
    g.season.save('u', t, null);
    clock.now = FX[0]!.start + HOUR;
    store.set('s:u', { ...store.get<SeasonTeam>('s:u')!, used: SEASON.allowance - 1 });
    expect(g.season.save('u', change(g, t, 4), null)).toMatch(/2 transfers.*1 left/);
    expect(g.season.save('u', change(g, t, 3), null)).toBeNull();
    expect(g.season.save('u', change(g, t, 4), 'wild')).toBeNull();
  });
  it('give a late joiner the allowance without the weeks already played', () => {
    expect([allowance(1, 10), allowance(4, 10), allowance(10, 10)]).toEqual([30, 21, 3]);
    const { g, clock } = season();
    clock.now = FX[4]!.start + HOUR;
    g.tick();
    expect(g.season.save('late', first(g), null)).toBeNull();
    expect(g.season.mine('late')).toMatchObject({ allowance: 10, used: 0, gw: 3 });
    expect(g.season.lockedTeam(2, 'late')).toBeNull();
  });
});

describe('boosters', () => {
  it('Wildcard: any number of transfers, once', () => {
    const { g, clock } = season(), t = first(g);
    g.season.save('u', t, null);
    clock.now = FX[0]!.start + HOUR;
    const t2 = change(g, t, 4);
    expect(g.season.save('u', t2, 'wild')).toBeNull();
    expect(g.season.mine('u').used).toBe(0);
    clock.now = FX[4]!.start + HOUR;
    expect(g.season.mine('u').team).toMatchObject({ b: t2.b, boost: null, boosts: { wild: 2 } });
    expect(g.season.save('u', t2, 'wild')).toMatch(/have used/);
  });
  it('Free Hit: one gameweek, then the old squad comes back', () => {
    const { g, clock } = season(), t = first(g);
    g.season.save('u', t, null);
    clock.now = FX[0]!.start + HOUR;
    const bank = g.season.mine('u').team!.bank, t2 = change(g, t, 4);
    g.season.save('u', t2, 'hit');
    clock.now = FX[4]!.start + HOUR; g.tick();
    expect(g.season.lockedTeam(2, 'u')!.b).toEqual(t2.b);
    expect(g.season.mine('u').team).toMatchObject({ b: t.b, p: t.p, bank, used: 0 });
  });
  it('Triple Captain: three times his points, and transfers still count', () => {
    const t = { p: ['a'], b: [], c: 'a', v: 'b' } as unknown as Eleven;
    expect(cost({ ...t, base: { ...t, p: ['x', 'y', 'z'], bank: 0 }, boost: 'triple', b: ['b', 'c', 'd', 'e'] })).toBe(3);
  });
});

describe('a gameweek’s points', () => {
  const ids = first(season().g), pool = new Map(players2026.map(p => [p.id, p])), all = squadOf(ids);
  const w = (pts: Record<string, number>, left: string[] = []) => ({ by: new Map(Object.entries(pts)), played: new Set(Object.keys(pts)), left: new Set(left) });
  const ones = (...not: string[]) => Object.fromEntries(all.filter(x => !not.includes(x)).map(x => [x, 10]));
  it('are all eleven’s, with the captain double, the vice-captain half more, and Triple Captain three times', () => {
    expect(scoreSide(ids, w(ones()), pool)).toMatchObject({ p: 9 * 10 + 20 + 15, c: 20, swaps: [] });
    expect(scoreSide({ ...ids, t: true }, w(ones()), pool)).toMatchObject({ p: 9 * 10 + 30 + 15, c: 30 });
  });
  it('bring the bench in only once someone can no longer play', () => {
    const out = ids.p.find(x => x !== ids.c && x !== ids.v)!;
    expect(scoreSide(ids, w(ones(out), [out]), pool).swaps).toEqual([]);
    const s = scoreSide(ids, w(ones(out)), pool);
    expect(s.swaps[0]?.out).toBe(out);
    expect(s.p).toBe(9 * 10 + 20 + 15);
  });
  it('hand the armband over if the captain never plays', () => {
    expect(scoreSide(ids, w(ones(ids.c)), pool)).toMatchObject({ double: ids.v, half: null });
    expect(scoreSide(ids, w(ones(ids.c), [ids.c]), pool)).toMatchObject({ double: ids.c, half: ids.v });
  });
});

describe('prices', () => {
  it('move a little after a gameweek, and never far', () => {
    expect(nextPrice(6, 6, [])).toBe(6);
    expect(nextPrice(6, 6, [90, 90])).toBe(6.3);
    expect(nextPrice(6, 6, [0])).toBe(5.7);
    let p = 6;
    for (let i = 0; i < 9; i++) p = nextPrice(p, 6, [150]);
    expect(p).toBe(7);
    for (let i = 0; i < 9; i++) p = nextPrice(p, 4.2, [0]);
    expect(p).toBe(4);
  });
  it('move once, when the gameweek is over, and a correction later doesn’t move them again', () => {
    const { g, play } = season(), who = 'ruturaj-gaikwad', before = g.season.prices()[who]!;
    play('m1', { [who]: 100 }); play('m2', {}); play('m3', { [who]: 100 });
    expect(g.season.prices()[who]).toBe(before);
    play('m4', {});
    const after = g.season.prices()[who]!;
    expect(after).toBeGreaterThan(before);
    expect(g.season.info().moved[who]).toBeCloseTo(after - before);
    play('m3', { [who]: 0 }, 1);
    expect(g.season.prices()[who]).toBe(after);
  });
});

describe('the season table', () => {
  it('adds up gameweeks, live ones too, and takes corrections', () => {
    const { g, play, make, clock } = season(), stars = ['ruturaj-gaikwad', 'rohit-sharma'], value = new Map(players2026.map(p => [p.id, p.rating]));
    const t = { ...autoSquad(g.season.pool(), p => value.get(p.id)! + (stars.includes(p.id) ? 50 : 0), stars)!, c: stars[0]!, v: stars[1]! }, cap = { id: t.c }; // CSK and MI meet in match 1
    g.season.save('u', t, null);
    clock.now += 1000;
    g.season.save('v', { ...t, c: t.v, v: t.c }, null);
    const home = (id: string) => FX.find(f => { const x = players2026.find(p => p.id === id)!.team; return f.home === x || f.away === x; })!;
    const m = home(cap.id), one = 5 + 40 + 4; // in the XI, forty runs, reached 25
    // the other captain plays too, and makes nothing: five points for being in the XI
    const runs = (f: Fixture, n: number) => ({ ...(f === m ? { [cap.id]: n } : {}), ...(f === home(t.v) ? { [t.v]: 0 } : {}) });
    const total = (u: string) => g.season.table().find(r => r.u === u)!;
    play('m1', runs(m, 40));
    expect([total('u').p, total('v').p, total('u').rank]).toEqual([one * 2 + 7.5, one * 1.5 + 10, 1]); // the week is still on
    for (const f of FX.slice(1)) play(f.id, runs(f, 40));
    const two = 5 + 60 + 10;
    play(m.id, runs(m, 60), clock.now);
    expect(total('u').p).toBe(two * 2 + 7.5);
    expect(make().season.table().map(r => [r.u, r.p])).toEqual([['u', two * 2 + 7.5], ['v', two * 1.5 + 10]]);
    expect(g.season.open()).toBeNull();
    expect(g.season.save('u', t, null)).toMatch(/over/);
  });
  it('keeps a team that nobody touched playing every week', () => {
    const { g, clock } = season(), t = first(g);
    g.season.save('u', t, null);
    clock.now = FX[6]!.start; g.tick();
    for (const n of [1, 2, 3]) expect(g.season.lockedTeam(n, 'u')!.p).toEqual(t.p);
    expect(rollTo({ ...t, bank: 1, gw: 1, joined: 1, base: null, used: 0, boost: 'triple', boosts: {}, at: 0 }, 3)).toMatchObject({ boost: null, boosts: { triple: 1 }, used: 0 });
  });
});
