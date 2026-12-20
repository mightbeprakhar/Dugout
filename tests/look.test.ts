// The broadcast look's rules that live in plain functions: team colours that read on dark rows,
// the blocks filled with a team colour, and the lot card's record table per role.
import { describe, expect, it } from 'vitest';
import { getSeason, getSeasonModel } from '../src/data/all';
import { seasonMetas } from '../src/data/load';
import { cardFor, recordFor } from '../src/lib/playerCard';
import { teamCity } from '../src/lib/squads';
import { contrast, ROW_BG, teamFill, teamInk } from '../src/lib/teamInk';

const allTeams = () => {
  const seen = new Map<string, { id: string; name: string; colors: { primary: string; onPrimary: string } }>();
  for (const m of seasonMetas()) for (const t of m.teams) seen.set(t.id + t.colors.primary, t);
  return [...seen.values()];
};

describe('team colours on dark rows', () => {
  it('every franchise code, defunct ones included, reads at 4.5:1 on a body row', () => {
    for (const t of allTeams()) expect(contrast(teamInk(t.colors.primary), ROW_BG), t.id).toBeGreaterThanOrEqual(4.5);
  });
  it('uses the lighter shades from the design for DC and KKR', () => {
    expect(teamInk('#2f5be8')).toBe('#7d9dff');
    expect(teamInk('#8150cc')).toBe('#b48cff');
  });
  it('keeps colours that already read as they are', () => {
    expect(teamInk('#f9cd05')).toBe('#f9cd05');
  });
  it('text on a team-coloured block always reads at 4.5:1', () => {
    for (const t of allTeams()) {
      const f = teamFill(t.colors);
      expect(contrast(f.fg, f.bg), t.id).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('names a place for every franchise in the bidding war', () => {
    for (const t of allTeams()) expect(teamCity(t), t.id).toMatch(/^[A-Z][a-z]+$/);
  });
});

describe('lot card record table', () => {
  const data = getSeason(2025);
  const stats = getSeasonModel(2025).stats;
  const labels = (id: string) => cardFor(data, stats, id).record;

  it('shows bowlers their bowling, six columns on laptops and four on phones', () => {
    const bowler = data.pool.find(p => p.role === 'PACE' && (stats[p.id]?.bb ?? 0) > 300)!;
    const r = labels(bowler.id)!;
    expect(r.full.map(s => s.label)).toEqual(['Matches', 'Wickets', 'Economy', 'Average', 'Str. rate', 'Best']);
    expect(r.short.map(s => s.label)).toEqual(['Matches', 'Wickets', 'Economy', 'Best']);
  });
  it('shows batters their batting', () => {
    const bat = data.pool.find(p => p.role === 'BAT' && (stats[p.id]?.bf ?? 0) > 300)!;
    expect(labels(bat.id)!.short.map(s => s.label)).toEqual(['Matches', 'Runs', 'Average', 'Str. rate']);
  });
  it('shows all-rounders both sides', () => {
    const ar = data.pool.find(p => p.role === 'AR' && (stats[p.id]?.bb ?? 0) > 120 && (stats[p.id]?.bf ?? 0) > 120)!;
    const full = labels(ar.id)!.full.map(s => s.label);
    expect(full).toContain('Runs');
    expect(full).toContain('Wickets');
  });
  it('has no table for a player with no IPL matches', () => {
    const rookie = data.pool.find(p => !stats[p.id] || stats[p.id]!.m === 0)!;
    expect(labels(rookie.id)).toBeNull();
  });
  it('a bowler who never bowled in the IPL gets the batting set', () => {
    expect(recordFor('PACE', { m: 3, r: 10, bf: 8, o: 1, w: 0, bb: 0, rc: 0, last: 0, bat: 0, bowl: 0, bowlType: 'pace' } as never).short[1]!.label).toBe('Runs');
  });
});
