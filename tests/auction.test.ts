import { describe, expect, it } from 'vitest';
import { getSeason } from '../src/data/all';
const data = getSeason(2027);
import { aiStep, bid, bidStep, canBid, closeLot, createAuction, maxBidLakh, nextBidLakh, nextLot, overseasCount, player, simulateUntil } from '../src/engine/auction';
import { grade } from '../src/engine/grade';
import type { AuctionState } from '../src/engine/types';

const runToEnd = (s: AuctionState) => simulateUntil(data, s, () => false);

describe('2027 data', () => {
  it('has 10 teams, 282 unique players and matching results', () => {
    expect(data.teams).toHaveLength(10);
    expect(new Set(data.pool.map(p => p.id)).size).toBe(282);
    for (const r of data.results) expect(() => player(data, r.playerId)).not.toThrow();
  });
  it('leaves 66 open slots, 25 of them overseas, as officially reported', () => {
    const slots = data.teams.reduce((a, t) => a + data.rules.squadMax - t.retained.length, 0);
    const os = data.teams.reduce((a, t) => a + data.rules.overseasMax - t.retained.filter(p => p.overseas).length, 0);
    expect(slots).toBe(66);
    expect(os).toBe(25);
  });
});

describe('bidding rules', () => {
  it('uses the right bid steps', () => {
    expect(bidStep(data, 30)).toBe(5);
    expect(bidStep(data, 150)).toBe(10);
    expect(bidStep(data, 300)).toBe(20);
    expect(bidStep(data, 2000)).toBe(25);
  });
  it('opens at base price and refuses a team bidding against itself', () => {
    const s = createAuction(data, { realism: 0.7, humans: ['RR'] }, 1);
    const base = player(data, s.lot!.playerId).basePriceLakh;
    expect(nextBidLakh(data, s)).toBe(base);
    expect(bid(data, s, 'RR').ok).toBe(true);
    expect(s.lot!.bidLakh).toBe(base);
    expect(bid(data, s, 'RR')).toEqual({ ok: false, reason: 'already-leading' });
  });
  it('never lets a team bid past what it needs to keep for a full squad', () => {
    const s = createAuction(data, { realism: 0.5, humans: ['GT'] }, 2);
    const gt = s.teams.GT!;
    expect(canBid(data, s, 'GT', maxBidLakh(data, gt) + 5)).toEqual({ ok: false, reason: 'purse' });
  });
  it('refuses an overseas player when the overseas slots are full', () => {
    const s = createAuction(data, { realism: 0.5, humans: ['RCB'] }, 3);
    const rcb = s.teams.RCB!;
    while (overseasCount(rcb) < data.rules.overseasMax) rcb.squad.push({ playerId: 'x' + rcb.squad.length, name: 'x', role: 'BAT', overseas: true, rating: 60, priceLakh: 30 });
    expect(player(data, s.lot!.playerId).overseas).toBe(true); // lot 1, Bevon Jacobs
    expect(canBid(data, s, 'RCB')).toEqual({ ok: false, reason: 'overseas-full' });
  });
});

describe('full auction', () => {
  it('finishes within every squad, overseas and purse limit', () => {
    for (let seed = 0; seed < 10; seed++) {
      const s = createAuction(data, { realism: 0.6, humans: [] }, seed);
      runToEnd(s);
      expect(s.phase).toBe('finished');
      for (const t of Object.values(s.teams)) {
        expect(t.squad.length).toBeLessThanOrEqual(data.rules.squadMax);
        expect(overseasCount(t)).toBeLessThanOrEqual(data.rules.overseasMax);
        expect(t.purseLakh).toBeGreaterThanOrEqual(0);
      }
    }
  });
  it('is deterministic for a seed, including after a save and reload mid-auction', () => {
    const a = createAuction(data, { realism: 0.6, humans: [] }, 'goa');
    const b = createAuction(data, { realism: 0.6, humans: [] }, 'goa');
    simulateUntil(data, a, p => p.set === 'FA2');
    simulateUntil(data, b, p => p.set === 'FA2');
    const reloaded: AuctionState = JSON.parse(JSON.stringify(b));
    runToEnd(a); runToEnd(reloaded);
    expect(reloaded.sold).toEqual(a.sold);
  });
  it('with high realism, AI teams mostly land their real buys', () => {
    let hits = 0, total = 0;
    for (let seed = 0; seed < 20; seed++) {
      const s = createAuction(data, { realism: 1, humans: [] }, seed);
      runToEnd(s);
      for (const r of data.results) { total++; if (s.sold[r.playerId]?.team === r.team) hits++; }
    }
    expect(hits / total).toBeGreaterThan(0.5);
  });
  it('gives a 0-100 grade to every team', () => {
    const s = createAuction(data, { realism: 0.6, humans: [] }, 9);
    runToEnd(s);
    for (const t of Object.values(s.teams)) {
      const g = grade(t, data.rules);
      expect(g.score).toBeGreaterThanOrEqual(0);
      expect(g.score).toBeLessThanOrEqual(100);
      expect(g.xi.length).toBe(11);
    }
  });
  it('lets a human win a lot when AI stops', () => {
    const s = createAuction(data, { realism: 0, humans: ['LSG'] }, 4);
    s.lot!.aiLimits = {};
    expect(bid(data, s, 'LSG').ok).toBe(true);
    expect(aiStep(data, s)).toBeNull();
    closeLot(data, s);
    expect(s.sold[s.lot!.playerId]?.team).toBe('LSG');
    nextLot(data, s);
    expect(s.cursor).toBe(1);
  });
});

describe('team personalities', () => {
  it('every franchise in every season has a personality, and old names map to the same one', async () => {
    const { PERSONALITIES, personalityOf, franchiseOf } = await import('../src/engine/personality');
    const { availableSeasons } = await import('../src/data/all');
    for (const y of availableSeasons) for (const t of getSeason(y).teams) expect(PERSONALITIES[franchiseOf(t.id)], `${y} ${t.id}`).toBeDefined();
    expect(personalityOf('DD')).toBe(personalityOf('DC'));
    expect(personalityOf('KXIP')).toBe(personalityOf('PBKS'));
  });

  it('taste follows the traits', async () => {
    const { personalityOf, taste, playedFor } = await import('../src/engine/personality');
    const d22 = getSeason(2022);
    const former = d22.pool.find(p => p.played?.includes('KKR'))!;
    expect(playedFor(former, 'KKR')).toBe(true);
    expect(taste(personalityOf('KKR'), former, 70, 0.5, 'KKR')).toBeGreaterThan(taste(personalityOf('KKR'), { ...former, played: [] }, 70, 0.5, 'KKR'));
    // KKR moves early, RR waits
    const p = { ...former, played: [] };
    expect(taste(personalityOf('KKR'), p, 70, 0, 'KKR')).toBeGreaterThan(taste(personalityOf('KKR'), p, 70, 1, 'KKR'));
    expect(taste(personalityOf('RR'), p, 70, 0, 'RR')).toBeLessThan(taste(personalityOf('RR'), p, 70, 1, 'RR'));
    // a marquee player is worth more to star chasers than to Moneyball
    expect(taste(personalityOf('RCB'), p, 90, 0.5, 'RCB')).toBeGreaterThan(taste(personalityOf('RR'), p, 90, 0.5, 'RR'));
  });

  it('shapes free-market squads: bowling-first franchises put more money on bowlers', () => {
    const d22 = getSeason(2022);
    const share: Record<string, [number, number]> = {};
    for (let seed = 0; seed < 24; seed++) { // any 24 give 0.11 ± 0.025, and 0.01 with every personality neutral
      const s = createAuction(d22, { realism: 0, humans: [] }, seed);
      simulateUntil(d22, s, () => false);
      for (const [id, v] of Object.entries(s.sold)) {
        const r = player(d22, id).role;
        const x = (share[v.team] ??= [0, 0]);
        x[1] += v.priceLakh;
        if (r === 'PACE' || r === 'SPIN') x[0] += v.priceLakh;
      }
    }
    const of = (ids: string[]) => ids.reduce((a, id) => a + share[id]![0], 0) / ids.reduce((a, id) => a + share[id]![1], 0);
    expect(of(['GT', 'SRH', 'RR'])).toBeGreaterThan(of(['DC', 'PBKS', 'LSG', 'RCB']) + 0.06);
  });
});

describe('nobody soaks up the money in a free market', () => {
  it.each([2022, 2024, 2025])('%i: no bid at realism 0 goes past 1.5× what the next-best player of his kind is worth', year => {
    const d = getSeason(year);
    for (let seed = 0; seed < 4; seed++) {
      const s = createAuction(d, { realism: 0, humans: [] }, seed);
      simulateUntil(d, s, () => false);
      let spent = 0;
      for (const [id, v] of Object.entries(s.sold)) {
        spent += v.priceLakh;
        const p = player(d, id), cap = s.market[id]!.capLakh!;
        expect(v.priceLakh, `${id} ${year}`).toBeLessThanOrEqual(Math.max(p.basePriceLakh, cap) * 1.001);
      }
      const real = d.results.reduce((a, r) => a + r.priceLakh, 0);
      expect(spent / real, String(year)).toBeGreaterThan(0.72);
      expect(spent / real, String(year)).toBeLessThan(1.05);
    }
  });
});

describe('realism 0.7 lands near the real auction', () => {
  // A guard on the tuning in aiLimitsFor and marketScale (full table: `npm run sim -- 0.7 20 <year>`).
  it.each([2027, 2025, 2011])('%i sells about as many players for about the same money', year => {
    const d = getSeason(year);
    const runs = 4;
    let sold = 0, spent = 0;
    for (let i = 0; i < runs; i++) {
      const s = createAuction(d, { realism: 0.7, humans: [] }, `guard-${i}`);
      simulateUntil(d, s, () => false);
      const v = Object.values(s.sold);
      sold += v.length;
      spent += v.reduce((a, x) => a + x.priceLakh, 0);
    }
    const realSpend = d.results.reduce((a, r) => a + r.priceLakh, 0);
    expect(sold / runs / d.results.length).toBeGreaterThan(0.88);
    expect(sold / runs / d.results.length).toBeLessThan(1.12);
    expect(spent / runs / realSpend).toBeGreaterThan(0.82);
    expect(spent / runs / realSpend).toBeLessThan(1.15);
  });

  it('keeps the real buyer and his underbidder in a real bidding war at realism 0.7, and nobody at realism 0', () => {
    const d = getSeason(2027);
    const war = d.results.reduce((a, b) => (b.priceLakh / player(d, b.playerId).basePriceLakh > a.priceLakh / player(d, a.playerId).basePriceLakh ? b : a));
    const at = (realism: number) => {
      const s = createAuction(d, { realism, humans: [] }, 'war');
      simulateUntil(d, s, p => p.id === war.playerId);
      return s.lot!;
    };
    expect(at(0.7).aiFirm).toContain(war.team);
    expect(at(0).aiFirm).toBeUndefined();
  });
});
