// results.json (who really bought whom, and for how much) may only steer how closely the AI replays
// history. Ratings, sim profiles, the player card and the free market must not know it.

import { describe, expect, it } from 'vitest';
import { availableSeasons, getSeason, getSeasonModel } from '../src/data/all';
import { createAuction, estimateRating, simulateUntil } from '../src/engine/auction';
import type { SeasonData } from '../src/engine/types';
import { cardFor } from '../src/lib/playerCard';
import { profileFor } from '../src/sim/model';

const blind = (d: SeasonData): SeasonData => ({ ...d, results: [] });

describe('no hindsight', () => {
  for (const year of availableSeasons) {
    it(`${year}: emptying results.json changes no rating, sim profile or card`, () => {
      const data = getSeason(year), noRes = blind(data);
      const stats = getSeasonModel(year).stats;
      for (const p of data.pool) {
        const a = estimateRating(data, p), b = estimateRating(noRes, p);
        expect(b, p.id).toBe(a);
        const entry = { playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: a, priceLakh: 100 };
        expect(profileFor({ ...entry, rating: b }, 'X', stats[p.id]), p.id).toEqual(profileFor(entry, 'X', stats[p.id]));
        expect(cardFor(noRes, stats, p.id), p.id).toEqual(cardFor(data, stats, p.id));
      }
      for (const r of data.teams.flatMap(t => t.retained)) expect(cardFor(noRes, stats, r.id)).toEqual(cardFor(data, stats, r.id));
    });
  }

  it('the free market (realism 0) plays out the same auction without results.json', () => {
    for (const year of [2008, 2014, 2025, 2027]) {
      const data = getSeason(year);
      const a = createAuction(data, { realism: 0, humans: [] }, 7);
      const b = createAuction(blind(data), { realism: 0, humans: [] }, 7);
      expect(b.market).toEqual(a.market);
      simulateUntil(data, a, () => false);
      simulateUntil(blind(data), b, () => false);
      expect(b.log, String(year)).toEqual(a.log);
    }
  });

  it('a 2027 uncapped player is not rated from what he really sold for', () => {
    const data = getSeason(2027);
    const joon = data.pool.find(p => p.name === 'Siddharth Joon');
    expect(joon).toBeDefined();
    expect(data.results.find(r => r.playerId === joon!.id)?.priceLakh).toBeGreaterThan(1000); // ₹19.75 Cr in reality
    expect(estimateRating(data, joon!)).toBeLessThan(65);
    expect(cardFor(data, getSeasonModel(2027).stats, joon!.id).empty).toMatch(/No IPL matches before this auction/);
  });
});
