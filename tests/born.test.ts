// Dates of birth (data/players/born.json: Wikidata, and born-overrides.json by hand), the rules for using one, and the
// ages on stat lines that come from them.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ageOn } from '../scripts/data/ages';
import { accept, articleDate, bornOf, type BornEntry, type Entity, implausible, type OverridesFile } from '../scripts/data/born-rules';
import { getSeason, getSeasonModel } from '../src/data/all';
import { availableSeasons } from '../src/data/load';
import { DRAFT_PEAK } from '../src/data/draft';
import { cardFor } from '../src/lib/playerCard';

const DATA = join(import.meta.dirname, '../data');
const read = <T,>(p: string): T => JSON.parse(readFileSync(join(DATA, p), 'utf8')) as T;
const born = read<{ source: string; license: string; players: Record<string, BornEntry> }>('players/born.json');
const overrides = read<OverridesFile>('players/born-overrides.json').players;

describe('dates of birth', () => {
  it('name their source, and every date has the Wikidata item it came from, or the page it was checked on', () => {
    expect(born.source).toContain('wikidata.org');
    expect(born.license).toContain('CC0');
    const all = Object.values(born.players), items = all.filter(p => p.qid);
    expect(all.length).toBeGreaterThan(1000);
    for (const p of all) { expect(p.born).toMatch(/^(19[6-9]|20[01])\d-\d\d-\d\d$/); expect(p.qid ?? p.source).toMatch(/^(Q\d+$|https:\/\/)/); }
    expect(new Set(items.map(p => p.qid)).size).toBeGreaterThan(items.length - 5); // nobody shares an item (bar ids that are one man)
  });

  it('make everyone 14 to 40 at his first T20 and under 46 at his last auction, unless checked by hand', () => {
    const last = new Map<string, string>();
    for (const y of [...availableSeasons].sort((a, b) => a - b)) {
      const date = read<{ auctionDate: string }>(`seasons/${y}/season.json`).auctionDate, d = getSeason(y);
      for (const p of [...d.pool, ...d.teams.flatMap(t => t.retained)]) last.set(p.id, date);
    }
    const wrong = Object.entries(born.players).filter(([id]) => !overrides[id]).flatMap(([id, p]) => { const bad = implausible(p.born, p.t20, last.get(id)); return bad ? [`${id}, born ${p.born}: ${bad}`] : []; });
    expect(wrong).toEqual([]);
  });

  it('take the ones checked by hand as they are, each with its source', () => {
    for (const [id, o] of Object.entries(overrides)) {
      expect(o.source, id).toMatch(/^https:\/\/(www\.)?(espncricinfo\.com|icc-cricket\.com|[a-z]+\.wikipedia\.org|cricketarchive\.com|iplt20\.com)\//);
      expect(o.why, id).toBeTruthy();
      expect(born.players[id], id).toMatchObject({ born: o.born, source: o.source });
    }
    for (const [id, p] of Object.entries(born.players)) if (p.source) expect(overrides[id], id).toBeDefined();
  });

  it('are right for the players Wikidata had wrong', () => {
    const now = { 'deepak-chahar': '1992-08-07', 'daryl-mitchell': '1991-05-20', 'arun-karthik': '1986-02-15', 'tom-latham': '1992-04-02' };
    for (const [id, b] of Object.entries(now)) expect(born.players[id]!.born, id).toBe(b);
    // the 2027 list's Anirudh Singh is a Rajasthan batter, not the Hyderabad one born in 1980: no record of his, so no age
    expect(born.players['anirudh-singh']).toBeUndefined();
    expect(getSeasonModel(2027).stats['anirudh-singh']).toBeUndefined();
  });

  it('come only from a cricketer\'s item with our ESPNcricinfo id on it', () => {
    const item = (claims: Record<string, unknown[]>): Entity => ({ id: 'Q1', claims: Object.fromEntries(Object.entries(claims).map(([p, vs]) => [p, vs.map(value => ({ rank: 'normal', mainsnak: { datavalue: { value } } }))])) });
    const cricketer = { id: 'Q12299841' }, day = (d: string, precision = 11) => ({ time: `+${d}T00:00:00Z`, precision });
    expect(accept(item({ P106: [cricketer], P2697: ['447261'] }), ['447261'])).toBe(true);
    expect(accept(item({ P2697: ['447261'] }), ['1', '447261'])).toBe(true); // the id says he's a cricketer
    expect(accept(item({ P106: [cricketer], P2697: ['999'] }), ['447261'])).toBe(false);
    expect(accept(item({ P106: [cricketer] }), ['447261'])).toBe(false);
    expect(accept(item({ P106: [{ id: 'Q82955' }] }), ['447261'])).toBe(false);
    expect(accept(item({ P2697: ['447261'] }), [])).toBe(false); // no id of ours to compare
    expect(bornOf(item({ P569: [day('1992-08-07')] }))).toBe('1992-08-07');
    expect(bornOf(item({ P569: [day('1992-08-07'), day('1993-08-07')] }))).toBeNull(); // two dates, neither preferred
    expect(bornOf(item({ P569: [day('1992-01-01', 9)] }))).toBeNull(); // only a year
  });

  it('are read from Wikipedia articles, to check Wikidata against', () => {
    const box = (v: string) => articleDate(`{{Infobox cricketer\n| name = X\n| birth_date = ${v}\n| birth_place = [[Agra]]\n}}\n'''X''' (born 1 January 1950)`);
    expect(box('{{birth date and age|1992|8|7|df=yes}}')).toBe('1992-08-07');
    expect(box('{{Birth date and age|df=yes|1992|08|07}}')).toBe('1992-08-07');
    expect(box('{{birth date|1932|1|9|df=y}}<ref>{{cite web|url=x}}</ref>')).toBe('1932-01-09');
    expect(box('7 August 1992')).toBe('1992-08-07');
    expect(box('{{Birth date and age|1992\n|8\n|7|df=yes}}')).toBe('1992-08-07');
    expect(box('<!-- none -->')).toBeNull();
    expect(box('{{birth-date and age|August 7, 1992}}')).toBe('1992-08-07');
    expect(box('{{birth year and age|1992}}')).toBeNull();
    expect(box('')).toBeNull();
    expect(articleDate("'''X''' is a cricketer.")).toBeNull();
  });

  it('are refused when they can\'t be right', () => {
    expect(implausible('1972-08-07', '2016-05-17', '2026-12-16')).toMatch(/^43 at his first T20/);
    expect(implausible('1980-08-02', '2010-03-12', '2026-12-16')).toMatch(/^46 at his last auction/);
    expect(implausible('1997-03-01', '2011-02-28')).toMatch(/^13 at/);
    expect(implausible('1997-02-28', '2011-02-28')).toBeNull();
    expect(implausible('1970-06-06', '2011-06-05')).toBeNull(); // 40 until the day before his birthday
    expect(implausible('1970-06-06', '2011-06-06')).toMatch(/^41 at/);
    expect(implausible('1992-08-07', '2016-05-17', '2026-12-16')).toBeNull();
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
