// The simulator's innings must spread like real ones, era by era, not only average the same: data/innings.json holds
// the real ones (npm run fit:balls), scripts/data/innings.ts plays ours. See ARCHITECTURE.md, "Season model calibration".
import { describe, expect, it } from 'vitest';
import '../src/data/all';
import { realEras, simEra, type Shape } from '../scripts/data/innings';
import { describe as line, type MatchResult } from '../src/sim/match';

describe('wickets per innings', () => {
  for (const e of realEras) {
    it(`${e.from}–${e.to}: all out, few down, runs and wickets as in real innings`, () => {
      const sim = simEra(e.from, e.to, 20);
      const near = (what: string, s: number, r: number, by: number) => expect(Math.abs(s - r), `${what}: ${s.toFixed(3)}, really ${r}`).toBeLessThanOrEqual(by);
      const check = (name: string, s: Shape, r: Shape) => {
        near(`${name}, all out`, s.allOut, r.allOut, 0.045);
        near(`${name}, 0–2 down in a full innings`, s.few, r.few, 0.03);
        near(`${name}, wickets`, s.wkts, r.wkts, 0.4);
        near(`${name}, runs`, s.runs, r.runs, 4);
        near(`${name}, spread of runs`, s.runsSd, r.runsSd, 5);
        // 100 balls for no loss or one down is a rarity: 0.5 to 2 % of real innings
        expect(s.spread[0]! + s.spread[1]!, `${name}, 0–1 down`).toBeLessThan(r.spread[0]! + r.spread[1]! + 0.03);
      };
      check('first innings', sim.first, e.first);
      check('second innings', sim.second, e.second);
    }, 60_000);
  }
});

describe('a result in words', () => {
  const inn = (runs: number, wkts: number, balls = 120) => ({ runs, wkts, balls, quota: 120 });
  const say = (a: ReturnType<typeof inn>, b: ReturnType<typeof inn>) => line({ home: 'MI', away: 'CSK', first: 'MI', second: 'CSK', inn1: a, inn2: b, winner: b.runs > a.runs ? 'CSK' : 'MI', method: 'normal' } as unknown as MatchResult);
  it('one run is a run, one wicket a wicket', () => {
    expect(say(inn(180, 6), inn(179, 8))).toMatch(/MI won by 1 run$/);
    expect(say(inn(180, 6), inn(178, 8))).toMatch(/MI won by 2 runs$/);
    expect(say(inn(180, 6), inn(181, 9))).toMatch(/CSK won by 1 wicket$/);
    expect(say(inn(180, 6), inn(181, 0, 100))).toMatch(/CSK won by 10 wickets$/);
  });
});
