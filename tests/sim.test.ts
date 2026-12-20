import { describe, expect, it } from 'vitest';
import { getSeasonModel, getSeason } from '../src/data/all';
const data = getSeason(2027);
import { createAuction, simulateUntil } from '../src/engine/auction';
import { dlsPar, makeStats, playMatch, resource } from '../src/sim/match';
import { profileFor, type SimInput } from '../src/sim/model';
import { makeFixtures, pickSide, simulateSeasons } from '../src/sim/season';

const model = getSeasonModel(2027);

function aiSquads(seed: string): SimInput {
  const s = createAuction(data, { realism: 0.7, humans: [] }, seed);
  simulateUntil(data, s, () => false);
  return { season: 2027, teams: Object.values(s.teams).map(t => ({ id: t.id, squad: t.squad })) };
}

describe('fixtures', () => {
  it('gives every team 14 league matches, 70 in all, 7 at home', () => {
    const f = makeFixtures(model, data.teams.map(t => t.id));
    expect(f).toHaveLength(70);
    for (const t of data.teams) {
      expect(f.filter(m => m.home === t.id || m.away === t.id)).toHaveLength(14);
      expect(f.filter(m => m.home === t.id)).toHaveLength(7);
    }
  });
});

describe('side selection', () => {
  const input = aiSquads('pick');
  it('fields a keeper, at most four overseas and enough bowlers', () => {
    for (const t of input.teams) {
      const players = t.squad.map(e => profileFor(e, t.id));
      const side = pickSide(t.id, players, true);
      const all = new Set([...side.batting, ...side.bowlers.filter(b => b.bowl >= 0.3)]);
      expect(side.batting).toHaveLength(11);
      expect([...all].filter(p => p.overseas).length).toBeLessThanOrEqual(4);
      expect(side.batting.some(p => p.keeper)).toBe(true);
      expect(side.bowlers.filter(b => b.bowl >= 0.3).length).toBeGreaterThanOrEqual(5);
    }
  });
});

describe('DLS', () => {
  it('has the right shape: full resources at the start, none when all out', () => {
    expect(resource(50, 0)).toBeCloseTo(100, 5);
    expect(resource(20, 0)).toBeGreaterThan(54);
    expect(resource(20, 0)).toBeLessThan(59);
    expect(resource(10, 9)).toBeLessThan(resource(10, 2));
    expect(resource(5, 10)).toBe(0);
  });
  it('sets a lower par the earlier the chase stops, and a higher one with more wickets down', () => {
    expect(dlsPar(180, 20, 60, 2)).toBeLessThan(dlsPar(180, 20, 90, 2));
    expect(dlsPar(180, 20, 60, 6)).toBeGreaterThan(dlsPar(180, 20, 60, 1));
    expect(dlsPar(180, 20, 120, 0)).toBe(180);
  });
});

describe('match engine', () => {
  it('produces believable T20 scores', () => {
    const input = aiSquads('scores');
    const sides = input.teams.map(t => pickSide(t.id, t.squad.map(e => { const p = profileFor(e, t.id); return p; }), true));
    let n = 0;
    const all = input.teams.flatMap(t => t.squad);
    const stats = makeStats(all.length);
    sides.forEach((s, i) => [...s.batting, ...s.bowlers].forEach(p => { p.idx = i; }));
    const rng = { rngState: 42 };
    let runs = 0, wkts = 0;
    const venue = { ...model.venues[0]!, rain: 0 };
    for (let k = 0; k < 400; k++) {
      const a = sides[k % 10]!, b = sides[(k + 3) % 10]!;
      const r = playMatch(rng, a, b, venue, stats);
      runs += r.inn1.runs; wkts += r.inn1.wkts; n++;
      expect(r.winner === a.team || r.winner === b.team).toBe(true);
    }
    expect(runs / n).toBeGreaterThan(160);
    expect(runs / n).toBeLessThan(205);
    expect(wkts / n).toBeGreaterThan(4.5);
    expect(wkts / n).toBeLessThan(8);
  });
});

describe('season', () => {
  const input = aiSquads('season');
  const out = simulateSeasons(input, model, 'test-seed', 150);

  it('turns into odds that add up', () => {
    const sum = (k: 'title' | 'final' | 'playoffs' | 'top2') => out.teams.reduce((a, t) => a + t[k], 0);
    expect(sum('title')).toBeCloseTo(1, 6);
    expect(sum('final')).toBeCloseTo(2, 6);
    expect(sum('playoffs')).toBeCloseTo(4, 6);
    expect(sum('top2')).toBeCloseTo(2, 6);
    for (const t of out.teams) expect(t.positions.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
  });

  it('hands out 2 points a game, 1 each for a washout', () => {
    const total = out.teams.reduce((a, t) => a + t.avgPoints, 0);
    expect(total).toBeGreaterThan(136);
    expect(total).toBeLessThanOrEqual(140.0001);
    const table = out.sample!.table;
    expect(table.every(r => r.played === 14 && r.won + r.lost + r.nr === 14)).toBe(true);
    expect(table.reduce((a, r) => a + r.points, 0)).toBe(table.reduce((a, r) => a + 2 * r.won + r.nr, 0));
  });

  it('gives the same odds for the same squads and seed, on any device', () => {
    const again = simulateSeasons(input, model, 'test-seed', 150);
    expect(again.teams).toEqual(out.teams);
  });

  it('favours a stronger squad', () => {
    // Ratings only shape players with no IPL record, so swap DC's squad for unknowns rated 95.
    const boosted: SimInput = { ...input, teams: input.teams.map(t => t.id === 'DC' ? { ...t, squad: t.squad.map(p => ({ ...p, playerId: `${p.playerId}~star`, rating: 95 })) } : t) };
    const base = out.teams.find(t => t.id === 'DC')!;
    const strong = simulateSeasons(boosted, model, 'test-seed', 150).teams.find(t => t.id === 'DC')!;
    expect(strong.avgPoints).toBeGreaterThan(base.avgPoints + 2);
    expect(strong.title).toBeGreaterThan(base.title);
  });

  it('reports a full sample season with a champion from the final', () => {
    const s = out.sample!;
    expect(s.playoffs.map(p => p.stage)).toEqual(['Qualifier 1', 'Eliminator', 'Qualifier 2', 'Final']);
    expect(s.champion).toBe(s.playoffs[3]!.winner);
    expect(out.players.length).toBeGreaterThan(10);
  });
});
