// Dates of birth (data/players/born.json, from Wikidata) and the ages on stat lines that come from them.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ageOn } from '../scripts/data/ages';
import { getSeason, getSeasonModel } from '../src/data/all';
import { availableSeasons } from '../src/data/load';
import { DRAFT_PEAK } from '../src/data/draft';
import { cardFor } from '../src/lib/playerCard';

const DATA = join(import.meta.dirname, '../data');
const read = <T,>(p: string): T => JSON.parse(readFileSync(join(DATA, p), 'utf8')) as T;
const born = read<{ source: string; license: string; players: Record<string, { born: string; qid: string }> }>('players/born.json');

describe('dates of birth', () => {
  it('name their source, and every date has the Wikidata item it came from', () => {
    expect(born.source).toContain('wikidata.org');
    expect(born.license).toContain('CC0');
    const all = Object.values(born.players);
    expect(all.length).toBeGreaterThan(1000);
    for (const p of all) { expect(p.born).toMatch(/^(19[6-9]|20[01])\d-\d\d-\d\d$/); expect(p.qid).toMatch(/^Q\d+$/); }
    expect(new Set(all.map(p => p.qid)).size).toBeGreaterThan(all.length - 5); // nobody shares an item (bar ids that are one man)
  });

  it('counts completed years', () => {
    expect(ageOn('1984-07-13', '2024-11-24')).toBe(40);
    expect(ageOn('1984-07-13', '2024-07-12')).toBe(39);
    expect(ageOn('1984-07-13', '2024-07-13')).toBe(40);
  });

  it('puts the age on the auction date on the card, for nearly every capped player', () => {
    for (const y of availableSeasons) {
      const date = read<{ auctionDate: string }>(`seasons/${y}/season.json`).auctionDate, stats = getSeasonModel(y).stats, d = getSeason(y);
      for (const [id, l] of Object.entries(stats)) {
        const b = born.players[id]; // two ids that are one man share a date, listed under one of them
        if (b && l.age !== undefined) expect(l.age, `${y} ${id}`).toBe(ageOn(b.born, date));
      }
      const withLine = d.pool.filter(p => stats[p.id] && p.status === 'capped'); // newcomers often aren't on Wikidata yet
      expect(withLine.filter(p => cardFor(d, stats, p.id).age !== undefined).length / withLine.length, String(y)).toBeGreaterThan(0.9);
    }
  });

  it('never reaches the all-time peak pool', () => {
    expect(existsSync(join(DATA, 'draft/peak/stats.json'))).toBe(true);
    for (const [id, l] of Object.entries(getSeasonModel(DRAFT_PEAK).stats)) expect(l.age, id).toBeUndefined();
  });
});
