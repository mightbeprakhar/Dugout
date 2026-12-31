// The test season: all of IPL 2026 as if it were live, through the same feed, budget, corrections and locks, with
// a hundred bots, a dozen people who use the site's own requests, and an auction league. Everything is checked
// against Cricsheet's ball-by-ball, scored again here in the plainest way.
import { beforeAll, describe, expect, it } from 'vitest';
import '../src/data/all';
import { getSeason } from '../src/data/load';
import { createAuction, simulateUntil } from '../src/engine/auction';
import { Accounts, Limiter } from '../src/fantasy/accounts';
import { answer, type Door } from '../src/fantasy/api';
import type { RoomSetup } from '../src/fantasy/auction';
import { SPEED, gameNow, realAt } from '../src/fantasy/clock';
import { fromCricsheet } from '../src/fantasy/cricsheet';
import { FeedCore, type CallLog } from '../src/fantasy/feed';
import { GameCore, OPENS } from '../src/fantasy/game';
import { cardPoints } from '../src/fantasy/points';
import { BOTS, IDLE, PRACTICE_START, idle, isOverDue, playBots, practiceClock, practiceOpen, randomMatchTeam, randomSeasonTeam, restartAt } from '../src/fantasy/practice';
import { Replay } from '../src/fantasy/replay';
import { squadOf, type Eleven, type MySeason } from '../src/fantasy/season';
import { groupOf, matchTeamError, type MatchTeam, type Priced } from '../src/fantasy/squad';
import { MemoryStore } from '../src/fantasy/store';
import { DAY, HOUR, MIN } from '../src/fantasy/time';
import type { Role } from '../src/engine/types';
import { players2026, replayFile } from './helpers/replay';
import { withLeagueRules } from '../src/data/leagueAuction';

type Team = Omit<MatchTeam, 'at'>;
const PEOPLE = 12, roleOf = new Map(players2026.map(p => [p.id, p.role])), csId = new Map(players2026.map(p => [p.cs, p.id]));

/** One whole season. What everybody had at each lock is written down here as well, apart from the game's own rows. */
async function season() {
  const clock = { now: PRACTICE_START }, feedStore = new MemoryStore(), store = new MemoryStore(), people = new MemoryStore();
  const replay = new Replay(replayFile, players2026, () => clock.now, 'test season');
  const due = { all: false, cards: new Set<string>() }, syncs = { n: 0 };
  const makeFeed = () => new FeedCore({ store: feedStore, now: () => clock.now, players: players2026, live: replay.live(), final: replay.final(), onChange: w => { if (w.match) due.cards.add(w.match); else due.all = true; } });
  const makeGame = () => new GameCore({ store, now: () => clock.now, mode: 'practice', players: players2026 });
  let feed = makeFeed(), g = makeGame();
  feed.setSettings({ limit: 100, cost: 1, series: 'practice' });
  const sync = () => {
    if (!due.all && !due.cards.size) return;
    syncs.n++;
    g.sync({ ...(due.all ? { fixtures: feed.fixtures, players: feed.changedPlayers() } : {}), cards: [...due.cards].map(id => { const k = feed.kept(id)!; return { card: k.card, ...(k.fixed ? { fixed: k.fixed } : {}) }; }) });
    due.all = false; due.cards.clear();
  };

  // twelve people, each with their own address, asking as a browser does
  const accounts = new Accounts(people, () => clock.now), rooms: RoomSetup[] = [];
  const door = (): Door => ({ game: g, accounts: null, limit: new Limiter(), openRoom: async r => { rooms.push(r); return null; }, who: async t => { const u = accounts.byToken(t); return u && { id: u.id, name: u.name }; } });
  const made = Array.from({ length: PEOPLE }, (_, i) => { const r = accounts.create(`Person ${i + 1}`, `10.0.0.${i}`); if ('error' in r) throw new Error(r.error); return r; });
  const ask = (i: number, b: Record<string, unknown>) => answer(door(), b, made[i]!.token, `10.0.0.${i}`);
  const saved = new Map<string, Team>(), squads = new Map<string, Eleven & { t: boolean }>(), late: unknown[] = [], refused: string[] = [];
  /** match → who → team, and gameweek → who → team, as they stood one millisecond before the lock. */
  const atLock = new Map<string, Map<string, Team>>(), atWeek = new Map<number, Map<string, Eleven & { t: boolean }>>();
  const rng = { rngState: 7 }, entered = new Set<string>(), log: string[] = [];

  const play = async () => {
    for (const f of g.fixtures) {
      if (entered.has(f.id) || g.editable(f.id)) continue;
      entered.add(f.id);
      for (let i = 0; i < PEOPLE; i++) {
        const t = randomMatchTeam(rng, g.pool(f.id)!)!, r = await ask(i, { op: 'saveMatch', match: f.id, ...t });
        if ('error' in r) refused.push(String(r.error)); else saved.set(`${f.id}:${made[i]!.me.id}`, t);
      }
    }
    const w = g.season.open();
    if (w && !entered.has(`w${w.n}`)) {
      entered.add(`w${w.n}`);
      for (let i = 0; i < PEOPLE; i++) if (w.n === 1 ? i < 9 : i === 9 && w.n === 4) { // nine from the start, one late
        const t = randomSeasonTeam(rng, g.season.pool())!, r = await ask(i, { op: 'saveSeason', ...t, boost: i === 0 ? 'triple' : null }) as unknown as MySeason & { error?: string };
        if (r.error) refused.push(r.error); else squads.set(made[i]!.me.id, { ...t, t: i === 0 });
      }
      if (w.n === 2) squads.get(made[0]!.me.id)!.t = false; // the booster was for one week
    }
  };
  // an auction league: four people, and computer clubs up to six
  const l = (await ask(0, { op: 'leagueNew', kind: 'auction', name: 'Test league', squad: 16 }) as unknown as { league: { code: string } }).league.code;
  const auction = async () => {
    for (const i of [1, 2, 3]) await ask(i, { op: 'leagueJoin', code: l });
    const r = await ask(0, { op: 'auctionOpen', code: l });
    if ('error' in r) throw new Error(String(r.error));
    const s = rooms[0]!, data = withLeagueRules(getSeason(s.season), s.league), x = createAuction(data, { realism: 0, humans: [] }, 'test');
    simulateUntil(data, x, () => false);
    const no = g.auction.auctioned(l, { room: s.room, squads: Object.fromEntries(Object.values(x.teams).map(t => [t.id, t.squad.map(p => ({ id: p.playerId, lakh: p.priceLakh! }))])) });
    if (no) throw new Error(no);
  };

  const end = restartAt(replay.matches);
  let next = clock.now, steps = 0, awake = 0, was = clock.now, traded = false;
  while (clock.now < end) {
    // the next thing to happen: the feed, the game's clock, or one millisecond before or at a start, to try the lock
    const start = Math.min(...g.fixtures.filter(f => f.start > clock.now).map(f => f.start), Infinity);
    clock.now = Math.min(end, Math.max(clock.now + 1, Math.min(next, start - 1 > clock.now ? start - 1 : start)));
    const about = g.fixtures.filter(f => f.start === clock.now + 1), now = g.fixtures.filter(f => f.start === clock.now);
    for (const f of about) {
      atLock.set(f.id, new Map([...Array.from({ length: BOTS }, (_, i) => `bot${i + 1}`), ...made.map(m => m.me.id)].flatMap(u => { const t = u.startsWith('bot') ? g.matchTeam(u, f.id) : saved.get(`${f.id}:${u}`); return t ? [[u, t] as [string, Team]] : []; })));
      // the last millisecond still counts
      const t = randomMatchTeam(rng, g.pool(f.id)!)!, r = await ask(11, { op: 'saveMatch', match: f.id, ...t });
      if ('error' in r) refused.push(String(r.error)); else atLock.get(f.id)!.set(made[11]!.me.id, t);
      const w = g.season.open()!;
      if (w.lock === f.start) atWeek.set(w.n, new Map([...Array.from({ length: BOTS }, (_, i) => `bot${i + 1}`), ...made.map(m => m.me.id)].flatMap(u => { const b = u.startsWith('bot') ? g.season.team(u) : undefined, x = b ? { p: b.p, b: b.b, c: b.c, v: b.v, t: b.boost === 'triple' } : squads.get(u); return x ? [[u, { ...x }] as [string, Eleven & { t: boolean }]] : []; })));
    }
    for (const f of now) for (const i of [0, 5]) late.push(await ask(i, { op: 'saveMatch', match: f.id, ...randomMatchTeam(rng, g.pool(f.id)!)! })); // on the dot, and before anything has ticked
    if (now.length || about.length) { g.tick(); continue; }
    // an object sleeps ten real seconds after its last piece of work
    awake += Math.min((clock.now - was) / SPEED, 10_000); was = clock.now;
    next = await feed.tick();
    sync();
    next = Math.min(next, g.tick());
    playBots(g, 'test'); await play();
    if (!rooms.length && g.fixtures.length) await auction();
    if (!traded && g.auction.weeks(g.auction.get(l)!)[2] && g.auction.sides(l, 2).length) {
      traded = true;
      // one trade and one pickup, by request
      const v = g.auction.get(l)!, [a, b] = [made[0]!.me.id, made[1]!.me.id];
      outer: for (const x of v.squads[a]!) for (const y of v.squads[b]!) if (roleOf.get(x.id) === roleOf.get(y.id) && !('error' in await ask(0, { op: 'auctionOffer', code: l, to: b, give: [x.id], get: [y.id] }))) { log.push(`${x.id}>${y.id}`); break outer; }
      const r = await ask(1, { op: 'auctionTrade', code: l, id: g.auction.get(l)!.trades[0]!.id, answer: 'accept' });
      if ('error' in r) refused.push(String(r.error));
      const own = v.squads[made[2]!.me.id]!, free = g.auction.free(v).find(p => !p.os && !p.joined)!, c = await ask(2, { op: 'auctionClaim', code: l, add: free.id, drop: own.find(p => groupOf(roleOf.get(p.id)!) === groupOf(free.role))?.id ?? own[0]!.id });
      if ('error' in c) refused.push(String(c.error)); else log.push(free.id);
    }
    if (++steps % 211 === 0) { feed = makeFeed(); g = makeGame(); } // evicted: everything comes back from storage
  }
  return { clock, replay, feed, g, feedStore, store, atLock, atWeek, late, refused, made, league: l, log, syncs: syncs.n, awake };
}

let s: Awaited<ReturnType<typeof season>>;
/** Every player's true points in each match, straight from Cricsheet. */
let truth: Map<string, { pts: Record<string, number>; played: Set<string>; void: boolean }>;
beforeAll(async () => {
  s = await season();
  truth = new Map(s.replay.matches.map(x => { const c = fromCricsheet(x.m, `m${x.no}`, id => csId.get(id)!, 0); return [`m${x.no}`, { pts: cardPoints(c, id => roleOf.get(id)!), played: new Set(c.players.filter(p => p.xi || p.sub).map(p => p.id)), void: c.status === 'void' }]; }));
}, 120_000);

const near = (a: Record<string, number>, b: Record<string, number>) => { expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort()); for (const k of Object.keys(b)) expect(a[k], k).toBeCloseTo(b[k]!, 6); };

/** A match team's points, the long way round. */
function plain(t: Team, m: string, pool: Map<string, Priced>): number {
  const { pts, played } = truth.get(m)!, count = (ids: string[], g: string) => ids.filter(id => groupOf(pool.get(id)!.role) === g).length;
  const legal = (ids: string[]) => {
    const wk = count(ids, 'WK'), bat = count(ids, 'BAT'), ar = count(ids, 'AR'), bowl = count(ids, 'BOWL'), first = pool.get(ids[0]!)!.team, one = ids.filter(id => pool.get(id)!.team === first).length;
    return wk >= 1 && wk <= 4 && bat >= 3 && bat <= 6 && ar >= 1 && ar <= 4 && bowl >= 3 && bowl <= 6 && Math.max(one, 11 - one) <= 7 && ids.reduce((n, id) => n + pool.get(id)!.credits, 0) <= 100;
  };
  let team = t.p.slice();
  const bench = t.b.filter(id => played.has(id));
  for (const id of t.p) if (!played.has(id)) {
    const swap = (b: string) => team.map(x => (x === id ? b : x)), group = groupOf(pool.get(id)!.role);
    const by = [...bench.filter(b => groupOf(pool.get(b)!.role) === group), ...bench].find(b => legal(swap(b)));
    if (by) { team = swap(by); bench.splice(bench.indexOf(by), 1); }
  }
  let n = team.reduce((x, id) => x + (pts[id] ?? 0), 0);
  if (played.has(t.c)) n += (pts[t.c] ?? 0) + (played.has(t.v) ? (pts[t.v] ?? 0) / 2 : 0); else if (played.has(t.v)) n += pts[t.v] ?? 0;
  return n;
}

describe('a whole test season', () => {
  it('ends with every match final, and every point as Cricsheet has it', () => {
    expect(s.refused).toEqual([]);
    expect(s.g.fixtures).toHaveLength(s.replay.matches.length);
    let fixed = 0;
    for (const f of s.g.fixtures) {
      const r = s.g.results.get(f.id)!, t = truth.get(f.id)!;
      expect(r.status, f.label).toBe(t.void ? 'void' : 'final');
      expect(r.pts, f.label).toEqual(t.pts);
      if (r.fixed) fixed++;
    }
    expect(fixed).toBeGreaterThan(5); // some had to be corrected
  });
  it('never spends more calls than the plan has, on any day', () => {
    const days = s.feedStore.list<CallLog[]>('calls:').map(([, c]) => c.reduce((n, x) => n + x.cost, 0));
    expect(days.length).toBeGreaterThan(55);
    expect(Math.max(...days)).toBeLessThanOrEqual(100);
    expect(Math.max(...days)).toBeGreaterThan(70);
  });
  it('locks every team at the start, to the millisecond', () => {
    expect(s.late).toHaveLength(2 * s.replay.matches.length);
    for (const x of s.late) expect(x).toEqual({ error: expect.stringMatching(/locked/) });
    for (const [m, teams] of s.atLock) {
      const kept = new Map(s.g.locked(m).map(t => [t.u, t]));
      expect([...kept.keys()].sort()).toEqual([...teams.keys()].sort());
      for (const [u, t] of teams) { const { p, b, c, v } = kept.get(u)!; expect({ p, b, c, v }, `${m} ${u}`).toEqual({ p: t.p, b: t.b, c: t.c, v: t.v }); }
    }
    expect(s.atLock.size).toBe(s.replay.matches.length);
    expect(s.atLock.get('m1')!.size).toBeGreaterThan(90);
  });
  it('has the match tables right, one by one and over the season', () => {
    const total: Record<string, number> = {};
    for (const [m, teams] of s.atLock) {
      const pool = s.g.pool(m)!, want = Object.fromEntries([...teams].map(([u, t]) => { expect(matchTeamError(t, pool), `${m} ${u}`).toBeNull(); return [u, plain(t, m, pool)]; })), rows = s.g.matchTable(m);
      near(Object.fromEntries(rows.map(r => [r.u, r.p])), want);
      for (const r of rows) expect(r.rank).toBe(1 + rows.filter(x => x.p > r.p).length);
      if (!truth.get(m)!.void) for (const [u, p] of Object.entries(want)) total[u] = (total[u] ?? 0) + p;
    }
    near(Object.fromEntries(s.g.matchSeasonTable().map(r => [r.u, r.p])), total);
  });
  it('has the season-long table right', () => {
    const total: Record<string, number> = {}, weeks = s.g.season.weeks();
    expect(s.atWeek.size).toBe(weeks.length);
    for (const w of weeks) {
      const by = new Map<string, number>(), played = new Set<string>();
      for (const m of w.matches) { const t = truth.get(m)!; if (t.void) continue; for (const id of t.played) { played.add(id); by.set(id, (by.get(id) ?? 0) + (t.pts[id] ?? 0)); } }
      const rows = new Map(s.g.season.weekTable(w.n).map(r => [r.u, r.p]));
      expect([...rows.keys()].sort()).toEqual([...s.atWeek.get(w.n)!.keys()].sort());
      for (const [u, t] of s.atWeek.get(w.n)!) {
        const n = (ids: string[], g: string) => ids.filter(id => groupOf(roleOf.get(id)!) === g).length;
        const legal = (ids: string[]) => ([['WK', 1, 4], ['BAT', 3, 6], ['AR', 1, 4], ['BOWL', 3, 6]] as const).every(([g, a, b]) => n(ids, g) >= a && n(ids, g) <= b);
        let team = t.p.slice();
        const bench = t.b.filter(id => played.has(id));
        for (const id of t.p) if (!played.has(id)) {
          const swap = (b: string) => team.map(x => (x === id ? b : x)), g = groupOf(roleOf.get(id) as Role), into = [...bench.filter(b => groupOf(roleOf.get(b)!) === g), ...bench].find(b => legal(swap(b)));
          if (into) { team = swap(into); bench.splice(bench.indexOf(into), 1); }
        }
        const pt = (id: string) => by.get(id) ?? 0, top = t.t ? 2 : 1;
        let p = team.reduce((x, id) => x + pt(id), 0);
        if (played.has(t.c)) p += pt(t.c) * top + (played.has(t.v) ? pt(t.v) / 2 : 0); else if (played.has(t.v)) p += pt(t.v) * top;
        expect(rows.get(u), `gameweek ${w.n} ${u}`).toBeCloseTo(p, 6);
        total[u] = (total[u] ?? 0) + p;
      }
    }
    near(Object.fromEntries(s.g.season.table().map(r => [r.u, r.p])), total);
    // nobody ended over his allowance, and prices stayed where they may
    for (const u of s.atWeek.get(1)!.keys()) { const t = s.g.season.team(u)!; expect(t.used).toBeLessThanOrEqual(s.g.season.mine(u).allowance); expect(squadOf(t)).toHaveLength(15); }
  });
  it('plays the auction league to its awards, trade and pickup included', () => {
    const a = s.g.auction.get(s.league)!, l = s.g.leagues.get(s.league)!, v = s.g.auction.view(s.made[0]!.me.id, l)!, weeks = s.g.auction.weeks(a);
    expect(l.members).toHaveLength(6);
    expect(v.table).toHaveLength(6);
    expect(v.weeks.every(w => w.locked && w.over)).toBe(true);
    expect(v.awards.map(x => x.what)).toEqual(['Champion', 'Runner-up', 'Most gameweeks won', 'Best gameweek', 'Best captain picks']);
    for (const r of v.table) expect(r.p).toBeCloseTo(weeks.reduce((n, w) => n + (s.g.auction.weekTable(s.league, w).find(x => x.u === r.u)?.p ?? 0), 0), 6);
    expect(v.table[0]!.p).toBeGreaterThan(1000);
    expect(a.trades.map(t => t.state)).toEqual(['done']);
    expect(a.squads[s.made[2]!.me.id]!.map(p => p.id)).toContain(s.log[1]);
    const all = Object.values(a.squads).flat().map(p => p.id);
    expect(new Set(all).size).toBe(all.length);
  });
  it('fits Cloudflare’s free limits even if somebody is always there', () => {
    // a season is this many real days; both objects' rows count towards one allowance
    const days = (restartAt(s.replay.matches) - PRACTICE_START) / SPEED / DAY, w = (s.store.writes + s.feedStore.writes) / days, r = (s.store.reads + s.feedStore.reads) / days;
    // 13,000 GB-seconds a day, at 128 MB an object: two of them, awake together
    expect((s.awake / 1000 / days) * 2 * 0.128).toBeLessThan(6000);
    console.log(`practice, running all day: ${Math.round(w)} rows written, ${Math.round(r)} read, ${Math.round(s.syncs / days)} syncs, awake ${(s.awake / HOUR / days).toFixed(1)} h of 24`);
    expect(w).toBeLessThan(50_000);
    expect(r).toBeLessThan(2_500_000);
  });
});

describe('the practice clock', () => {
  it('runs sixty times faster, stops when nobody is there, and goes on from the same moment', () => {
    let c = practiceClock(1000);
    expect(gameNow(c, 1000 + MIN)).toBe(PRACTICE_START + HOUR);
    expect(idle(c, 1000, 1000 + IDLE)).toBe(c);
    c = idle(c, 1000, 1000 + IDLE + 1);
    expect(c.paused).toBe(true);
    const at = gameNow(c, 5e9);
    expect(gameNow(c, 9e9)).toBe(at);
    c = idle(c, 9e9, 9e9);
    expect([c.paused, gameNow(c, 9e9), gameNow(c, 9e9 + 1000)]).toEqual([false, at, at + MIN]);
    expect(realAt(c, at + HOUR)).toBe(9e9 + MIN);
  });
  it('closes on its day, or when switched off', () => {
    const day = Date.parse('2027-03-27T00:00:00+05:30');
    expect([practiceOpen('2027-03-27', day - 1), practiceOpen('2027-03-27', day), practiceOpen('off', 0), practiceOpen('on', day), practiceOpen(undefined, day)]).toEqual([true, false, false, true, true]);
  });
  it('opens with the first match ready to pick for, and starts over once the final is settled', () => {
    const r = new Replay(replayFile, players2026, () => 0, 'x'), first = r.matches[0]!, last = r.matches.at(-1)!;
    expect(PRACTICE_START).toBeGreaterThan(first.start - OPENS);
    expect((first.start - PRACTICE_START) / SPEED).toBeGreaterThan(20 * MIN);
    for (const x of r.matches) expect(r.finalAt(x)).toBeLessThan(restartAt(r.matches));
    const c = practiceClock(0);
    expect(isOverDue(c, r.matches, realAt(c, last.end))).toBe(false);
    expect(isOverDue(c, r.matches, realAt(c, restartAt(r.matches)))).toBe(true);
    expect(realAt(c, restartAt(r.matches)) / HOUR).toBeLessThan(30);
  });
});
