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
