// Fantasy auction leagues: the auction season itself, seats in the room, squads, elevens, trades, pickups, tables and awards.
import { describe, expect, it } from 'vitest';
import '../src/data/all';
import { getSeason, getSeasonMeta } from '../src/data/load';
import { CLUBS, leagueSeason } from '../src/data/league';
import { createAuction, estimateRating, simulateUntil } from '../src/engine/auction';
import { VETO, nextWaiver, type RoomResult, type RoomSetup } from '../src/fantasy/auction';
import { GameCore } from '../src/fantasy/game';
import type { League } from '../src/fantasy/leagues';
import { countRoles, roleError } from '../src/fantasy/squad';
import { MemoryStore } from '../src/fantasy/store';
import { DAY, HOUR, istTime } from '../src/fantasy/time';
import type { Card, Fixture } from '../src/fantasy/types';
import { RoomCore, type Scheduler } from '../src/room/core';
import { players2026, players2027 } from './helpers/replay';
import { leagueRules, withLeagueRules } from '../src/data/leagueAuction';

const T0 = istTime('2027-03-27', '19:30');
const fx = (no: number, day: number, home: string, away: string): Fixture => ({ id: `m${no}`, no, label: `Match ${no}`, start: T0 + day * DAY, home, away, venue: '' });
const FX = [fx(1, 0, 'CSK', 'MI'), fx(2, 2, 'RCB', 'SRH'), fx(3, 7, 'KKR', 'LSG'), fx(4, 9, 'CSK', 'GT'), fx(5, 14, 'DC', 'PBKS')];

function world(at = T0 - 5 * DAY, mode: 'live' | 'practice' = 'live') {
  const clock = { now: at }, store = new MemoryStore(), players = mode === 'practice' ? players2026 : players2027;
  const make = () => new GameCore({ store, now: () => clock.now, mode, players }), g = make();
  g.sync({ fixtures: FX });
  const play = (id: string, runs: Record<string, number>, status: Card['status'] = 'done', fixed?: number) => {
    const f = FX.find(x => x.id === id)!;
    clock.now = Math.max(clock.now, f.start + 4 * HOUR);
    g.sync({ cards: [{ ...(fixed ? { fixed } : {}), card: { match: id, status, source: 'live', at: clock.now, xi: true, innings: [{ team: f.home!, runs: 1, wickets: 0, balls: 1 }], players: Object.entries(runs).map(([p, r]) => ({ id: p, team: players.find(x => x.id === p)!.team, xi: true, bat: { runs: r, balls: 9, fours: 0, sixes: 0, out: false } })) } }] });
  };
  return { g, clock, store, make, play, players };
}
/** A league of `n` with squads bought in a computer-only auction. */
function league(w: ReturnType<typeof world>, n = 4) {
  const { g } = w, us = Array.from({ length: n }, (_, i) => `u${i}`);
  us.forEach((u, i) => g.meet({ id: u, name: `Owner ${i}` }));
  const l = g.leagues.create('u0', 'Sunday XI', 'auction') as League;
  g.auction.start(l, { squad: 16, purseLakh: 7500 });
  for (const u of us.slice(1)) expect(typeof g.leagues.join(u, l.code)).toBe('object');
  const setup = g.auction.open('u0', g.leagues.get(l.code)!) as RoomSetup;
  expect(g.auction.auctioned(l.code, bought(setup))).toBeNull();
  return { l: g.leagues.get(l.code)!, code: l.code, us, setup, a: () => g.auction.get(l.code)!, ids: (u: string) => g.auction.get(l.code)!.squads[u]!.map(p => p.id) };
}
function bought(setup: RoomSetup, seed = 's'): RoomResult {
  const data = withLeagueRules(getSeason(setup.season), setup.league), s = createAuction(data, { realism: 0, humans: [] }, seed);
  simulateUntil(data, s, () => false);
  return { room: setup.room, squads: Object.fromEntries(Object.values(s.teams).map(t => [t.id, t.squad.map(p => ({ id: p.playerId, lakh: p.priceLakh! }))])) };
}

describe('the auction’s season', () => {
  it('has the players in real IPL squads, and nobody else', () => {
    for (const [year, players] of [[2027, players2027], [2026, players2026]] as const) {
      const pool = getSeason(leagueSeason(year)).pool.map(p => p.id).sort();
      expect(pool).toEqual(players.filter(p => !p.joined).map(p => p.id).sort());
    }
  });
  it('has neutral clubs with no history, prices or real results in it', () => {
    const d = getSeason(leagueSeason(2027));
    expect(d.teams.map(t => t.id)).toEqual(CLUBS.map(c => c.id));
    const real = getSeason(2027).teams.map(t => t.id);
    expect(d.teams.some(t => real.includes(t.id) || t.retained.length)).toBe(false);
    expect(d.results).toEqual([]);
    expect(getSeasonMeta(leagueSeason(2027)).teams).toHaveLength(10);
  });
  it('rates each player as the season’s own auction does', () => {
    const d = getSeason(leagueSeason(2027)), real = getSeason(2027), p = real.pool.find(x => real.results.some(r => r.playerId === x.id))!;
    expect(d.pool.find(x => x.id === p.id)!.rating).toBe(Math.round(estimateRating(real, p)));
  });
  it('offers enough of every role for any number of clubs', () => {
    for (const n of [4, 7, 10]) for (const squad of [15, 20]) {
      const d = withLeagueRules(getSeason(leagueSeason(2027)), { clubs: CLUBS.slice(0, n).map(c => c.id), squad, purseLakh: 7500 }), c = countRoles(d.pool);
      expect(d.pool.length).toBeGreaterThanOrEqual(Math.min(n * squad, getSeason(leagueSeason(2027)).pool.length));
      expect(c.WK).toBeGreaterThanOrEqual(n);
      expect(c.BAT).toBeGreaterThanOrEqual(3 * n);
      expect(c.BOWL).toBeGreaterThanOrEqual(3 * n);
      expect(new Set(d.pool.map(p => p.lot)).size).toBe(d.pool.length);
    }
  });
  it('keeps the rules inside what is allowed: squads of 15 to 20, eight from overseas', () => {
    expect(leagueRules({ squad: 99, purseLakh: 1 })).toMatchObject({ squad: 20, purseLakh: 7500 });
    expect(leagueRules({ squad: 3 }).squad).toBe(15);
    for (const n of [4, 10]) {
      const d = withLeagueRules(getSeason(leagueSeason(2027)), { clubs: CLUBS.slice(0, n).map(c => c.id), squad: 18, purseLakh: 7500 });
      for (let i = 0; i < 3; i++) {
        const s = createAuction(d, { realism: 0, humans: [] }, `r${i}`);
        simulateUntil(d, s, () => false);
        for (const t of Object.values(s.teams)) {
          expect(t.squad.length).toBeGreaterThanOrEqual(15);
          expect(t.squad.length).toBeLessThanOrEqual(18);
          expect(t.squad.filter(p => p.overseas).length).toBeLessThanOrEqual(8);
          expect(t.purseLakh).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

describe('the room', () => {
  const room = () => {
    let now = 0; const q: { at: number; fn: () => void; id: number }[] = []; let n = 0;
    const scheduler: Scheduler = { now: () => now, set: (fn, ms) => { q.push({ at: now + ms, fn, id: ++n }); return n; }, clear: h => { const i = q.findIndex(x => x.id === h); if (i >= 0) q.splice(i, 1); } };
    const pass = (ms: number) => { const end = now + ms; for (;;) { q.sort((a, b) => a.at - b.at); if (!q[0] || q[0].at > end) break; const x = q.shift()!; now = x.at; x.fn(); } now = end; };
    const core = new RoomCore({ id: 'abc', scheduler, random: () => 0.5, seed: 1 });
    const clubs = CLUBS.slice(0, 4).map(c => c.id);
    expect(core.leagueAuction({ season: leagueSeason(2027), league: { code: 'ABC234', mode: 'live', clubs, squad: 15, purseLakh: 6000 }, owners: ['a', 'b', 'c'].map((id, i) => ({ id, name: `Owner ${id}`, club: clubs[i]!, host: id === 'a' })) })).toBeNull();
    return { core, pass, clubs };
  };
  it('has a seat for every owner, and lets nobody else hold a club', () => {
    const { core, clubs } = room();
    expect(core.connect('b', 'Someone else')).toBeNull();
    expect(core.members.find(m => m.id === 'b')).toMatchObject({ team: clubs[1], name: 'Owner b' });
    expect(core.connect('stranger', 'Stranger')).toBeNull();
    expect(core.members.find(m => m.id === 'stranger')).toMatchObject({ role: 'spectator', team: null });
    expect(core.handle('stranger', { t: 'claim', team: clubs[3]! })).toMatch(/fixed/);
    expect(core.handle('stranger', { t: 'takeover', team: clubs[3]! })).toMatch(/belong/);
    expect(core.handle('b', { t: 'claim', team: null })).toMatch(/fixed/);
  });
  it('is run by the league’s host, who can set the speed and nothing else', () => {
    const { core, pass } = room();
    core.connect('b', 'b');
    pass(61_000); // the host isn't here yet: someone else keeps the room going
    expect(core.hostId).toBe('b');
    core.connect('a', 'a');
    expect(core.hostId).toBe('a');
    expect(core.handle('a', { t: 'settings', settings: { season: 2024, speed: 'turbo', visibility: 'public', realism: 1 } })).toBeNull();
    expect(core.settings).toMatchObject({ season: leagueSeason(2027), speed: 'turbo', visibility: 'private', realism: 0 });
    expect(core.handle('a', { t: 'remove', id: 'b' })).toMatch(/owns a club/);
  });
  it('can’t be skipped while others are bidding, and gives the league every squad at the end', () => {
    const { core, pass } = room();
    core.connect('a', 'a'); core.connect('b', 'b');
    pass(61_000); // c never came
    expect(core.handle('a', { t: 'start' })).toBeNull();
    expect(core.members.find(m => m.id === 'c')!.standIn).toBe(true);
    expect(core.leagueSquads()).toBeNull();
    expect(core.handle('a', { t: 'sim', until: 'end' })).toMatch(/played out/);
    core.disconnect('b');
    pass(200_000);
    expect(core.handle('a', { t: 'sim', until: 'end' })).toMatch(/played out/); // he may still come back
    pass(101_000);
    expect(core.handle('a', { t: 'sim', until: 'end' })).toBeNull();
    const s = core.leagueSquads()!;
    expect(Object.keys(s)).toHaveLength(4);
    expect(Object.values(s).flat().every(p => players2027.some(x => x.id === p.id) && p.lakh >= 30)).toBe(true);
    expect(core.handle('a', { t: 'rematch' })).toMatch(/one auction/);
    const back = new RoomCore({ id: 'abc' });
    back.restore(core.snapshot());
    expect(back.leagueSquads()).toEqual(s);
    back.dispose(); core.dispose();
  });
});

describe('a league', () => {
  it('is joined with its code until the auction opens', () => {
    const { g } = world(), l = g.leagues.create('u0', 'Sunday XI', 'auction') as League;
    g.auction.start(l, {});
    expect(l.code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(g.leagues.join('u1', 'ZZZZZZ')).toMatch(/No league/);
    for (let i = 1; i < 3; i++) g.leagues.join(`u${i}`, l.code);
    expect(g.auction.open('u0', g.leagues.get(l.code)!)).toMatch(/at least 4/);
    expect(g.auction.open('u1', g.leagues.get(l.code)!)).toMatch(/Only the host/);
    for (let i = 3; i < 10; i++) g.leagues.join(`u${i}`, l.code);
    expect(g.leagues.join('u10', l.code)).toMatch(/full/);
    expect(g.leagues.leave('u3', l.code, 'u4')).toMatch(/host/);
    expect(g.leagues.leave('u0', l.code, 'u4')).toBeNull();
    const s = g.auction.open('u0', g.leagues.get(l.code)!) as RoomSetup;
    expect(s.owners).toHaveLength(9);
    expect(new Set(s.owners.map(o => o.ticket)).size).toBe(9);
    expect(g.leagues.join('u11', l.code)).toMatch(/started/);
    expect(g.leagues.leave('u5', l.code)).toMatch(/fixed/);
    expect(g.auction.seat('u5', l.code)).toEqual({ room: s.room, ticket: s.owners.find(o => o.name === g.name('u5') && o.ticket === g.auction.get(l.code)!.tickets.u5)!.ticket });
    expect(g.auction.seat('u4', l.code)).toBeNull();
  });
  it('takes squads only from the room it opened last, once', () => {
    const w = world(), { code, setup, a } = league(w);
    expect(a().stage).toBe('season');
    expect(w.g.auction.auctioned(code, bought(setup))).toMatch(/Not this/);
    const all = Object.values(a().squads).flat().map(p => p.id);
    expect(new Set(all).size).toBe(all.length);
    expect(JSON.stringify(a())).not.toContain(setup.owners[0]!.ticket);
  });
  it('makes up a squad for someone who bought next to nobody', () => {
    const w = world(), g = w.g, l = g.leagues.create('u0', 'Sunday XI', 'auction') as League;
    g.auction.start(l, {});
    for (const u of ['u1', 'u2', 'u3']) g.leagues.join(u, l.code);
    const s = g.auction.open('u0', g.leagues.get(l.code)!) as RoomSetup, r = bought(s), club = s.owners[1]!.club, one = r.squads[club]![0]!;
    r.squads[club] = [one];
    r.squads[s.owners[2]!.club] = [];
    expect(g.auction.auctioned(l.code, r)).toBeNull();
    const a = g.auction.get(l.code)!, all = Object.values(a.squads).flat().map(p => p.id);
    expect(new Set(all).size).toBe(all.length);
    for (const u of ['u1', 'u2']) {
      const ps = a.squads[u]!.map(p => w.players.find(x => x.id === p.id)!), e = g.auction.eleven(a, u);
      expect(ps).toHaveLength(15);
      expect(ps.filter(p => p.os).length).toBeLessThanOrEqual(8);
      expect(roleError(e.p.map(id => w.players.find(x => x.id === id)!))).toBeNull();
    }
    expect(a.squads.u1![0]!.id).toBe(one.id);
  });
  it('fills a practice league with computer clubs, and tells nobody’s ticket to anyone', () => {
    const w = world(T0 - DAY, 'practice'), l = w.g.leagues.create('me', 'Just me', 'auction') as League;
    w.g.auction.start(l, {});
    const s = w.g.auction.open('me', l) as RoomSetup;
    expect(s.league.clubs).toHaveLength(6);
    expect(s.owners).toHaveLength(1);
    expect(s.season).toBe(leagueSeason(2026));
    expect(w.g.auction.auctioned(l.code, bought(s))).toBeNull();
    expect(JSON.stringify(w.g.auction.view('me', w.g.leagues.get(l.code)!))).not.toContain(s.owners[0]!.ticket);
  });
  it('passes to the next member when the host leaves, and closes behind the last', () => {
    const { g } = world(), l = g.leagues.create('u0', 'Season mates', 'season') as League;
    g.leagues.join('u1', l.code);
    g.leagues.leave('u0', l.code);
    expect(g.leagues.get(l.code)!.host).toBe('u1');
    g.leagues.leave('u1', l.code);
    expect(g.leagues.get(l.code)).toBeUndefined();
    expect(g.leagues.codes('u1')).toEqual([]);
  });
});

describe('elevens', () => {
  it('are picked from the squad, and one is picked for anyone who hasn’t', () => {
    const w = world(), { code, us, a, l } = league(w), g = w.g;
    for (const u of us) {
      const e = g.auction.eleven(a(), u), ps = [...e.p, ...e.b].map(id => w.players.find(p => p.id === id)!);
      expect(e.p).toHaveLength(11);
      expect(roleError(ps.slice(0, 11), countRoles(ps))).toBeNull();
    }
    const e = g.auction.view('u1', l)!.mine!;
    expect(g.auction.saveEleven('u1', code, { ...e, c: e.b[0]! })).toMatch(/captain/);
    expect(g.auction.saveEleven('u1', code, { ...e, b: e.b.slice(1) })).toMatch(/has changed/);
    expect(g.auction.saveEleven('u1', code, { ...e, b: [g.auction.free(a())[0]!.id, ...e.b.slice(1)] })).toMatch(/has changed/);
    expect(g.auction.saveEleven('stranger', code, e)).toMatch(/no club/);
    expect(g.auction.saveEleven('u1', code, { ...e, c: e.v, v: e.c })).toBeNull();
    w.clock.now = FX[0]!.start;
    g.tick();
    expect(g.auction.sides(code, 1).find(t => t.u === 'u1')).toMatchObject({ c: e.v, v: e.c });
    // after the lock a save is for the next gameweek
    expect(g.auction.saveEleven('u1', code, e)).toBeNull();
    expect(g.auction.sides(code, 1).find(t => t.u === 'u1')!.c).toBe(e.v);
    w.clock.now = FX[2]!.start;
    g.tick();
    expect(g.auction.sides(code, 2).find(t => t.u === 'u1')!.c).toBe(e.c);
  });
  it('locks at the right time when the clock is only looked at later', () => {
    const w = world(), { code, a } = league(w), e = w.g.auction.eleven(a(), 'u1');
    w.clock.now = FX[2]!.start + HOUR; // both gameweeks went by with nobody here
    expect(w.g.auction.saveEleven('u1', code, { ...e, c: e.v, v: e.c })).toBeNull();
    expect(w.g.auction.sides(code, 1).find(t => t.u === 'u1')!.c).toBe(e.c);
    expect(w.g.auction.sides(code, 2).find(t => t.u === 'u1')!.c).toBe(e.c);
  });
});

describe('trades', () => {
  /** Two players of the same kind, so neither squad breaks a rule. */
  const pair = (w: ReturnType<typeof world>, x: ReturnType<typeof league>, from: string, to: string, skip: string[] = []) => {
    const p = (id: string) => w.players.find(y => y.id === id)!;
    for (const a of x.ids(from)) for (const b of x.ids(to)) if (!skip.includes(a) && !skip.includes(b) && p(a).os === p(b).os && p(a).role === p(b).role) return [a, b] as const;
    throw new Error('no pair');
  };
  it('need both owners, wait 24 hours for the host, and then happen', () => {
    const w = world(), x = league(w), g = w.g, [a, b] = pair(w, x, 'u1', 'u2');
    expect(g.auction.offer('u1', x.code, 'u2', [a], [])).toMatch(/same number/);
    expect(g.auction.offer('u1', x.code, 'u2', [b], [a])).toMatch(/moved on/);
    expect(g.auction.offer('u1', x.code, 'u2', [a], [b])).toBeNull();
    const id = x.a().trades[0]!.id;
    expect(g.auction.view('u3', x.l)!.trades).toHaveLength(0); // between the two of them
    expect(g.auction.trade('u1', x.l, id, 'accept')).toMatch(/isn’t to you/);
    expect(g.auction.trade('u0', x.l, id, 'approve')).toMatch(/agreed/);
    expect(g.auction.trade('u2', x.l, id, 'accept')).toBeNull();
    expect(g.auction.view('u3', x.l)!.trades).toHaveLength(1);
    w.clock.now += VETO - 1; g.tick();
    expect(x.ids('u1')).toContain(a);
    w.clock.now += 1; g.tick();
    expect(x.ids('u1')).toContain(b); expect(x.ids('u2')).toContain(a);
    expect(x.ids('u1')).not.toContain(a);
    const e = g.auction.eleven(x.a(), 'u1');
    expect([...e.p, ...e.b].sort()).toEqual(x.ids('u1').sort());
  });
  it('can be stopped by the host in that time, or let through early if he isn’t in it', () => {
    const w = world(), x = league(w), g = w.g, [a, b] = pair(w, x, 'u1', 'u2'), [c, d] = pair(w, x, 'u0', 'u3');
    g.auction.offer('u1', x.code, 'u2', [a], [b]);
    g.auction.trade('u2', x.l, 1, 'accept');
    expect(g.auction.trade('u3', x.l, 1, 'veto')).toMatch(/Only the host/);
    expect(g.auction.trade('u0', x.l, 1, 'veto')).toBeNull();
    w.clock.now += 2 * DAY; g.tick();
    expect(x.ids('u1')).toContain(a);
    g.auction.offer('u1', x.code, 'u2', [a], [b]);
    g.auction.trade('u2', x.l, 2, 'accept');
    expect(g.auction.trade('u0', x.l, 2, 'approve')).toBeNull();
    expect(x.ids('u1')).toContain(b);
    g.auction.offer('u0', x.code, 'u3', [c], [d]);
    g.auction.trade('u3', x.l, 3, 'accept');
    expect(g.auction.trade('u0', x.l, 3, 'approve')).toMatch(/part of this trade/);
  });
  it('can’t use a player twice, or one who has gone', () => {
    const w = world(), x = league(w), g = w.g, [a, b] = pair(w, x, 'u1', 'u2');
    const c = x.ids('u3').find(id => { const p = w.players.find(y => y.id === id)!, q = w.players.find(y => y.id === a)!; return p.os === q.os; })!;
    g.auction.offer('u1', x.code, 'u2', [a], [b]);
    g.auction.offer('u1', x.code, 'u3', [a], [c]);
    g.auction.trade('u2', x.l, 1, 'accept');
    expect(g.auction.trade('u3', x.l, 2, 'accept')).toMatch(/another one/);
    expect(g.auction.claim('u1', x.code, g.auction.free(x.a())[0]!.id, a)).toMatch(/agreed trade/);
    w.clock.now += VETO; g.tick();
    expect(g.auction.trade('u3', x.l, 2, 'accept')).toMatch(/moved on/);
  });
  it('count from the next gameweek to lock', () => {
    const w = world(), x = league(w), g = w.g, [a, b] = pair(w, x, 'u1', 'u2');
    w.clock.now = FX[0]!.start - HOUR;
    g.auction.offer('u1', x.code, 'u2', [a], [b]);
    g.auction.trade('u2', x.l, 1, 'accept');
    w.clock.now = FX[0]!.start + 2 * DAY; g.tick();
    const all = (n: number) => { const t = g.auction.sides(x.code, n).find(s => s.u === 'u1')!; return [...t.p, ...t.b]; };
    expect(all(1)).toContain(a);
    w.clock.now = FX[2]!.start; g.tick();
    expect(all(2)).toContain(b); expect(all(2)).not.toContain(a);
  });
});

describe('unowned players', () => {
  it('go to whoever is first in the order, who then goes to the back', () => {
    const w = world(), x = league(w), g = w.g, free = g.auction.free(x.a()).filter(p => !p.os).sort((a, b) => b.rating - a.rating), [first, second] = x.a().order;
    const drop = (u: string, i = 0) => x.ids(u).filter(id => !w.players.find(p => p.id === id)!.os)[i]!;
    const [d1, d2, d3] = [drop(first!), drop(second!), drop(second!, 1)];
    expect(g.auction.claim(first!, x.code, x.ids(second!)[0]!, d1)).toMatch(/has an owner/);
    // both want the best one; the second also names another
    expect(g.auction.claim(second!, x.code, free[0]!.id, d2)).toBeNull();
    expect(g.auction.claim(second!, x.code, free[1]!.id, d3)).toBeNull();
    expect(g.auction.claim(first!, x.code, free[0]!.id, d1)).toBeNull();
    expect(g.auction.view(first!, x.l)!.claims).toHaveLength(1); // the others’ are private
    w.clock.now = nextWaiver(w.clock.now) - 1; g.tick();
    expect(x.ids(first!)).toContain(d1);
    w.clock.now += 1; g.tick();
    expect(x.ids(first!)).toContain(free[0]!.id);
    expect(x.ids(first!)).not.toContain(d1);
    expect(x.ids(second!)).toContain(free[1]!.id);
    expect(x.ids(second!)).toContain(d2); // that claim failed, so nobody was let go for it
    expect(x.a().order.slice(-2)).toEqual([first, second]);
    expect(x.a().claims).toEqual([]);
  });
  it('need room in the squad, and never a ninth overseas player', () => {
    const w = world(), x = league(w), g = w.g, os = (id: string) => w.players.find(p => p.id === id)!.os;
    const a = x.a();
    // fill u1 to eight from overseas and to the limit
    const abroad = g.auction.free(a).filter(p => p.os).map(p => ({ id: p.id })), home = g.auction.free(a).filter(p => !p.os).map(p => ({ id: p.id }));
    a.squads.u1 = [...abroad.slice(0, 8), ...home.slice(0, 8)];
    w.store.set(`al:${x.code}`, a);
    expect(g.auction.claim('u1', x.code, home[9]!.id, null)).toMatch(/full/);
    expect(g.auction.claim('u1', x.code, abroad[9]!.id, x.ids('u1').find(id => !os(id))!)).toMatch(/8 overseas/);
    expect(g.auction.claim('u1', x.code, abroad[9]!.id, x.ids('u1').find(os)!)).toBeNull();
  });
});

describe('the league table', () => {
  it('adds up each gameweek’s eleven by the same points, and follows corrections', () => {
    const w = world(), x = league(w), g = w.g, before = x.us.map(u => g.auction.eleven(x.a(), u));
    const csk = w.players.filter(p => p.team === 'CSK' || p.team === 'MI').map(p => p.id);
    w.play('m1', Object.fromEntries(csk.map((id, i) => [id, i % 3 === 0 ? 40 : 7])));
    const wk = g.season.week(1)!, t = g.auction.weekTable(x.code, wk);
    for (const [i, u] of x.us.entries()) {
      const pts = g.results.get('m1')!.pts, e = before[i]!, mine = t.find(r => r.u === u)!;
      const top = e.p.reduce((n, id) => n + (pts[id] ?? 0) * (id === e.c ? 2 : id === e.v ? 1.5 : 1), 0);
      expect(mine.p).toBeGreaterThanOrEqual(0);
      if (e.p.every(id => csk.includes(id) || g.season.scores(wk).left.has(id))) expect(mine.p).toBeCloseTo(top);
    }
    expect(g.auction.table(x.code).map(r => [r.u, r.p])).toEqual(t.map(r => [r.u, r.p]));
    const p0 = t[0]!.p;
    w.play('m1', Object.fromEntries(csk.map(id => [id, 60])), 'final', w.clock.now + 1);
    expect(g.auction.weekTable(x.code, wk)[0]!.p).toBeGreaterThan(p0);
  });
  it('starts with the first gameweek to lock after the auction', () => {
    const w = world(FX[0]!.start + DAY), x = league(w);
    expect(w.g.auction.weeks(x.a()).map(k => k.n)).toEqual([2, 3]);
  });
  it('gives an award for every gameweek, and the season’s at the end', () => {
    const w = world(), x = league(w), g = w.g, all = Object.fromEntries(w.players.map((p, i) => [p.id, (i * 7) % 50]));
    const only = (a: string, b: string) => Object.fromEntries(w.players.filter(p => p.team === a || p.team === b).map(p => [p.id, all[p.id]!]));
    for (const f of FX) { w.play(f.id, only(f.home!, f.away!), 'final'); if (f.id !== 'm5') expect(g.auction.view('u0', x.l)!.awards).toEqual([]); }
    const v = g.auction.view('u0', x.l)!;
    expect(Object.keys(v.won)).toEqual(['1', '2', '3']);
    expect(v.awards.map(a => a.what)).toEqual(['Champion', 'Runner-up', 'Most gameweeks won', 'Best gameweek', 'Best captain picks']);
    expect(v.awards[0]!.u).toBe(v.table[0]!.u);
    for (const [n, us] of Object.entries(v.won)) expect(us[0]).toBe(g.auction.weekTable(x.code, g.season.week(Number(n))!)[0]!.u);
  });
  it('survives the server being put to sleep, and costs a sleeping league nothing', () => {
    const w = world(), x = league(w);
    w.clock.now = FX[0]!.start + 1;
    const again = w.make();
    again.tick();
    expect(again.auction.sides(x.code, 1)).toHaveLength(4);
    w.store.reads = 0; w.store.writes = 0;
    again.auction.tick();
    expect(w.store.reads).toBeLessThan(4);
    expect(w.store.writes).toBe(0);
  });
});

describe('leagues for the public games', () => {
  it('rank their members among themselves', () => {
    const w = world(), g = w.g, l = g.leagues.create('u0', 'Office', 'match') as League;
    g.leagues.join('u1', l.code);
    g.putChunks('tot:match', [{ u: 'x', p: 90, c: 0, at: 1 }, { u: 'u1', p: 80, c: 0, at: 1 }, { u: 'y', p: 70, c: 0, at: 1 }]);
    expect(g.leagues.table(g.leagues.get(l.code)!, 'match').map(r => [r.rank, r.u, r.p])).toEqual([[1, 'u1', 80], [2, 'u0', 0]]);
    expect(g.leagues.mine('u1')[0]).toMatchObject({ rank: 1, p: 80, n: 2 });
  });
});
