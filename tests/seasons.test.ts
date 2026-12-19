import { describe, expect, it } from 'vitest';
import { availableSeasons, getSeason, getSeasonMeta, getSeasonModel } from '../src/data/all';
import { closeLot, createAuction, maxBidLakh, rtmActor, rtmDecide, simulateUntil } from '../src/engine/auction';
import type { AuctionState, SeasonData, TeamId } from '../src/engine/types';
import { RoomCore, type Scheduler } from '../src/room/core';
import { RTM_MS } from '../src/room/protocol';
import { makeFixtures, simulateSeasons } from '../src/sim/season';

describe('season data', () => {
  it('has the past auctions and 2027', () => {
    expect(availableSeasons).toEqual(expect.arrayContaining([2014, 2018, 2022, 2023, 2024, 2025, 2027]));
  });

  for (const year of availableSeasons) {
    it(`${year}: ids, results, teams and grounds hang together`, () => {
      const d = getSeason(year);
      const meta = getSeasonMeta(year);
      const ids = new Set<string>();
      for (const p of d.pool) { expect(ids.has(p.id)).toBe(false); ids.add(p.id); }
      for (const t of d.teams) for (const r of t.retained) { expect(ids.has(r.id), `${r.id} retained and in pool`).toBe(false); ids.add(r.id); }
      expect(d.teams.map(t => t.id)).toEqual(meta.teams.map(t => t.id));
      const teamIds = new Set(d.teams.map(t => t.id));
      const pool = new Set(d.pool.map(p => p.id));
      for (const r of d.results) { expect(pool.has(r.playerId)).toBe(true); expect(teamIds.has(r.team)).toBe(true); }
      // what each team really spent fits its purse
      for (const t of d.teams) {
        const spent = d.results.filter(r => r.team === t.id).reduce((a, r) => a + r.priceLakh, 0);
        expect(spent, `${year} ${t.id}`).toBeLessThanOrEqual(t.purseLakh);
      }
      for (const p of d.pool) {
        expect(p.basePriceLakh).toBeGreaterThanOrEqual(d.rules.minPlayerPriceLakh);
        if (p.prevTeam) expect(teamIds.has(p.prevTeam)).toBe(true);
      }
      const model = getSeasonModel(year);
      for (const t of d.teams) expect(model.neutral?.length || model.venues.some(v => v.home === t.id), `${year} ${t.id} has a ground`).toBeTruthy();
      for (const v of Object.values(model.playoffs)) expect(model.venues.some(g => g.id === v)).toBe(true);
    });

    it(`${year}: an AI-only auction finishes within the rules`, () => {
      const d = getSeason(year);
      const s = createAuction(d, { realism: 0.7, humans: [] }, `t${year}`);
      simulateUntil(d, s, () => false);
      expect(s.phase).toBe('finished');
      for (const t of Object.values(s.teams)) {
        expect(t.squad.length).toBeLessThanOrEqual(d.rules.squadMax);
        expect(t.squad.filter(p => p.overseas).length).toBeLessThanOrEqual(d.rules.overseasMax);
        expect(t.purseLakh).toBeGreaterThanOrEqual(0);
        expect(t.rtmLeft ?? 0).toBeGreaterThanOrEqual(0);
      }
    });
  }

  it('renames franchises by era', () => {
    expect(getSeasonMeta(2018).teams.map(t => t.id)).toEqual(expect.arrayContaining(['DD', 'KXIP']));
    expect(getSeasonMeta(2018).teams).toHaveLength(8);
    expect(getSeasonMeta(2025).teams.find(t => t.id === 'RCB')!.name).toBe('Royal Challengers Bengaluru');
    expect(getSeasonMeta(2022).teams.find(t => t.id === 'RCB')!.name).toBe('Royal Challengers Bangalore');
  });

  it('uses real IPL records for player skills, relative to their era', () => {
    const s14 = getSeasonModel(2014).stats, s27 = getSeasonModel(2027).stats;
    expect(Object.keys(s14).length).toBeGreaterThan(100);
    expect(s14['chris-gayle']!.bat).toBeGreaterThan(0.85); // the best T20 batter of the time
    expect(s27['jasprit-bumrah']!.bowl).toBeGreaterThan(0.8);
    expect(s27['jasprit-bumrah']!.bowlType).toBe('pace');
    expect(s27['sunil-narine']!.bowlType).toBe('spin');
    // nothing from the season being auctioned leaks in
    for (const st of Object.values(s14)) expect(st.last).toBeLessThan(2014);
  });
});

describe('season formats', () => {
  it('8-team seasons play a double round-robin: 56 games, 14 each, 7 at home', () => {
    const model = getSeasonModel(2018);
    const teams = getSeason(2018).teams.map(t => t.id);
    const f = makeFixtures(model, teams);
    expect(f).toHaveLength(56);
    for (const t of teams) {
      expect(f.filter(x => x.home === t || x.away === t)).toHaveLength(14);
      expect(f.filter(x => x.home === t)).toHaveLength(7);
      expect(f.filter(x => x.home === t).every(x => x.venue.home === t)).toBe(true);
    }
  });

  it('2022 plays its league at neutral grounds in Mumbai and Pune', () => {
    const model = getSeasonModel(2022);
    const f = makeFixtures(model, getSeason(2022).teams.map(t => t.id));
    expect(f).toHaveLength(70);
    expect(new Set(f.map(x => x.venue.id))).toEqual(new Set(['wankhede', 'brabourne', 'dypatil', 'mca']));
    expect(f.every(x => x.venue.home === '')).toBe(true);
  });

  it('simulates an 8-team season with odds that add up', () => {
    const d = getSeason(2014);
    const s = createAuction(d, { realism: 0.7, humans: [] }, 'fmt');
    simulateUntil(d, s, () => false);
    const out = simulateSeasons({ season: 2014, teams: Object.values(s.teams).map(t => ({ id: t.id, squad: t.squad })) }, getSeasonModel(2014), 'fmt', 60);
    expect(out.teams).toHaveLength(8);
    expect(out.teams.reduce((a, t) => a + t.title, 0)).toBeCloseTo(1, 5);
    expect(out.teams.reduce((a, t) => a + t.playoffs, 0)).toBeCloseTo(4, 5);
    expect(out.teams.reduce((a, t) => a + t.avgPoints, 0)).toBeCloseTo(112, 0); // 56 games × 2 points
  });
});

// ---------- Right to Match ----------

/** Open a lot on a player whose old team holds RTM cards, with one AI team leading at `price`. */
function rtmLot(d: SeasonData, s: AuctionState, prev: TeamId, leader: TeamId, price: number, uncapped?: boolean) {
  const p = d.pool.find(x => x.prevTeam === prev && !x.overseas && (uncapped === undefined || (x.status === 'uncapped') === uncapped))!;
  s.lot = { playerId: p.id, bidLakh: price, leader, bids: [{ team: leader, amountLakh: price }], aiLimits: {}, status: 'open' };
  return p;
}

describe('Right to Match', () => {
  it('2018: the old team keeps him at the hammer price and spends a card', () => {
    const d = getSeason(2018);
    const s = createAuction(d, { realism: 0.7, humans: ['CSK'] }, 1);
    const p = rtmLot(d, s, 'CSK', 'MI', 300);
    const purse = s.teams.CSK!.purseLakh, cards = s.teams.CSK!.rtmLeft!;
    closeLot(d, s);
    expect(s.lot!.status).toBe('rtm');
    expect(rtmActor(s)).toBe('CSK');
    expect(rtmDecide(d, s, { kind: 'raise', toLakh: 400 })).toBe(false); // no final raise in 2018
    expect(rtmDecide(d, s, { kind: 'claim', use: true })).toBe(true);
    expect(s.sold[p.id]).toEqual({ team: 'CSK', priceLakh: 300 });
    expect(s.teams.CSK!.purseLakh).toBe(purse - 300);
    expect(s.teams.CSK!.rtmLeft).toBe(cards - 1);
    expect(s.log.at(-1)).toMatchObject({ kind: 'sold', team: 'CSK', rtm: true });
  });

  it('2018: declining sends him to the highest bidder', () => {
    const d = getSeason(2018);
    const s = createAuction(d, { realism: 0.7, humans: ['CSK'] }, 1);
    const p = rtmLot(d, s, 'CSK', 'MI', 300);
    closeLot(d, s);
    rtmDecide(d, s, { kind: 'claim', use: false });
    expect(s.sold[p.id]).toEqual({ team: 'MI', priceLakh: 300 });
    expect(s.teams.CSK!.rtmLeft).toBe(2);
  });

  it('2025: claim, then the final raise, then the match', () => {
    const d = getSeason(2025);
    const s = createAuction(d, { realism: 0.7, humans: ['PBKS', 'KKR'] }, 1);
    const p = rtmLot(d, s, 'PBKS', 'KKR', 500);
    closeLot(d, s);
    expect(rtmActor(s)).toBe('PBKS');
    rtmDecide(d, s, { kind: 'claim', use: true });
    expect(rtmActor(s)).toBe('KKR'); // the winning bidder raises
    expect(rtmDecide(d, s, { kind: 'raise', toLakh: maxBidLakh(d, s.teams.KKR!) + 25 })).toBe(false);
    rtmDecide(d, s, { kind: 'raise', toLakh: 800 });
    expect(rtmActor(s)).toBe('PBKS');
    rtmDecide(d, s, { kind: 'match', use: true });
    expect(s.sold[p.id]).toEqual({ team: 'PBKS', priceLakh: 800 });
  });

  it('2025: no raise means the old team gets him at the hammer price', () => {
    const d = getSeason(2025);
    const s = createAuction(d, { realism: 0.7, humans: ['PBKS', 'KKR'] }, 1);
    const p = rtmLot(d, s, 'PBKS', 'KKR', 500);
    closeLot(d, s);
    rtmDecide(d, s, { kind: 'claim', use: true });
    rtmDecide(d, s, { kind: 'raise', toLakh: null });
    expect(s.sold[p.id]).toEqual({ team: 'PBKS', priceLakh: 500 });
  });

  it('2025: MI may only use its RTM on an uncapped player', () => {
    const d = getSeason(2025);
    const s = createAuction(d, { realism: 0.7, humans: ['MI'] }, 1);
    const capped = d.pool.find(x => x.prevTeam === 'MI' && x.status === 'capped');
    if (capped) {
      s.lot = { playerId: capped.id, bidLakh: 200, leader: 'CSK', bids: [], aiLimits: {}, status: 'open' };
      closeLot(d, s);
      expect(s.lot!.status).toBe('sold');
    }
    rtmLot(d, s, 'MI', 'CSK', 100, true);
    closeLot(d, s);
    expect(s.lot!.status).toBe('rtm');
  });
});

function fakeClock() {
  let now = 0, id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const sched: Scheduler = {
    now: () => now,
    set: (fn, ms) => { timers.set(++id, { at: now + ms, fn }); return id; },
    clear: h => { timers.delete(h as number); },
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      let nextId = -1, nextAt = Infinity;
      for (const [k, t] of timers) if (t.at < nextAt || (t.at === nextAt && k < nextId)) { nextAt = t.at; nextId = k; }
      if (nextAt > end) break;
      const t = timers.get(nextId)!;
      timers.delete(nextId);
      now = t.at;
      t.fn();
    }
    now = end;
  };
  return { sched, advance };
}

describe('Right to Match in a room', () => {
  const setup = () => {
    const clock = fakeClock();
    const core = new RoomCore({ id: 'rtm', scheduler: clock.sched, random: () => 0.5, seed: 3 });
    core.connect('a', 'Asha');
    core.handle('a', { t: 'settings', settings: { season: 2018 } });
    core.handle('a', { t: 'claim', team: 'CSK' });
    core.handle('a', { t: 'start' });
    const d = getSeason(2018);
    const s = core.state!;
    const p = d.pool.find(x => x.prevTeam === 'CSK' && !x.overseas)!;
    // MI is the only bidder and wants him up to 4 Cr; Asha (CSK) passes
    s.lot = { playerId: p.id, bidLakh: null, leader: null, bids: [], aiLimits: { MI: 400 }, status: 'open' };
    core.handle('a', { t: 'pass', team: 'CSK' });
    return { core, clock, p };
  };

  it('asks the human old team, and their RTM wins the player', () => {
    const { core, p } = setup();
    expect(core.stage).toBe('rtm');
    const v = core.view(false);
    expect(v.lot!.rtm).toMatchObject({ team: 'CSK', stage: 'claim' });
    expect(v.clock!.totalMs).toBe(RTM_MS.normal);
    expect(core.handle('a', { t: 'rtm', team: 'CSK', use: true })).toBeNull();
    expect(core.stage).toBe('hammer');
    expect(core.state!.sold[p.id]!.team).toBe('CSK');
    expect(core.event).toMatchObject({ kind: 'sold', team: 'CSK', rtm: true });
  });

  it('lets the clock run out to mean no', () => {
    const { core, clock, p } = setup();
    clock.advance(RTM_MS.normal + 10);
    expect(core.state!.sold[p.id]!.team).toBe('MI');
  });

  it('drops claims on franchises the new season does not have', () => {
    const core = new RoomCore({ id: 'x', scheduler: fakeClock().sched });
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'GT' });
    core.handle('a', { t: 'settings', settings: { season: 2014 } });
    expect(core.members[0]!.team).toBeNull();
    expect(core.handle('a', { t: 'claim', team: 'KXIP' })).toBeNull();
  });
});
