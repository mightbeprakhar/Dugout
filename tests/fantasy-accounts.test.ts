// Google sign-in, two accounts made one, and reported names.
import { describe, expect, it } from 'vitest';
import '../src/data/all';
import { getSeason } from '../src/data/load';
import { createAuction, simulateUntil } from '../src/engine/auction';
import { Accounts, Limiter, netOf } from '../src/fantasy/accounts';
import { answer, type Door } from '../src/fantasy/api';
import type { RoomSetup } from '../src/fantasy/auction';
import { autoSquad, autoTeam } from '../src/fantasy/auto';
import type { Line } from '../src/fantasy/board';
import { GameCore } from '../src/fantasy/game';
import { Google } from '../src/fantasy/google';
import type { League } from '../src/fantasy/leagues';
import { MemoryStore } from '../src/fantasy/store';
import { DAY, HOUR, istTime } from '../src/fantasy/time';
import type { Fixture } from '../src/fantasy/types';
import { players2027 } from './helpers/replay';
import { withLeagueRules } from '../src/data/leagueAuction';

const CLIENT = 'ours.apps.googleusercontent.com', ALG = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const b64 = (x: unknown) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
const pair = () => crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
async function signer() {
  const good = await pair(), bad = await pair(), jwk = await crypto.subtle.exportKey('jwk', good.publicKey);
  const clock = { now: Date.parse('2027-03-01T10:00:00Z') }, seen = { asks: 0 };
  const g = new Google(CLIENT, async () => { seen.asks++; return new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'k1' }] }), { headers: { 'cache-control': 'public, max-age=20000' } }); }, () => clock.now);
  const token = async (body: object = {}, head: object = {}, key = good.privateKey) => {
    const s = clock.now / 1000, text = `${b64({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...head })}.${b64({ iss: 'https://accounts.google.com', aud: CLIENT, sub: '10769150350006150715113082367', iat: s, exp: s + 3600, ...body })}`;
    return `${text}.${Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, Buffer.from(text))).toString('base64url')}`;
  };
  return { g, token, clock, seen, bad };
}

describe('Google’s token', () => {
  it('is believed only when Google signed it, for this site, and it is fresh', async () => {
    const { g, token, clock, bad } = await signer(), s = clock.now / 1000;
    expect(await g.sub(await token())).toBe('10769150350006150715113082367');
    expect(await g.sub(await token({ iss: 'accounts.google.com' }))).not.toBeNull();
    for (const t of [
      await token({ aud: 'someone-else' }), await token({ aud: [CLIENT] }), await token({ iss: 'https://evil.example' }), await token({ exp: s - 120 }), await token({ exp: undefined }),
      await token({ nbf: s + 600 }), await token({ sub: 'x' }), await token({ sub: undefined }), await token({}, { alg: 'none' }), await token({}, { alg: 'HS256' }), await token({}, { kid: 'k9' }),
      await token({}, {}, bad.privateKey), '', 'a.b', 'a.b.c', `${await token()}.x`, null, 7, 'x'.repeat(5000),
    ]) expect(await g.sub(t)).toBeNull();
    const [h, , sig] = (await token()).split('.');
    expect(await g.sub(`${h}.${b64({ iss: 'accounts.google.com', aud: CLIENT, sub: '1', exp: s + 999 })}.${sig}`)).toBeNull();
    const none = new Google('', async () => new Response('{}'), () => clock.now);
    expect(await none.sub(await token({ aud: '' }))).toBeNull(); // no client id, no sign-in
  });
  it('asks for Google’s keys rarely, however many tokens arrive', async () => {
    const { g, token, clock, seen } = await signer(), t = await token(), odd = await token({}, { kid: 'k9' });
    for (let i = 0; i < 5; i++) await g.sub(t);
    expect(seen.asks).toBe(1);
    for (let i = 0; i < 5; i++) await g.sub(odd);
    expect(seen.asks).toBe(1);
    clock.now += 61_000;
    for (let i = 0; i < 5; i++) await g.sub(odd);
    expect(seen.asks).toBe(2);
  });
});

const T0 = istTime('2027-03-27', '19:30');
const fx = (no: number, day: number, home: string, away: string): Fixture => ({ id: `m${no}`, no, label: `Match ${no}`, start: T0 + day * DAY, home, away, venue: '' });
const FX = [fx(1, 0, 'CSK', 'MI'), fx(2, 1, 'RCB', 'SRH'), fx(3, 7, 'KKR', 'LSG'), fx(4, 8, 'CSK', 'GT')];

function world(at = T0 - DAY) {
  const clock = { now: at }, store = new MemoryStore(), g = new GameCore({ store, now: () => clock.now, mode: 'live', players: players2027 });
  g.sync({ fixtures: FX });
  const a = new Accounts(store, () => clock.now), moved: string[][] = [], fails = { next: false };
  const door: Door = {
    game: g, accounts: a, limit: new Limiter(), openRoom: async () => null,
    who: async t => { const u = a.byToken(t); return u && { id: u.id, name: u.name }; },
    google: async c => (typeof c === 'string' && /^\d+$/.test(c) ? c : null),
    moveElsewhere: async (f, t) => { if (fails.next) return 'That didn’t work. Try again'; moved.push([f, t.id]); return null; },
  };
  let ip = 0;
  const ask = (b: Record<string, unknown>, token = '') => answer(door, b, token, `10.0.0.${ip++ % 200}`) as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const create = async (name: string) => { const r = await ask({ op: 'create', name }) as { me: { id: string }; token: string; code: string }; return { ...r, id: r.me.id }; };
  /** `n` runs for everyone in the match's two squads whose place in the alphabet is even, one for the rest. */
  const play = (id: string, n: number) => {
    const f = FX.find(x => x.id === id)!;
    clock.now = Math.max(clock.now, f.start + 4 * HOUR);
    const both = players2027.filter(p => p.team === f.home || p.team === f.away);
    g.sync({ cards: [{ card: { match: id, status: 'final', source: 'cricsheet', at: clock.now, xi: true, innings: [{ team: f.home!, runs: 1, wickets: 0, balls: 1 }], players: both.map((p, i) => ({ id: p.id, team: p.team, xi: true, bat: { runs: i % 2 ? 1 : n, balls: 9, fours: 0, sixes: 0, out: false } })) } }] });
  };
  const pick = (u: string, m: string, seed = 0) => { const pool = g.pool(m)!, t = autoTeam(pool, p => (seed ? -p.credits : p.credits))!; expect(g.saveMatchTeam(u, m, t)).toBeNull(); };
  const squad = (u: string, seed = 0) => { const t = autoSquad(g.season.pool(), p => (seed ? -p.credits : p.credits))!; expect(g.season.save(u, t, null)).toBeNull(); };
  /** The totals from nothing: they must equal what the moves left behind. */
  const honest = () => {
    for (const [total, parts, table] of [['tot:match', FX.map(f => `mr:${f.id}`), g.matchSeasonTable()], ['tot:season', g.season.weeks().map(w => `sr:${w.n}`), g.season.table()]] as const) {
      const by = new Map<string, number>();
      for (const l of parts.flatMap(p => g.getChunks<Line>(p))) by.set(l.u, (by.get(l.u) ?? 0) + l.p);
      expect(Object.fromEntries(g.getChunks<Line>(total).map(l => [l.u, l.p]))).toEqual(Object.fromEntries(by));
      expect(new Set(table.map(l => l.u)).size).toBe(table.length);
    }
  };
  return { clock, store, g, a, ask, create, play, pick, squad, honest, moved, fails };
}

describe('signing in with Google', () => {
  it('starts a new player with a name, and brings him back anywhere', async () => {
    const w = world();
    expect(await w.ask({ op: 'google', credential: '1' })).toEqual({ needName: true });
    expect(await w.ask({ op: 'google', credential: '1', name: 'x' })).toHaveProperty('error');
    const r = await w.ask({ op: 'google', credential: '1', name: 'Opener' }) as { me: { id: string }; token: string };
    expect(await w.ask({ op: 'account' }, r.token)).toMatchObject({ google: true, code: false });
    const again = await w.ask({ op: 'google', credential: '1' }) as { me: { id: string }; token: string };
    expect(again.me.id).toBe(r.me.id);
    expect(again.token).not.toBe(r.token);
    expect(await w.ask({ op: 'google', credential: 'forged' })).toHaveProperty('error');
    // Google is his only way in until he has a code
    expect(await w.ask({ op: 'unlink' }, r.token)).toEqual({ error: expect.stringMatching(/backup code/) });
    expect(await w.ask({ op: 'code' }, r.token)).toHaveProperty('code');
    expect(await w.ask({ op: 'unlink' }, r.token)).toEqual({ ok: true });
    expect(await w.ask({ op: 'google', credential: '1' })).toEqual({ needName: true });
    expect(JSON.stringify(w.store.list(''))).not.toMatch(/Google|gmail/i);
  });
  it('links a device’s team later, without touching the team', async () => {
    const w = world(), d = await w.create('Device');
    w.pick(d.id, 'm1');
    expect(await w.ask({ op: 'google', credential: '5' }, d.token)).toMatchObject({ linked: true, me: { id: d.id }, token: d.token });
    const other = await w.ask({ op: 'google', credential: '5' }) as { token: string };
    expect(await w.ask({ op: 'me', matches: ['m1'] }, other.token)).toMatchObject({ me: { id: d.id }, matches: { m1: { team: { c: expect.any(String) } } } });
  });
  it('is off when the Worker has no client id', async () => {
    const w = world(), door = { game: w.g, accounts: w.a, limit: new Limiter(), openRoom: async () => null, who: async () => null };
    expect(await answer(door, { op: 'google', credential: '1' }, '', 'ip')).toEqual({ error: expect.stringMatching(/isn’t set up/) });
  });
});

describe('two accounts made one', () => {
  it('asks first, then brings over what the account doesn’t have, tables and all', async () => {
    const w = world(), acc = await w.create('Account'), dev = await w.create('Device'), third = await w.create('Third');
    await w.ask({ op: 'google', credential: '9' }, acc.token);
    w.pick(acc.id, 'm1'); w.pick(dev.id, 'm1', 1); w.pick(dev.id, 'm2'); w.pick(third.id, 'm1');
    w.squad(dev.id); w.squad(third.id, 1);
    const l = w.g.leagues.create(dev.id, 'Mates', 'match') as League;
    w.g.leagues.join(third.id, l.code);
    w.play('m1', 40); w.play('m2', 60);
    w.clock.now = FX[2]!.start - HOUR; w.g.tick();
    w.pick(dev.id, 'm3');
    w.play('m3', 10); w.play('m4', 5);
    const before = { m1: w.g.rankIn('m:m1', acc.id)!, m2: w.g.rankIn('m:m2', dev.id)!, m3: w.g.rankIn('m:m3', dev.id)!, season: w.g.rankIn('season', dev.id)!, third: w.g.rankIn('match', third.id)! };
    expect(before.m2.p).toBeGreaterThan(0);

    expect(await w.ask({ op: 'google', credential: '9' }, dev.token)).toEqual({ other: 'Account', clubs: [] });
    expect(w.g.rankIn('m:m2', dev.id)).not.toBeNull(); // nothing has moved yet
    w.fails.next = true;
    expect(await w.ask({ op: 'google', credential: '9', how: 'join' }, dev.token)).toHaveProperty('error');
    expect(w.g.rankIn('m:m2', dev.id)).not.toBeNull(); // nor when the other season couldn't
    w.fails.next = false;
    const r = await w.ask({ op: 'google', credential: '9', how: 'join' }, dev.token) as { me: { id: string }; token: string };
    expect(r.me.id).toBe(acc.id);
    expect(w.moved).toEqual([[dev.id, acc.id]]);

    expect(w.g.rankIn('m:m1', acc.id)!.p).toBe(before.m1.p); // his own team, not the device's
    expect(w.g.rankIn('m:m2', acc.id)!.p).toBe(before.m2.p);
    expect(w.g.rankIn('match', acc.id)!.p).toBeCloseTo(before.m1.p + before.m2.p + before.m3.p);
    expect(w.g.rankIn('season', acc.id)!.p).toBe(before.season.p);
    expect(w.g.rankIn('match', third.id)!.p).toBe(before.third.p);
    for (const t of ['match', 'season', 'm:m1', 'm:m2', 'm:m3', 'w:1', 'w:2']) expect(w.g.rankIn(t, dev.id)).toBeNull();
    expect(w.g.leagues.get(l.code)).toMatchObject({ host: acc.id, members: [acc.id, third.id] });
    w.honest();
    // again changes nothing
    const all = JSON.stringify(w.store.list(''));
    w.g.move(dev.id, acc.id);
    expect(JSON.stringify(w.store.list(''))).toBe(all);
    // the device's old code opens the account now
    expect(await w.ask({ op: 'restore', code: dev.code })).toMatchObject({ me: { id: acc.id } });
    // and a correction afterwards lands on the right person
    w.play('m2', 90);
    expect(w.g.rankIn('m:m2', acc.id)!.p).toBeGreaterThan(before.m2.p);
    w.honest();
  });
  it('keeps the account’s season-long squad when both have one', async () => {
    const w = world(), acc = await w.create('Account'), dev = await w.create('Device');
    w.squad(dev.id); w.play('m1', 40); w.play('m2', 40);
    w.clock.now = FX[2]!.start - HOUR; w.g.tick();
    w.squad(acc.id, 1); w.play('m3', 30); w.play('m4', 30);
    const own = w.g.rankIn('season', acc.id)!.p;
    w.g.move(dev.id, acc.id);
    expect(w.g.season.table().map(r => [r.u, r.p])).toEqual([[acc.id, own]]);
    expect(w.g.season.weekTable(1)).toEqual([]);
    w.honest();
  });
  it('can just change accounts and leave the device’s team where it is', async () => {
    const w = world(), acc = await w.create('Account'), dev = await w.create('Device');
    await w.ask({ op: 'google', credential: '9' }, acc.token);
    w.pick(dev.id, 'm1');
    expect(await w.ask({ op: 'google', credential: '9', how: 'leave' }, dev.token)).toMatchObject({ me: { id: acc.id } });
    expect(w.a.byToken(dev.token)).toBeNull();
    expect(w.g.matchTeam(dev.id, 'm1')).toBeDefined();
    expect(await w.ask({ op: 'restore', code: dev.code })).toMatchObject({ me: { id: dev.id } });
  });
  it('takes an auction club along, and leaves a second one in the same league to the computer', () => {
    const w = world(T0 - 5 * DAY), g = w.g, run = (us: string[]) => {
      const l = g.leagues.create(us[0]!, 'Sunday XI', 'auction') as League;
      g.auction.start(l, { squad: 15 });
      for (const u of us.slice(1)) g.leagues.join(u, l.code);
      const s = g.auction.open(us[0]!, g.leagues.get(l.code)!) as RoomSetup, data = withLeagueRules(getSeason(s.season), s.league), x = createAuction(data, { realism: 0, humans: [] }, 's');
      simulateUntil(data, x, () => false);
      expect(g.auction.auctioned(l.code, { room: s.room, squads: Object.fromEntries(Object.values(x.teams).map(t => [t.id, t.squad.map(p => ({ id: p.playerId, lakh: p.priceLakh! }))])) })).toBeNull();
      return l.code;
    };
    const one = run(['dev', 'x', 'y', 'z']), two = run(['x', 'dev', 'acc', 'z']), club = g.auction.get(one)!.squads.dev, mine = g.auction.get(two)!.squads.acc;
    expect(g.leagues.both('dev', 'acc').map(l => l.code)).toEqual([two]);
    w.play('m1', 40); w.play('m2', 40);
    // the public table has each owner once, with his better club
    const all = g.tableOf('auction')!;
    expect(all.map(r => r.u).sort()).toEqual(['acc', 'dev', 'x', 'y', 'z']);
    expect(all.find(r => r.u === 'dev')!.p).toBe(Math.max(...[one, two].map(c => g.auction.table(c).find(r => r.u === 'dev')!.p)));
    const was = g.auction.table(one).find(r => r.u === 'dev')!.p, second = g.auction.table(two).map(r => [r.u, r.p]);
    g.move('dev', 'acc');
    expect(g.auction.get(one)!.squads).toMatchObject({ acc: club });
    expect(g.leagues.get(one)).toMatchObject({ host: 'acc', members: ['acc', 'x', 'y', 'z'] });
    expect(g.auction.table(one).find(r => r.u === 'acc')!.p).toBe(was);
    expect(g.auction.get(two)!.squads.acc).toEqual(mine);
    expect(g.auction.table(two).map(r => [r.u, r.p])).toEqual(second);
    expect(g.leagues.codes('acc').sort()).toEqual([one, two].sort());
  });
});

describe('reported names', () => {
  it('counts each person once, and shows the worst first', async () => {
    const w = world(), [p, q, a, b] = [await w.create('Loud Name'), await w.create('Quiet'), await w.create('Asha'), await w.create('Bilal')];
    for (const t of [a, a, b]) expect(await w.ask({ op: 'report', u: p.id, why: 'rude' }, t.token)).toEqual({ ok: true });
    expect(await w.ask({ op: 'report', u: q.id, why: 'nonsense' }, a.token)).toEqual({ ok: true });
    expect(await w.ask({ op: 'report', u: a.id }, a.token)).toHaveProperty('error');
    expect(await w.ask({ op: 'report', u: 'nobody' }, a.token)).toHaveProperty('error');
    expect(await w.ask({ op: 'report', u: p.id })).toMatchObject({ signIn: true });
    expect(w.a.reports().map(r => [r.name, r.n, r.why])).toEqual([['Loud Name', 2, { rude: 2 }], ['Quiet', 1, { other: 1 }]]);
    // the admin's answers
    expect(w.a.settle(q.id, null)).toBeNull();
    expect(w.a.settle(p.id, 'ab')).toHaveProperty('error');
    expect(w.a.settle(p.id, 'Player 1')).toEqual({ me: { id: p.id, name: 'Player 1' } });
    expect(w.a.reports()).toEqual([]);
    expect(await w.ask({ op: 'rename', name: 'Loud Name' }, p.token)).toEqual({ error: expect.stringMatching(/week/) });
    w.clock.now += 8 * DAY;
    expect(await w.ask({ op: 'rename', name: 'Softer Name' }, p.token)).toHaveProperty('me');
  });
});

describe('limits', () => {
  it('counts a home on IPv6 once, whatever its last half says', () => {
    expect(netOf('49.36.1.2')).toBe('49.36.1.2');
    expect(netOf('2409:4043:0010:1a2b:aaaa::1')).toBe(netOf('2409:4043:10:1a2b:ffff:1:2:3'));
    expect(netOf('2409:4043::1')).toBe('2409:4043:0:0');
    expect(netOf('2409:4043:10:1a2b::1')).not.toBe(netOf('2409:4043:10:1a2c::1'));
  });
  it('stops a flood of changes before it stops reading', async () => {
    const w = world(), d = await w.create('Flood');
    let no = 0;
    for (let i = 0; i < 40; i++) if ('error' in await w.ask({ op: 'rename', name: `Flood ${i}` }, d.token)) no++;
    expect(no).toBe(10);
    expect(await w.ask({ op: 'me' }, d.token)).toHaveProperty('me');
  });
});
