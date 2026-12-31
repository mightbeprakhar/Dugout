// The fantasy feed: the call budget, both sources read into the same card, the player matching, and corrections.
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PLANS, affords, due, failed, newDay, pollGap, spend, type Limit, type Plan, type PlanMatch } from '../src/fantasy/budget';
import { cricketData, labelOf, oversToBalls, parseScorecard, type LiveSource } from '../src/fantasy/cricketdata';
import { fromCricsheet } from '../src/fantasy/cricsheet';
import { FeedCore, type CallLog, type EditLog } from '../src/fantasy/feed';
import { cricsheet } from '../src/fantasy/finals';
import { Register, byName, fit } from '../src/fantasy/names';
import { Replay } from '../src/fantasy/replay';
import { MemoryStore } from '../src/fantasy/store';
import { HOUR, MIN, istTime } from '../src/fantasy/time';
import type { Card, Fixture } from '../src/fantasy/types';
import { match2026, players2026, players2027, replayFile } from './helpers/replay';

const cheap: Plan = { ...PLANS[100], cost: { schedule: 1, squads: 1, scorecard: 1 } };

/** One day under a plan, on a clock that jumps from one thing due to the next. `bad` says which calls fail. */
function playDay(plan: Plan, starts: number[], bad: (n: number) => boolean = () => false, runs = 215 * MIN) {
  const day0 = istTime('2027-04-04', '05:30');
  let now = day0, n = 0;
  const d = newDay(now), polls: Record<string, number[]> = {}, used: number[] = [];
  while (now < day0 + 24 * HOUR - MIN) {
    const matches: PlanMatch[] = starts.map((s, i) => ({ id: `m${i}`, start: s, xi: now > s - 10 * MIN, over: now > s + runs }));
    const { calls } = due(d, plan, matches, now);
    for (const c of calls) {
      if (!affords(d, plan, c)) continue;
      spend(d, plan, c, now);
      if (bad(n++)) failed(d, c, now);
      if (c.kind === 'scorecard') (polls[c.match!] ??= []).push(now);
      used.push(d.used);
    }
    now = due(d, plan, matches, now).next; // spending moves the next call
  }
  return { d, polls, max: Math.max(...used) };
}
const gaps = (p: number[]) => p.slice(1).map((t, i) => (t - p[i]!) / MIN);

describe('call budget', () => {
  const double = [istTime('2027-04-04', '15:30'), istTime('2027-04-04', '19:30')], single = [istTime('2027-04-04', '19:30')];
  it('gives each match of a double-header a look about every five minutes on 100 calls', () => {
    const { polls, max } = playDay(cheap, double);
    for (const m of ['m0', 'm1']) {
      const g = gaps(polls[m]!), mean = g.reduce((a, b) => a + b, 0) / g.length;
      expect(mean).toBeGreaterThan(3.5);
      expect(mean).toBeLessThan(6);
      expect(Math.max(...g)).toBeLessThan(8);
    }
    expect(max).toBeLessThanOrEqual(90); // the reserve is untouched when nothing fails
  });
  it('spreads the free plan’s ten-credit calls over the day instead of spending them on the first match', () => {
    const { polls, max } = playDay(PLANS[100], double);
    expect(max).toBeLessThanOrEqual(90);
    expect(polls.m0!.length).toBeGreaterThanOrEqual(2);
    expect(polls.m1!.length).toBeGreaterThanOrEqual(2);
  });
  it('turns a bigger plan into faster looks, no faster than it needs', () => {
    expect(Math.max(...gaps(playDay(PLANS[2000], double).polls.m0!))).toBeLessThanOrEqual(0.6);
    expect(Math.max(...gaps(playDay(PLANS[10000], single).polls.m0!))).toBeLessThanOrEqual(0.3);
  });
  it.each([100, 2000, 10000] as Limit[])('never passes %i calls, whatever fails and however long matches run', limit => {
    for (const plan of [PLANS[limit], { ...PLANS[limit], cost: { schedule: 1, squads: 1, scorecard: 1 } }]) {
      for (const [bad, runs] of [[() => true, 215 * MIN], [(n: number) => n % 3 === 0, 215 * MIN], [() => false, 600 * MIN]] as const) {
        const { d, max } = playDay(plan, double, bad, runs);
        expect(max).toBeLessThanOrEqual(limit);
        expect(d.retries).toBeLessThanOrEqual(plan.reserve);
      }
    }
  });
  it('has nothing left to spend when the day is used up', () => {
    const now = double[0]! + HOUR, d = { ...newDay(now), schedule: true, used: 90 };
    expect(pollGap(d, cheap, [{ id: 'm0', start: double[0]!, xi: true, over: false }], now)).toBe(Infinity);
    expect(affords(d, cheap, { kind: 'scorecard', match: 'm0' })).toBe(false);
    expect(affords(d, cheap, { kind: 'scorecard', match: 'm0', retry: true })).toBe(true);
    expect(affords({ ...d, used: 100, retries: 10 }, cheap, { kind: 'scorecard', match: 'm0', retry: true })).toBe(false);
  });
});

describe('player matching', () => {
  it('maps every IPL 2027 squad player from his full name, his Cricsheet id and a fresh CricketData id', () => {
    expect(players2027.length).toBeGreaterThanOrEqual(240);
    expect(new Set(players2027.map(p => p.id)).size).toBe(players2027.length);
    const reg = new Register(players2027.map(p => ({ ...p })));
    for (const p of players2027) {
      expect(byName(players2027, p.name, p.team)?.id, p.name).toBe(p.id);
      expect(reg.match('cricketdata', `cd-${p.id}`, p.name, p.team, 0), p.name).toBe(p.id);
      expect(reg.match('cricsheet', p.cs ?? `new-${p.id}`, p.name, p.team, 0), p.name).toBe(p.id);
    }
    expect(reg.gaps.size).toBe(0);
    // known only by name so far: each has never been in a Cricsheet scorecard
    expect(players2027.filter(p => !p.cs).map(p => p.id).sort()).toEqual(['daksh-kamra', 'harnoor-pannu', 'jj-basson', 'navpreet-singh', 'onkar-tarmale', 'rohan-rana', 'siddharth-joon']);
  });
  it('knows everyone who played in IPL 2026', () => {
    const cs = new Set(players2026.map(p => p.cs));
    for (const id of Object.keys(replayFile)) { const m = match2026(id); for (const n of Object.values(m.info.players).flat()) expect(cs.has(m.info.registry.people[n]!), n).toBe(true); }
  });
  it('reads initials, order and spelling, and never guesses between two', () => {
    expect(fit('RD Gaikwad', 'Ruturaj Gaikwad')).toBe(1);
    expect(fit('Yadav Suryakumar', 'Suryakumar Yadav')).toBe(2);
    expect(fit('Rohit Yadav', 'Suryakumar Yadav')).toBe(0);
    const two = [{ id: 'a', name: 'Arjun Singh' }, { id: 'b', name: 'Akash Singh' }].map(p => ({ ...p, team: 'MI', role: 'BAT' as const, os: false, rating: 50 }));
    expect(byName(two, 'A Singh', 'MI')).toBeNull();
    expect(byName(two, 'Arjun Singh', 'MI')?.id).toBe('a');
    expect(byName(two, 'Arjun Singh', 'CSK')).toBeNull();
    const reg = new Register(two);
    expect(reg.match('cricketdata', 'x1', 'A Singh', 'MI', 0)).toBeNull();
    expect([...reg.gaps.values()]).toMatchObject([{ source: 'cricketdata', id: 'x1', name: 'A Singh' }]);
    reg.link('cricketdata', 'x1', 'b');
    expect(reg.gaps.size).toBe(0);
    expect(reg.match('cricketdata', 'x1', 'A Singh', 'MI', 0)).toBe('b');
    // his id is taken: someone else with his name is a new person
    expect(reg.match('cricketdata', 'x2', 'Akash Singh', 'MI', 0)).toBeNull();
  });
});

describe('reading a match', () => {
  const who = (cs: string) => players2026.find(p => p.cs === cs)?.id ?? null;
  it('adds up: the players’ numbers make the innings totals', () => {
    for (const id of Object.keys(replayFile)) {
      const m = match2026(id), c = fromCricsheet(m, 'm', who, 0);
      for (const i of c.innings) {
        const bowled = c.players.filter(p => p.team !== i.team && p.bowl);
        const extras = m.innings!.filter(x => !x.super_over && fromTeam(x.team) === i.team).flatMap(x => x.overs.flatMap(o => o.deliveries)).reduce((n, d) => n + (d.extras?.byes ?? 0) + (d.extras?.legbyes ?? 0) + (d.extras?.penalty ?? 0), 0);
        expect(bowled.reduce((n, p) => n + p.bowl!.runs, 0) + extras, id).toBe(i.runs);
        expect(bowled.reduce((n, p) => n + p.bowl!.balls, 0), id).toBe(i.balls);
      }
      for (const t of new Set(c.players.map(p => p.team))) expect(c.players.filter(p => p.team === t && p.xi).length, id).toBe(11);
    }
  });
  it('gives the live API’s scorecard and Cricsheet’s ball-by-ball the same numbers', () => {
    let now = 0;
    const r = new Replay(replayFile, players2026, () => now, 'none');
    for (const x of r.matches.slice(0, 30)) {
      now = x.end + MIN;
      const fx = { id: 'm1', home: fromTeam(x.m.info.teams[0]!), away: fromTeam(x.m.info.teams[1]!) } as Fixture;
      const reg = new Register(players2026.map(p => ({ ...p }))), final = fromCricsheet(x.m, 'm1', who, now);
      const card = parseScorecard((r as unknown as { scorecard(x: unknown, now: number): unknown }).scorecard(x, now), fx, reg, now, final.players.filter(p => p.xi));
      expect(card.innings).toEqual(final.innings);
      for (const p of final.players) {
        const q = card.players.find(y => y.id === p.id);
        if (p.bat?.balls || p.bat?.out) expect(q?.bat, `${x.cs} ${p.id}`).toEqual(p.bat);
        if (p.bowl) expect(q?.bowl, `${x.cs} ${p.id}`).toEqual(p.bowl);
      }
    }
  });
  it('reads overs and match names', () => {
    expect([oversToBalls(4), oversToBalls(3.4), oversToBalls('19.5'), oversToBalls(undefined)]).toEqual([24, 22, 119, 0]);
    expect(labelOf('Chennai Super Kings vs Mumbai Indians, 12th Match, Indian Premier League 2027')).toEqual({ label: 'Match 12', no: 12 });
    expect(labelOf('TBC vs TBC, Qualifier 2, Indian Premier League 2027').no).toBe(73);
    expect(labelOf('A vs B, Final').no).toBe(74);
  });
});

/** A small zip: one stored file and one deflated. */
function zip(files: [string, string][]): Uint8Array {
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [i, [name, text]] of files.entries()) {
    const raw = Buffer.from(text), data = i % 2 ? raw : deflateRawSync(raw), n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(i % 2 ? 0 : 8, 8); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(i % 2 ? 0 : 8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(h, n, data); dir.push(c, n); at += 30 + n.length + data.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, d, e]));
}

describe('Cricsheet’s download', () => {
  it('takes the IPL matches out of the zip, and asks again only when it has changed', async () => {
    const other = JSON.stringify({ info: { event: { name: 'Big Bash League' } } });
    const body = zip([['1527674.json', replayFile[Object.keys(replayFile)[0]!]!], ['999.json', other], ['README.txt', 'hello']]);
    const asked: (string | null)[] = [];
    const src = cricsheet((async (_: string, o?: RequestInit) => { const since = new Headers(o?.headers).get('if-modified-since'); asked.push(since); return since === 'Mon' ? new Response(null, { status: 304 }) : new Response(body as BodyInit, { headers: { 'last-modified': 'Mon' } }); }) as typeof fetch);
    const got = await src.recent(null);
    expect(got?.matches.map(m => m[0])).toEqual(['1527674']);
    expect(await src.recent(got!.stamp)).toBeNull();
    expect(asked).toEqual([null, 'Mon']);
  });
});

const quiet = { recent: async () => null };
function feed(over: Partial<ConstructorParameters<typeof FeedCore>[0]> = {}, at = istTime('2026-03-27', '09:00')) {
  const store = new MemoryStore(), clock = { now: at };
  const make = () => new FeedCore({ store, now: () => clock.now, players: players2026, live: null, final: quiet, ...over });
  return { store, clock, make, f: make() };
}

describe('the feed', () => {
  it('makes no call to the live API while it is off, whatever is planned', async () => {
    let real = 0;
    const src = cricketData('secret', (async () => { real++; return new Response('{}'); }) as typeof fetch);
    expect(src).toBeTruthy(); // making one calls nobody
    const { f, clock } = feed();
    f.setSettings({ limit: 2000, series: 'ipl' });
    f.setFixtures('2026-03-28 19:30, RCB v SRH, Bengaluru, Match 1');
    for (let i = 0; i < 200; i++) { clock.now += 10 * MIN; await f.tick(); }
    expect(real).toBe(0);
    expect(f.status().day.used).toBe(0);
    expect(f.status().live).toBe(false);
  });

  it('plays all of IPL 2026: every match ends final, exactly as Cricsheet has it, inside the budget', async () => {
    const clock = { now: istTime('2026-03-26', '08:00') }, store = new MemoryStore();
    const r = new Replay(replayFile, players2026, () => clock.now);
    const make = () => new FeedCore({ store, now: () => clock.now, players: players2026, live: r.live(), final: r.final() });
    let f = make();
    f.setSettings({ limit: 100, cost: 1, series: 'ipl' });
    const seen = new Map<string, Set<string>>();
    for (let n = 0; clock.now < istTime('2026-06-03', '12:00'); n++) {
      const next = await f.tick();
      clock.now = Math.max(clock.now + 1000, next);
      if (n % 97 === 0) { f = make(); for (const [id, k] of Object.entries(f.cards())) seen.set(id, (seen.get(id) ?? new Set()).add(k.card.status)); } // evicted: it all comes back from storage
    }
    const days = store.list<CallLog[]>('calls:');
    for (const [day, calls] of days) expect(calls.reduce((s, c) => s + c.cost, 0), day).toBeLessThanOrEqual(100);
    expect(days.some(([, c]) => c.filter(x => x.kind === 'scorecard').length > 70)).toBe(true);
    expect(f.fixtures.map(x => x.id).sort()).toEqual(r.matches.map(x => `m${x.no}`).sort());
    expect(f.reg.gaps.size).toBe(0);
    const who = (cs: string) => players2026.find(p => p.cs === cs)!.id;
    let fixed = 0;
    for (const x of r.matches) {
      const k = f.kept(`m${x.no}`)!, want = fromCricsheet(x.m, `m${x.no}`, who, 0);
      expect(k.card.status, x.label).toBe('final');
      expect(k.card.players, x.label).toEqual(want.players);
      if (k.fixed) { fixed++; expect(k.was!.source).toBe('live'); expect(k.changes!.every(c => c.was !== c.now)).toBe(true); expect(k.changes!.length).toBeGreaterThan(0); }
    }
    expect(fixed).toBeGreaterThan(5);
    expect(new Set([...seen.values()].flatMap(s => [...s]))).toEqual(new Set(['toss', 'live', 'done', 'final']));
  }, 60_000);

  it('retries a failed call from the reserve, and logs both', async () => {
    let n = 0;
    const live: LiveSource = { call: async () => { if (n++ === 0) throw new Error('HTTP 502'); return { status: 'success', data: { matchList: [] }, info: { hitsToday: 40 } }; } };
    const { f, clock, store } = feed({ live });
    f.setSettings({ series: 'ipl' });
    const next = await f.tick();
    expect(next - clock.now).toBeLessThanOrEqual(MIN);
    clock.now = next;
    await f.tick();
    expect(store.list<CallLog[]>('calls:')[0]![1].map(c => [c.kind, c.ok, !!c.retry])).toEqual([['schedule', false, false], ['cricsheet', true, false], ['schedule', true, true]]);
    expect(f.status().day.used).toBe(40); // the API counts more than we do: believe it
    expect(f.status().day.retries).toBe(1);
  });

  it('takes fixtures by hand, updates them, and leaves a started match alone', () => {
    const { f, clock } = feed();
    expect(f.setFixtures('2026-03-28 19:30, RCB v SRH, Bengaluru, Match 1\n2026-05-31 19:30, TBC v TBC, , Final')).toEqual({ added: 2 });
    expect(f.fixtures.map(x => [x.id, x.home, x.label])).toEqual([['m1', 'RCB', 'Match 1'], ['m74', null, 'Final']]);
    expect(f.setFixtures('nonsense')).toHaveProperty('error');
    expect(f.setFixtures('2026-03-28 19:30, RCB v XYZ')).toHaveProperty('error');
    expect(f.editFixture('m1', { start: istTime('2026-03-28', '20:00') })).toBeNull();
    clock.now = istTime('2026-03-28', '20:01');
    expect(f.editFixture('m1', { start: istTime('2026-03-28', '21:00') })).toMatch(/locked/);
    expect(f.setFixtures('2026-03-28 22:00, MI v CSK, Mumbai, Match 1')).toEqual({ added: 0 });
    expect(f.fixture('m1')).toMatchObject({ home: 'RCB', start: istTime('2026-03-28', '20:00') });
  });

  it('takes a scorecard by hand, logs it, and lets Cricsheet correct it', () => {
    const { f, clock, make, store } = feed();
    f.setFixtures('2026-03-28 19:30, RCB v SRH, Bengaluru, Match 1');
    const [cs] = Object.keys(replayFile), full = fromCricsheet(match2026(cs!), 'm1', id => players2026.find(p => p.cs === id)!.id, 0);
    const mine: Card = { ...full, status: 'done', source: 'manual', players: full.players.map((p, i) => (i === 0 ? { ...p, field: { catches: 5, stumpings: 0, direct: 0, shared: 0 } } : p)) };
    expect(f.setCard(mine)).toMatch(/hasn’t started/);
    clock.now = istTime('2026-03-28', '23:30');
    expect(f.setCard({ ...mine, players: [...mine.players, mine.players[0]] })).toMatch(/twice/);
    expect(f.setCard({ ...mine, players: mine.players.map((p, i) => (i ? p : { ...p, bat: { runs: 3, balls: 1, fours: 1, sixes: 0, out: false } })) })).toMatch(/batting/);
    expect(f.setCard(mine)).toBeNull();
    // the live API never overwrites it
    expect(f.putCard({ ...full, source: 'live', status: 'live' })).toBe(false);
    expect(f.putFinal(cs!, match2026(cs!))).toBe(true);
    const k = make().kept('m1')!;
    expect([k.card.source, k.card.status, k.was?.source, !!k.fixed]).toEqual(['cricsheet', 'final', 'manual', true]);
    expect(f.putFinal(cs!, match2026(cs!))).toBe(false); // nothing new the second time
    // and an admin can correct even that: Cricsheet doesn't undo it
    clock.now += HOUR;
    expect(f.setCard(mine)).toBeNull();
    const edits = store.list<EditLog>('edit:').map(e => e[1].what);
    expect(edits).toEqual(['fixtures', 'scorecard', 'scorecard']);
  });

  it('adds signings and moves players, and remembers both', () => {
    const { f, make } = feed();
    expect(f.addPlayer({ id: 'new-man', name: 'New Man', team: 'MI', role: 'PACE', os: false, rating: 55 })).toBeNull();
    expect(f.addPlayer({ id: 'virat-kohli', name: 'Virat Kohli', team: 'CSK', role: 'BAT', os: false, rating: 90 })).toBeNull();
    expect(f.addPlayer({ id: 'x', name: '', team: 'MI', role: 'PACE', os: false, rating: 55 })).toBeTruthy();
    expect(make().changedPlayers().map(p => [p.id, p.team])).toEqual([['virat-kohli', 'CSK'], ['new-man', 'MI']]);
  });
});

function fromTeam(club: string): string { return ({ 'Chennai Super Kings': 'CSK', 'Mumbai Indians': 'MI', 'Royal Challengers Bengaluru': 'RCB', 'Kolkata Knight Riders': 'KKR', 'Sunrisers Hyderabad': 'SRH', 'Rajasthan Royals': 'RR', 'Delhi Capitals': 'DC', 'Punjab Kings': 'PBKS', 'Gujarat Titans': 'GT', 'Lucknow Super Giants': 'LSG' } as Record<string, string>)[club]!; }
