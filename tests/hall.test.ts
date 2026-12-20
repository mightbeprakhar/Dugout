// UI rules that live in plain functions: the hammer call, the skip warning and the batting order.
import { describe, expect, it } from 'vitest';
import { getSeason, getSeasonModel } from '../src/data/all';
import { createAuction, player, simulateUntil } from '../src/engine/auction';
import { bestXI } from '../src/engine/grade';
import type { SquadEntry } from '../src/engine/types';
import { battingOrder, usualPosition } from '../src/lib/battingOrder';
import { hammerCall } from '../src/lib/hammerCall';
import { lotsToSkip, skipWarning } from '../src/lib/skip';
import { squadOf } from '../src/lib/squads';
import { publicAuction } from '../src/room/core';

describe('hammer call', () => {
  it('says nothing before the opening bid, however little time is left', () => {
    for (const f of [1, 0.6, 0.4, 0.1, 0]) expect(hammerCall(f, 0)).toBe('none');
  });
  it('goes once, then twice, once someone has bid', () => {
    expect(hammerCall(0.8, 1)).toBe('none');
    expect(hammerCall(0.4, 1)).toBe('once');
    expect(hammerCall(0.1, 3)).toBe('twice');
  });
});

describe('skip warning', () => {
  const data = getSeason(2025);
  const fresh = () => createAuction(data, { realism: 0.7, humans: ['MI'] }, 'skip');

  it('always asks before skipping to the results, and names the shortfall', () => {
    const a = publicAuction(fresh());
    const w = skipWarning(data, a, ['MI'], 'end');
    const n = squadOf(data, a, 'MI').length;
    expect(w.ask).toBe(true);
    expect(w.lines[0]).toBe(`Your franchise passes on every remaining lot (${a.order.length} lots), and the auction ends.`);
    expect(w.lines).toContain(`MI has ${n} players, ${data.rules.squadMin - n} below the minimum.`);
  });

  it('asks before skipping a set only while a human team is below the minimum', () => {
    const s = fresh();
    expect(skipWarning(data, publicAuction(s), ['MI'], 'set').ask).toBe(true);
    // fill MI's squad to the minimum: no warning
    const full = { ...publicAuction(s) };
    const pool = data.pool.filter(p => !p.overseas).slice(0, data.rules.squadMin);
    full.log = pool.map(p => ({ kind: 'sold' as const, playerId: p.id, team: 'MI', priceLakh: p.basePriceLakh, round: 1 as const }));
    expect(squadOf(data, full, 'MI').length).toBeGreaterThanOrEqual(data.rules.squadMin);
    expect(skipWarning(data, full, ['MI'], 'set').ask).toBe(false);
  });

  it('counts the lots left in the set', () => {
    const s = fresh();
    const a = publicAuction(s);
    const set = player(data, a.order[a.cursor]!).set;
    const inSet = a.order.slice(a.cursor).findIndex(id => player(data, id).set !== set);
    expect(lotsToSkip(data, a, 'set')).toBe(inSet);
  });

  it('names other humans in an online room', () => {
    const s = createAuction(data, { realism: 0.7, humans: ['MI', 'CSK'] }, 'skip');
    expect(skipWarning(data, publicAuction(s), ['MI'], 'end').lines[0]).toMatch(/^Your franchise and CSK pass on every remaining lot/);
  });
});

describe('batting order', () => {
  const data = getSeason(2025);
  const stats = getSeasonModel(2025).stats;
  const entry = (id: string): SquadEntry => {
    const p = player(data, id) as { id: string; name: string; role: SquadEntry['role']; overseas: boolean };
    return { playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: 70, priceLakh: 100 };
  };

  it('puts openers first and specialist bowlers last, whatever the ratings say', () => {
    const xi = ['Jasprit Bumrah', 'Rishabh Pant', 'Jos Buttler', 'Yuzvendra Chahal', 'Shreyas Iyer']
      .map(n => data.pool.find(p => p.name === n) ?? null)
      .filter(Boolean)
      .map(p => entry(p!.id));
    const order = battingOrder(xi, stats).map(p => p.name);
    expect(order[0]).toBe('Jos Buttler');
    expect(order.indexOf('Yuzvendra Chahal')).toBeGreaterThan(order.indexOf('Rishabh Pant'));
    expect(order.at(-1)).toMatch(/Chahal|Bumrah/);
  });

  it('uses role defaults for players with no IPL innings', () => {
    const fake = (role: SquadEntry['role']): SquadEntry => ({ playerId: `x-${role}`, name: role, role, overseas: false, rating: 60, priceLakh: 20 });
    expect(usualPosition(fake('BAT'))).toBeLessThan(usualPosition(fake('AR')));
    expect(usualPosition(fake('AR'))).toBeLessThan(usualPosition(fake('SPIN')));
    expect(battingOrder(['PACE', 'AR', 'BAT', 'WK', 'SPIN'].map(r => fake(r as SquadEntry['role'])), {}).map(p => p.role)).toEqual(['BAT', 'WK', 'AR', 'SPIN', 'PACE']);
  });

  it('never bats a habitual tail-ender in the top four of an AI XI (Narine, who opens, may)', () => {
    const s = createAuction(data, { realism: 0.7, humans: [] }, 'xi');
    simulateUntil(data, s, () => false);
    for (const t of Object.values(s.teams)) {
      const top4 = battingOrder(bestXI(t.squad, data.rules.overseasInXIMax), stats).slice(0, 4);
      expect(top4.filter(p => usualPosition(p, stats[p.playerId]) >= 7).map(p => p.name)).toEqual([]);
    }
  });
});
