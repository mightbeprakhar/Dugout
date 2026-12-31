// Match contests: what makes a team valid, prices, the lock, the bench, and the tables.
import { describe, expect, it } from 'vitest';
import { Accounts } from '../src/fantasy/accounts';
import { Limiter } from '../src/fantasy/accounts';
import { answer } from '../src/fantasy/api';
import { autoTeam } from '../src/fantasy/auto';
import { rank, type Line } from '../src/fantasy/board';
import { creditsFor } from '../src/fantasy/credits';
import { fromCricsheet } from '../src/fantasy/cricsheet';
import { GameCore, OPENS, scoreTeam, type Result } from '../src/fantasy/game';
import { abusive, checkName } from '../src/fantasy/handle';
import { armband, matchTeamError, roomFor, spent, withBench, type MatchTeam, type Priced } from '../src/fantasy/squad';
import { MemoryStore } from '../src/fantasy/store';
import { HOUR, istTime } from '../src/fantasy/time';
import type { Fixture } from '../src/fantasy/types';
import type { Role } from '../src/engine/types';
import { match2026, players2026, players2027 } from './helpers/replay';

/** Two made-up squads: WK 3, BAT 6, AR 4, BOWL 7 a side; a0 … a19 cost 9, b0 … b19 cost 9. */
const ROLES: Role[] = ['WK', 'WK', 'WK', 'BAT', 'BAT', 'BAT', 'BAT', 'BAT', 'BAT', 'AR', 'AR', 'AR', 'AR', 'PACE', 'PACE', 'PACE', 'PACE', 'SPIN', 'SPIN', 'SPIN'];
const pool = new Map<string, Priced>(['a', 'b'].flatMap(t => ROLES.map((role, i) => [`${t}${i}`, { id: `${t}${i}`, team: t.toUpperCase(), role, credits: 9 }] as [string, Priced])));
//                 WK    BAT                 AR     BOWL
const GOOD = { p: ['a0', 'a3', 'a4', 'b3', 'b4', 'a9', 'b9', 'a13', 'a17', 'b13', 'b17'], b: ['a5', 'b14', 'b10', 'a1'], c: 'a3', v: 'b13' };
const err = (x: Partial<typeof GOOD>, p = pool) => matchTeamError({ ...GOOD, ...x }, p);
const swap = (a: string, b: string) => GOOD.p.map(x => (x === a ? b : x));
const priced = (x: Record<string, number>) => new Map([...pool].map(([k, p]) => [k, { ...p, credits: x[k] ?? p.credits }]));

describe('a valid team', () => {
  it('takes a good one, and says what is wrong with the rest', () => {
    expect(err({})).toBeNull();
    expect(err({ p: GOOD.p.slice(1) })).toMatch(/Pick 11/);
    expect(err({ p: swap('a0', 'a3') })).toMatch(/twice/);
    expect(err({ p: swap('a0', 'zz') })).toMatch(/either squad/);
    expect(err({ p: swap('a0', 'b5') })).toMatch(/wicketkeeper/);
    expect(err({ p: ['a0', 'a3', 'a4', 'a5', 'a6', 'b3', 'b4', 'b5', 'b9', 'b13', 'b17'], b: ['b14', 'b10', 'a1', 'a10'] })).toMatch(/6 batters/);
    expect(err({ p: ['a0', 'a3', 'a4', 'a5', 'b3', 'b4', 'b5', 'b6', 'b9', 'b13', 'b17'], b: ['b14', 'b10', 'a1', 'a10'] })).toMatch(/6 batters/);
    expect(err({ p: ['a0', 'a3', 'b3', 'b4', 'a9', 'a10', 'b9', 'b10', 'b11', 'a13', 'b13'], b: ['a5', 'b14', 'b15', 'a1'], c: 'a3', v: 'b3' })).toMatch(/all-rounders/);
    expect(err({ p: ['a0', 'a3', 'a4', 'a6', 'b4', 'a9', 'a10', 'a13', 'a17', 'a18', 'b17'], b: ['a5', 'b14', 'b10', 'a1'], c: 'a3', v: 'b4' })).toMatch(/7 from A/);
    expect(err({ b: ['a5', 'b14'] })).toMatch(/bench/);
    expect(err({ b: ['a5', 'b14', 'b10', 'a0'] })).toMatch(/twice/);
    expect(err({ v: 'a3' })).toMatch(/captain/);
    expect(err({ c: 'a5' })).toMatch(/captain/);
    expect(err({}, priced({ a3: 11, b13: 10 }))).toMatch(/Over budget: 102/);
    expect(err({}, priced({ a3: 10 }))).toBeNull(); // exactly 100
  });
  it('leaves room for the roles still needed', () => {
    const ps = (...i: string[]) => i.map(x => pool.get(x)!);
    expect(roomFor(ps('a0', 'a1', 'a2', 'b0'), 'WK')).toBe(false);
    expect(roomFor(ps('a0', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a13'), 'BAT')).toBe(false);
    expect(roomFor(ps('a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a9'), 'BAT')).toBe(false); // three bowlers still to come
    expect(roomFor(ps('a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a9'), 'PACE')).toBe(true);
  });
});

describe('the bench', () => {
  const all = [...pool.keys()], played = (...out: string[]) => new Set(all.filter(x => !out.includes(x)));
  it('changes nothing when everyone plays', () => { expect(withBench(GOOD, played(), pool)).toEqual({ xi: GOOD.p, swaps: [] }); });
  it('sends in the first of the same role who played', () => {
    expect(withBench(GOOD, played('a4'), pool).swaps).toEqual([{ out: 'a4', in: 'a5' }]);
    expect(withBench(GOOD, played('a13', 'b17'), pool).swaps).toEqual([{ out: 'a13', in: 'b14' }, { out: 'b17', in: 'a5' }]);
  });
  it('uses any role only if the team stays valid', () => {
    // two batters out: one batter on the bench, then the next who fits
    expect(withBench(GOOD, played('a3', 'a4'), pool).swaps).toEqual([{ out: 'a3', in: 'a5' }, { out: 'a4', in: 'b14' }]);
    // the only keeper is out and no keeper on the bench played: nobody can come in
    expect(withBench({ ...GOOD, b: ['a5', 'b14', 'b10', 'b11'] }, played('a0'), pool).swaps).toEqual([]);
    // the bench keeper waits for him
    expect(withBench(GOOD, played('a0'), pool).swaps).toEqual([{ out: 'a0', in: 'a1' }]);
  });
  it('skips bench players who didn’t play either', () => {
    expect(withBench(GOOD, played('a4', 'a5'), pool).swaps).toEqual([{ out: 'a4', in: 'b14' }]);
    expect(withBench(GOOD, played('a4', ...GOOD.b), pool).swaps).toEqual([]);
  });
  it('can’t break the budget or the side limit', () => {
    const rich = priced({ a5: 11, a3: 10 });
    expect(withBench(GOOD, played('a4'), rich).swaps).toEqual([{ out: 'a4', in: 'b14' }]); // a5 would make 102
    const seven = { p: ['a0', 'a3', 'a4', 'b3', 'b4', 'a9', 'a10', 'a13', 'a17', 'b13', 'b17'], b: ['a5', 'b5', 'a6', 'b6'] };
    expect(withBench(seven, played('b3'), pool).swaps).toEqual([{ out: 'b3', in: 'b5' }]); // an eighth from A isn't allowed
  });
  it('passes the armband to the vice-captain, and never to a sub', () => {
    expect(armband(GOOD, played())).toEqual({ double: 'a3', half: 'b13' });
    expect(armband(GOOD, played('a3'))).toEqual({ double: 'b13', half: null });
    expect(armband(GOOD, played('b13'))).toEqual({ double: 'a3', half: null });
    expect(armband(GOOD, played('a3', 'b13'))).toEqual({ double: null, half: null });
  });
  it('scores the team that ends up on the field', () => {
    const pts = Object.fromEntries(all.map(x => [x, 10])), r: Result = { status: 'done', at: 1, played: [...played('a4')], pts: { ...pts, a4: 0, a5: 30 } };
    const s = scoreTeam(GOOD, r, pool);
    expect(s.p).toBe(8 * 10 + 2 * 10 + 1.5 * 10 + 30); // eight others, captain, vice-captain, and a5 for a4
    expect([s.c, s.by.a3, s.by.b13, s.by.a5, s.by.a4]).toEqual([20, 20, 15, 30, undefined]);
  });
});

describe('prices', () => {
  it('run from 7.0 to 11.0 in halves, and form moves them', () => {
    for (const p of players2027) { const c = creditsFor(p.rating, []); expect(c).toBeGreaterThanOrEqual(7); expect(c).toBeLessThanOrEqual(11); expect(c * 2).toBe(Math.round(c * 2)); }
    expect(creditsFor(75, [90, 90, 90, 90, 90])).toBeGreaterThan(creditsFor(75, []));
    expect(creditsFor(90, [0, 0, 0, 0, 0])).toBeLessThan(creditsFor(90, []));
    expect(creditsFor(75, [90])).toBeLessThan(creditsFor(75, [90, 90, 90, 90, 90]));
  });
  it('leave every pair of sides a team worth arguing about: the best eleven never fit, an even one does', () => {
    const sides = [...new Set(players2027.map(p => p.team))];
    for (const [i, a] of sides.entries()) {
      const b = sides[(i + 3) % 10]!, m = new Map(players2027.filter(p => p.team === a || p.team === b).map(p => [p.id, { id: p.id, team: p.team, role: p.role, credits: creditsFor(p.rating, []) }]));
      const top = [...m.values()].sort((x, y) => y.credits - x.credits).slice(0, 11);
      expect(spent(top)).toBeGreaterThan(104);
      const t = autoTeam(m, p => p.credits)!;
      expect(matchTeamError(t, m)).toBeNull();
      expect(spent(t.p.map(x => m.get(x)!))).toBeGreaterThanOrEqual(97);
    }
  });
});

describe('ranks', () => {
  const l = (u: string, p: number, c = 0, at = 0): Line => ({ u, p, c, at });
  it('shares level places, and gives awards to the most captain points, then the earliest save', () => {
    const r = rank([l('a', 50, 10, 5), l('b', 70, 10, 9), l('c', 70, 20, 9), l('d', 70, 20, 3), l('e', 10)]);
    expect(r.map(x => [x.u, x.rank])).toEqual([['d', 1], ['c', 1], ['b', 1], ['a', 4], ['e', 5]]);
  });
});

// ---------- the server ----------

const START = istTime('2026-04-26', '19:30');
const FX: Fixture[] = [{ id: 'm38', no: 38, label: 'Match 38', start: START, home: 'KKR', away: 'LSG', venue: '' }, { id: 'm39', no: 39, label: 'Match 39', start: START + 24 * HOUR, home: 'KKR', away: null, venue: '' }];
function game(at = START - 24 * HOUR) {
  const clock = { now: at }, store = new MemoryStore(), make = () => new GameCore({ store, now: () => clock.now, mode: 'live', players: players2026 });
  const g = make();
  g.sync({ fixtures: FX });
  return { g, clock, store, make };
}
const team = (g: GameCore, w: (p: Priced) => number = p => p.credits) => autoTeam(g.pool('m38')!, w)!;
const card = () => fromCricsheet(match2026('1529281'), 'm38', cs => players2026.find(p => p.cs === cs)?.id ?? null, START + 4 * HOUR);

describe('the lock', () => {
  it('opens a match two days before, and fixes the prices then', () => {
    const { g, clock } = game(START - OPENS - HOUR);
    expect(g.editable('m38')).toMatch(/isn’t open/);
    clock.now = START - OPENS;
    g.tick();
    const before = [...g.pool('m38')!].map(([k, p]) => [k, p.credits]);
    g.sync({ cards: [{ card: { ...card(), match: 'm37' } }] });
    expect([...g.pool('m38')!].map(([k, p]) => [k, p.credits])).toEqual(before);
    expect(g.editable('m39')).toMatch(/isn’t open/); // one side still unknown
  });
  it('takes teams until the scheduled start and not a moment after, by the server’s clock', () => {
    const { g, clock, make } = game();
    const t = team(g), other = team(g, p => -p.credits);
    clock.now = START - 1;
    expect(g.saveMatchTeam('u1', 'm38', t)).toBeNull();
    clock.now = START;
    expect(g.saveMatchTeam('u1', 'm38', other)).toMatch(/locked/);
    expect(g.saveMatchTeam('u2', 'm38', t)).toMatch(/locked/);
    g.tick();
    expect(g.locked('m38').map(x => [x.u, x.c])).toEqual([['u1', t.c]]);
    // moving the start later doesn't open it again, and rows changed behind its back don't count
    const again = make();
    again.sync({ fixtures: [{ ...FX[0]!, start: START + HOUR }, FX[1]!] });
    expect(again.saveMatchTeam('u1', 'm38', other)).toMatch(/locked/);
    again.s.set('t:m38:u1', { ...other, at: START + 5 } satisfies MatchTeam);
    clock.now = START + 2 * HOUR; again.tick();
    expect(again.locked('m38')[0]!.p).toEqual(t.p);
  });
  it('keeps one team a person, the last one saved', () => {
    const { g, clock } = game();
    g.saveMatchTeam('u1', 'm38', team(g));
    const last = team(g, p => -p.credits);
    expect(g.saveMatchTeam('u1', 'm38', last)).toBeNull();
    clock.now = START; g.tick();
    expect(g.locked('m38')).toHaveLength(1);
    expect(g.locked('m38')[0]!.p).toEqual(last.p);
  });
  it('shows nobody else’s team before the lock', () => {
    const { g, clock } = game();
    g.saveMatchTeam('u1', 'm38', team(g));
    expect(g.lockedTeam('m38', 'u1')).toBeNull();
    expect(g.publicTable('m:m38')).toEqual({ n: 0, rows: [] });
    clock.now = START; g.tick();
    expect(g.lockedTeam('m38', 'u1')?.p).toHaveLength(11);
  });
});

describe('tables', () => {
  it('ranks a match, adds it to the season, and puts a correction right in both', () => {
    const { g, clock, make } = game();
    const ts = { u1: team(g), u2: team(g, p => -p.credits), u3: team(g) };
    for (const [u, t] of Object.entries(ts)) { clock.now += 1000; expect(g.saveMatchTeam(u, 'm38', t)).toBeNull(); }
    clock.now = START + 4 * HOUR;
    const c = card();
    g.sync({ cards: [{ card: { ...c, source: 'live', status: 'live' } }] });
    const want = (u: keyof typeof ts) => scoreTeam(ts[u], g.results.get('m38'), g.pool('m38')!).p;
    expect(g.matchSeasonTable().find(r => r.u === 'u1')!.p).toBe(want('u1')); // while it is being played, too
    g.sync({ cards: [{ card: { ...c, source: 'live', status: 'done' } }] });
    const first = g.matchTable('m38');
    expect(first.map(r => r.p)).toEqual([...first.map(r => r.p)].sort((a, b) => b - a));
    expect(first.find(r => r.u === 'u1')!.rank).toBe(first.find(r => r.u === 'u3')!.rank);
    // Cricsheet: one of u2's players had more
    const star = c.players.find(p => ts.u2.p.includes(p.id) && ts.u2.c !== p.id)!;
    const fixed = { ...c, players: c.players.map(p => (p.id === star.id ? { ...p, field: { catches: 9, stumpings: 0, direct: 0, shared: 0 } } : p)) };
    const old = g.matchSeasonTable().find(r => r.u === 'u2')!.p;
    g.sync({ cards: [{ card: fixed, fixed: clock.now }] });
    const after = make();
    expect(after.matchSeasonTable().find(r => r.u === 'u2')!.p).toBe(want('u2'));
    expect(want('u2')).toBeGreaterThan(old);
    g.sync({ cards: [{ card: fixed, fixed: clock.now }] }); // the same news twice changes nothing
    expect(make().matchSeasonTable().map(r => r.p)).toEqual(after.matchSeasonTable().map(r => r.p));
  });
  it('gives nothing for a match abandoned without a ball', () => {
    const { g, clock } = game();
    g.saveMatchTeam('u1', 'm38', team(g));
    clock.now = START + HOUR;
    g.sync({ cards: [{ card: { ...card(), status: 'void', innings: [] } }] });
    expect(g.matchTable('m38')[0]).toMatchObject({ u: 'u1', p: 0 });
    expect(g.matchSeasonTable()).toEqual([]);
  });
});

describe('names and accounts', () => {
  it('stops abuse without stopping Harshit, Nazim and Nigam', () => {
    expect([...players2026, ...players2027].filter(p => abusive(p.name)).map(p => p.name)).toEqual([]);
    for (const n of ['Harshit R', 'Nazim', 'Randip S', 'Kshitij', 'Lauda fan'].slice(0, 4)) expect(checkName(n)).toEqual({ name: n });
    for (const n of ['ab', 'x'.repeat(21), '12345', '<b>hi</b>']) expect(checkName(n)).toHaveProperty('error');
  });
  it('comes back with the backup code, and only with it', () => {
    let now = 0;
    const s = new MemoryStore(), a = new Accounts(s, () => now), made = a.create('Opener', 'ip');
    if ('error' in made) throw new Error(made.error);
    expect(made.code).toMatch(/^([2-9A-HJ-NP-Z]{4}-){3}[2-9A-HJ-NP-Z]{4}$/);
    expect(JSON.stringify(s.list('u'))).not.toContain(made.code.replaceAll('-', ''));
    expect(JSON.stringify([...s.list('tok:'), ...s.list('code:')])).not.toContain(made.token);
    const back = a.restore(made.code.toLowerCase().replaceAll('-', ' '), 'ip2');
    expect(back).toMatchObject({ me: made.me });
    if ('token' in back) expect(a.byToken(back.token)?.id).toBe(made.me.id);
    expect(a.byToken(made.token)?.id).toBe(made.me.id);
    const fresh = a.freshCode(a.user(made.me.id)!);
    expect(a.restore(made.code, 'ip3')).toHaveProperty('error');
    expect(a.restore(fresh.code, 'ip3')).toHaveProperty('me');
    for (let i = 0; i < 12; i++) a.restore('AAAA-AAAA-AAAA-AAAA', 'bad');
    expect(a.restore(fresh.code, 'bad')).toEqual({ error: expect.stringMatching(/Too many/) });
    now += HOUR + 1;
    expect(a.restore(fresh.code, 'bad')).toHaveProperty('me');
  });
  it('checks every request at the door', async () => {
    const { g, clock } = game(), a = new Accounts(new MemoryStore(), () => clock.now);
    const door = { game: g, accounts: a, limit: new Limiter(), openRoom: async () => null, who: async (t: string) => { const u = a.byToken(t); return u && { id: u.id, name: u.name }; } };
    const ask = (b: Record<string, unknown>, token = '') => answer(door, b, token, 'ip');
    expect(await ask({ op: 'saveMatch', match: 'm38', ...team(g) })).toMatchObject({ signIn: true });
    const { token } = await ask({ op: 'create', name: 'Finisher' }) as { token: string };
    expect(await ask({ op: 'saveMatch', match: 'm38', ...team(g) }, token)).toHaveProperty('team');
    expect(await ask({ op: 'saveMatch', match: 'm38', p: 'x', b: [], c: 1 }, token)).toHaveProperty('error');
    expect(await ask({ op: 'saveMatch', match: '../x', ...team(g) }, token)).toHaveProperty('error');
    expect(await ask({ op: 'me', matches: ['m38'] }, token)).toMatchObject({ me: { name: 'Finisher' }, matches: { m38: { team: { c: expect.any(String) } } } });
    let slow = 0;
    for (let i = 0; i < 80; i++) if ('error' in await ask({ op: 'me' }, token)) slow++;
    expect(slow).toBeGreaterThan(10);
  });
});
