import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { availableSeasons, getSeason, getSeasonMeta, getSeasonModel } from '../src/data/all';
import { closeLot, createAuction, maxBidLakh, rtmActor, rtmDecide, simulateUntil } from '../src/engine/auction';
import type { AuctionState, SeasonData, TeamId } from '../src/engine/types';
import { RoomCore, type Scheduler } from '../src/room/core';
import { RTM_MS } from '../src/room/protocol';
import { makeFixtures, simulateSeasons } from '../src/sim/season';
import { FULL_NAMES } from '../scripts/data/names';
import { clash, pinned } from '../scripts/data/people';
import { CAPS, capStatus, LISTED_FROM } from '../scripts/data/status';
import { nationFix, WRONG_NATION } from '../scripts/data/countries';
import { nameScore, norm } from '../scripts/data/sources';

describe('season data', () => {
  it('has the past auctions and 2027', () => {
    expect(availableSeasons.slice().sort()).toEqual([2008, 2009, 2010, 2011, 2012, 2013, 2014, 2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027]);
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
    expect(getSeasonMeta(2019).teams.map(t => t.id)).toEqual(expect.arrayContaining(['DC', 'KXIP']));
    expect(getSeasonMeta(2021).teams.map(t => t.id)).toEqual(expect.arrayContaining(['DC', 'PBKS']));
  });

  it('brings back the franchises that are gone', () => {
    const ids = (y: number) => getSeasonMeta(y).teams.map(t => t.id);
    expect(ids(2008)).toContain('DCH');
    expect(ids(2011)).toEqual(expect.arrayContaining(['KTK', 'PWI', 'DCH']));
    expect(ids(2011)).toHaveLength(10);
    expect(ids(2012)).toHaveLength(9);
    expect(ids(2013)).toEqual(expect.arrayContaining(['SRH', 'PWI']));
    expect(ids(2013)).not.toContain('DCH');
    expect(ids(2016)).toEqual(expect.arrayContaining(['GL', 'RPS']));
    expect(ids(2016)).not.toContain('CSK');
    expect(getSeasonMeta(2016).teams.find(t => t.id === 'RPS')!.name).toBe('Rising Pune Supergiants');
    expect(getSeasonMeta(2017).teams.find(t => t.id === 'RPS')!.name).toBe('Rising Pune Supergiant');
  });

  it('converts the dollar auctions to rupees at the rate of the day', () => {
    const d = getSeason(2008);
    const dhoni = d.pool.find(p => p.name === 'MS Dhoni')!;
    expect(d.results.find(r => r.playerId === dhoni.id)).toMatchObject({ team: 'CSK', priceLakh: 600 }); // $1.5M at ₹40
    expect(d.teams.find(t => t.id === 'MI')!.retained.map(r => r.name)).toContain('Sachin Tendulkar'); // icon player
    const j = getSeason(2012);
    expect(j.results.find(r => r.playerId === j.pool.find(p => p.name === 'Ravindra Jadeja')!.id)).toMatchObject({ team: 'CSK', priceLakh: 980 }); // $2M at ₹49
  });

  it('knows who was overseas in the early seasons', () => {
    const d = getSeason(2011);
    const os = (n: string) => [...d.pool, ...d.teams.flatMap(t => t.retained)].find(p => p.name === n)!.overseas;
    expect(os('Muttiah Muralitharan')).toBe(true);
    expect(os('Tim Paine')).toBe(true);
    expect(os('Robin Uthappa')).toBe(false);
    expect(os('Ravindra Jadeja')).toBe(false);
  });

  it('gives every pool player a real country, matching the overseas flag', () => {
    for (const year of availableSeasons) for (const p of getSeason(year).pool) {
      expect(p.country, `${year} ${p.name}`).not.toBe('Overseas');
      expect(p.country === 'India', `${year} ${p.name} (${p.country})`).toBe(!p.overseas);
    }
    const country = (y: number, n: string) => getSeason(y).pool.find(p => p.name === n)!;
    expect(country(2011, 'Stuart Broad')).toMatchObject({ country: 'England', overseas: true });
    expect(country(2023, 'Rahkeem Cornwall')).toMatchObject({ country: 'West Indies', overseas: true });
    expect(country(2021, 'Bavanaka Sandeep')).toMatchObject({ country: 'India', overseas: false });
    expect(country(2017, 'Chirag Suri')).toMatchObject({ country: 'UAE', overseas: true });
  });

  it('retained players have a country too', () => {
    for (const year of availableSeasons) for (const t of getSeason(year).teams) for (const p of t.retained) {
      expect(p.country, `${year} ${p.name}`).toBeDefined();
      expect(p.country === 'India', `${year} ${p.name} (${p.country})`).toBe(!p.overseas);
    }
  });

  it('one player has one id, one name and one nation in every season, unless he changed nations', () => {
    const seen = new Map<string, { name: string; country?: string; overseas: boolean }>();
    for (const year of availableSeasons) {
      const d = getSeason(year);
      for (const p of [...d.pool, ...d.teams.flatMap(t => t.retained)]) {
        const had = seen.get(p.id);
        if (had) expect(WRONG_NATION[p.id]?.before ? { ...had, name: p.name } : { name: p.name, country: p.country, overseas: p.overseas }, `${year} ${p.id}`).toEqual(had);
        else seen.set(p.id, { name: p.name, country: p.country, overseas: p.overseas });
        expect(p.name, `${year} ${p.id}`).not.toMatch(/\./); // "Mohd. Shami", "K.S. Bharat"
      }
    }
    // the spellings that used to split one player in two
    for (const [a, b] of <[string, string][]>[['pat-cummins', 'patrick-cummins'], ['sheldon-cottrell', 'sheldon-cottrel'], ['srikar-bharat', 'k-s-bharat'], ['mohammed-shami', 'mohd-shami']]) {
      expect(seen.has(a), a).toBe(true);
      expect(seen.has(b), b).toBe(false);
    }
    expect(getSeason(2011).teams.find(t => t.id === 'KKR')!.retained.some(p => p.name === 'Manoj Tiwary')).toBe(false);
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

describe('caps and roles to 2010', () => {
  type Row = { id: string; status?: string; role: string; overseas: boolean };
  const rows = (y: number): Row[] => { const d = getSeason(y); return [...d.pool, ...d.teams.flatMap(t => t.retained), ...Object.values(d.retention?.teams ?? {}).flatMap(t => t.players)]; };

  it('knows who had played for his country before the auction', () => {
    const status = (y: number, id: string) => [...new Set(rows(y).filter(p => p.id === id && p.status).map(p => p.status))];
    for (const y of [2009, 2010]) for (const id of ['sachin-tendulkar', 'virat-kohli', 'ashish-nehra', 'praveen-kumar', 'pragyan-ojha']) expect(status(y, id), `${y} ${id}`).toEqual(['capped']);
    expect(status(2009, 'pankaj-dharmani')).toEqual(['capped']); // one ODI, in 1996
    // first caps between or after these auctions
    for (const id of ['murali-vijay', 'ravindra-jadeja']) expect([status(2009, id), status(2010, id)], id).toEqual([id === 'murali-vijay' ? [] : ['uncapped'], ['capped']]);
    for (const id of ['shikhar-dhawan', 'ravichandran-ashwin', 'george-bailey', 'wriddhiman-saha']) expect(status(2010, id), id).toEqual(['uncapped']);
  });

  it('nobody loses a cap from one year to the next, or has two statuses in one', () => {
    const capped = new Set<string>();
    for (const y of [2008, 2009, 2010]) {
      const now = new Map<string, string>();
      for (const p of rows(y)) if (p.status) { expect(now.get(p.id) ?? p.status, `${y} ${p.id}`).toBe(p.status); now.set(p.id, p.status); }
      for (const [id, s] of now) if (s === 'capped') capped.add(id); else expect(capped.has(id), `${y} ${id}`).toBe(false);
    }
  });

  it('a player has one role, and no batter who bowls his overs every match', () => {
    const role = new Map<string, string>();
    for (const y of [2008, 2009, 2010]) {
      const t20 = JSON.parse(readFileSync(join(__dirname, `../data/seasons/${y}/t20.json`), 'utf8')) as Record<string, number[][]>;
      for (const p of rows(y)) {
        expect(role.get(p.id) ?? p.role, `${y} ${p.id}`).toBe(p.role);
        role.set(p.id, p.role);
        // a row: competition, matches, runs, balls faced, outs, wickets, balls bowled, …
        const m = (t20[p.id] ?? []).reduce((a, r) => a + r[1]!, 0), bowled = (t20[p.id] ?? []).reduce((a, r) => a + r[6]!, 0);
        if (m >= 5 && (p.role === 'BAT' || p.role === 'WK')) expect(bowled / m, `${y} ${p.id}`).toBeLessThan(15);
      }
    }
    expect(['jerome-taylor', 'ankeet-chavan', 'mohammad-kaif'].map(id => role.get(id))).toEqual(['PACE', 'SPIN', 'BAT']);
    expect(getSeason(2010).pool.find(p => p.id === 'yusuf-abdulla')).toMatchObject({ country: 'South Africa', overseas: true });
  });
});

describe('past squads and pools', () => {
  const retainedBy = (year: number, name: string) => getSeason(year).teams.find(t => t.retained.some(r => r.name === name))?.id;
  const inPool = (year: number, name: string) => getSeason(year).pool.find(p => p.name === name);
  const sold = (year: number, id: string) => getSeason(year).results.some(r => r.playerId === id);
  const sources = (year: number) => JSON.parse(readFileSync(`data/seasons/${year}/season.json`, 'utf8')).sources as Record<string, string | string[]>;

  it('in-season replacements are not retained: they went unsold at the auction', () => {
    for (const [year, name] of [[2011, 'Chris Gayle'], [2011, 'Sourav Ganguly'], [2011, 'Tim Southee'], [2011, 'Jacob Oram']] as const) {
      expect(retainedBy(year, name), `${year} ${name}`).toBeUndefined();
      const p = inPool(year, name);
      expect(p, `${year} ${name} in the pool`).toBeDefined();
      expect(sold(year, p!.id), `${year} ${name} unsold`).toBe(false);
    }
  });

  it('post-auction signings are not retained', () => {
    for (const name of ['Kamran Khan', 'Naman Ojha', 'Shane Harwood']) expect(retainedBy(2009, name), name).toBeUndefined();
  });

  it('keeps the players who were under contract before the auction', () => {
    expect(retainedBy(2011, 'Sachin Tendulkar')).toBe('MI');
    expect(retainedBy(2011, 'Virat Kohli')).toBe('RCB');
    expect(retainedBy(2011, 'Ambati Rayudu')).toBe('MI'); // uncapped, stayed from 2010
    expect(retainedBy(2014, 'Chris Gayle')).toBe('RCB');
  });

  it('puts the unsold names our sources give into the pool, unsold', () => {
    for (const [year, name] of [[2008, 'Jamie How'], [2012, 'VVS Laxman'], [2014, 'Mahela Jayawardene'], [2015, 'Kumar Sangakkara'], [2018, 'Lasith Malinga'], [2018, 'Hashim Amla'], [2019, 'Cheteshwar Pujara'], [2020, 'Mark Wood']] as const) {
      const p = inPool(year, name);
      expect(p, `${year} ${name}`).toBeDefined();
      expect(sold(year, p!.id), `${year} ${name}`).toBe(false);
      expect(p!.basePriceLakh).toBeGreaterThan(0);
    }
  });

  it('shows full names, not scorecard initials, wherever we know them', () => {
    for (const year of availableSeasons) {
      const d = getSeason(year);
      for (const p of [...d.pool, ...d.teams.flatMap(t => t.retained)]) expect(FULL_NAMES[p.name], `${year} ${p.name}`).toBeUndefined();
    }
    expect(retainedBy(2012, 'J Syed Mohammad')).toBe('RCB'); // once, not also as "JS Mohammad"
    expect(getSeason(2012).teams.flatMap(t => t.retained).filter(r => r.name.endsWith('Mohammad') && r.name !== 'Mohammad Kaif')).toHaveLength(1);
    expect(inPool(2019, 'Konganda Charamanna Cariappa')).toBeDefined();
    expect(getSeasonModel(2016).stats['konganda-charamanna-cariappa']).toBeDefined(); // still matched to his record
  });

  it('names the source of every unsold list and the gaps', () => {
    for (let y = 2008; y <= 2020; y++) {
      const notes = (sources(y).notes as string[]).join(' ');
      expect(notes, `${y}`).toMatch(/unsold players/i);
      if (y !== 2008) expect(notes, `${y}`).toMatch(/missing/);
    }
    for (const y of [2011, 2012, 2014, 2015, 2018, 2019]) expect(sources(y).unsold, `${y}`).toMatch(/wikipedia\.org/);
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

  it('9-team seasons play 72 league games, 16 each', () => {
    const teams = getSeason(2012).teams.map(t => t.id);
    const f = makeFixtures(getSeasonModel(2012), teams);
    expect(f).toHaveLength(72);
    for (const t of teams) expect(f.filter(x => x.home === t || x.away === t)).toHaveLength(16);
  });

  it('2009 and 2020 are played abroad with no home grounds', () => {
    for (const [y, grounds] of [[2009, ['kingsmead', 'newlands', 'wanderers']], [2020, ['dubai', 'abudhabi', 'sharjah']]] as const) {
      const f = makeFixtures(getSeasonModel(y), getSeason(y).teams.map(t => t.id));
      expect(f).toHaveLength(56);
      expect(f.every(x => x.venue.home === '')).toBe(true);
      for (const g of grounds) expect(f.some(x => x.venue.id === g)).toBe(true);
    }
  });

  it('reads the real groups from the fixtures', () => {
    const f = getSeasonModel(2022).format;
    expect(f.kind).toBe('groups');
    if (f.kind === 'groups') expect(f.groups.some(g => ['MI', 'KKR', 'RR', 'DC', 'LSG'].every(t => g.includes(t)))).toBe(true);
  });

  it('2008-2010 end in semi-finals and a final', () => {
    const d = getSeason(2008);
    const s = createAuction(d, { realism: 1, humans: [] }, 'semis');
    simulateUntil(d, s, () => false);
    const out = simulateSeasons({ season: 2008, teams: Object.values(s.teams).map(t => ({ id: t.id, squad: t.squad })) }, getSeasonModel(2008), 'semis', 40);
    expect(out.sample!.playoffs.map(p => p.stage)).toEqual(['Semi-final 1', 'Semi-final 2', 'Final']);
    expect(out.teams.reduce((a, t) => a + t.final, 0)).toBeCloseTo(2, 5);
  });

  it('scores like each era did', () => {
    const run = (y: number) => {
      const d = getSeason(y);
      const s = createAuction(d, { realism: 1, humans: [] }, `era${y}`);
      simulateUntil(d, s, () => false);
      return simulateSeasons({ season: y, teams: Object.values(s.teams).map(t => ({ id: t.id, squad: t.squad })) }, getSeasonModel(y), `era${y}`, 80).avgFirstInnings;
    };
    const s09 = run(2009), s26 = run(2026);
    expect(Math.abs(s09 - 150.3)).toBeLessThan(6);
    expect(Math.abs(s26 - 195.8)).toBeLessThan(6);
    expect(s26 - s09).toBeGreaterThan(30);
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
    core.handle('a', { t: 'settings', settings: { season: 2018, retentions: 'real' } });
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

describe('player identity', () => {
  it('no IPL record is carried by two players in any seasons (namesakes: Gautam and Gaurav Gambhir)', () => {
    type L = { m?: number; r?: number; bf?: number; w?: number; bb?: number; rc?: number; ls?: { y?: number } };
    const key = (l: L) => JSON.stringify([l.m, l.r, l.bf, l.w, l.bb, l.rc, l.ls?.y]);
    const owner = new Map<string, string>();
    const see = (id: string, l: L, where: string) => {
      if ((l.m ?? 0) < 3) return;
      const k = key(l), o = owner.get(k);
      expect(o === undefined || o === id, `${where}: ${id} has ${o}'s record`).toBe(true);
      owner.set(k, id);
    };
    for (const y of availableSeasons) for (const [id, l] of Object.entries(JSON.parse(readFileSync(`data/seasons/${y}/stats.json`, 'utf8')) as Record<string, L>)) see(id, l, String(y));
    const ends = JSON.parse(readFileSync('data/season-ends.json', 'utf8')) as Record<string, Record<string, L>>;
    for (const [y, st] of Object.entries(ends)) for (const [id, l] of Object.entries(st)) see(id, l, `end of ${y}`);
  });

  it('no T20 record is carried by two players in any seasons', () => {
    const owner = new Map<string, { id: string; where: string }>();
    const base = (id: string) => id.replace(/-\d+$/, ''); // the second of two namesakes one season can be the only one the next
    const see = (id: string, rows: number[][], where: string) => {
      if (rows.reduce((a, r) => a + r[1]!, 0) < 3) return;
      const k = JSON.stringify(rows.slice().sort((a, b) => a[0]! - b[0]!)), o = owner.get(k);
      expect(!o || o.id === id || (o.where !== where && base(o.id) === base(id)), `${where}: ${id} has ${o?.id}'s record`).toBe(true);
      owner.set(k, { id, where });
    };
    const read = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
    for (const y of availableSeasons) for (const [id, x] of Object.entries(read(`data/seasons/${y}/t20.json`) as Record<string, number[][]>)) see(id, x, String(y));
    for (const [y, t] of Object.entries(read('data/season-ends-t20.json') as Record<string, Record<string, number[][]>>)) for (const [id, x] of Object.entries(t)) see(id, x, `end of ${y}`);
  });

  it('a first name spelled out must agree before a record is matched', () => {
    const score = (full: string, cs: string) => nameScore(norm(full).split(' '), cs);
    for (const [full, cs] of [['Abhilash Shetty', 'Adhitya Shetty'], ['Harnoor Pannu', 'Himmat Singh'], ['Aditya Raval', 'Aditya'], ['Lakshay Jain', 'Akshay Jain']] as const) expect(score(full, cs), `${full} / ${cs}`).toBe(0);
    for (const [full, cs] of [['Nitish Kumar Reddy', 'Nithish Kumar Reddy'], ['Matt Short', 'Matthew Short'], ['Darren Bravo', 'DM Bravo'], ['Virat Kohli', 'V Kohli']] as const) expect(score(full, cs), `${full} / ${cs}`).toBeGreaterThan(0);
    // initials fit both Bravos; the register's full names don't
    expect(clash('Darren Bravo', ['DJ Bravo', 'Dwayne Bravo'])).toBe(true);
    expect(clash('Darren Bravo', ['DM Bravo', 'Darren Bravo'])).toBe(false);
    expect(clash('Chris Green', ['C Green', 'Cameron Green'])).toBe(true);
    expect(clash('Virat Kohli', ['V Kohli'])).toBe(false);
    expect(pinned('Shubham Singh', 2022, 'PACE')).not.toBe(pinned('Shubham Singh', 2022, 'AR'));
    expect(pinned('Virat Kohli', 2022, 'BAT')).toBeUndefined();
  });

  it('namesakes keep to their own records', () => {
    const line = (y: number, id: string) => (JSON.parse(readFileSync(`data/seasons/${y}/stats.json`, 'utf8')) as Record<string, { m: number; n?: number }>)[id];
    expect(line(2012, 'darren-bravo')!.m).toBe(0); // Dwayne had 36 IPL matches
    expect(line(2017, 'navdeep-saini')!.m).toBe(0); // Nitin Saini's 10
    expect(line(2022, 'chris-green')!.n).toBeGreaterThan(100); // Cameron had 13 T20s
    expect(line(2025, 'kusal-perera')!.n).toBeGreaterThan(100);
    expect(line(2021, 'finn-allen')).toBeUndefined(); // Fabian Allen's; his own first match came later
    expect(getSeason(2012).teams.find(t => t.id === 'PWI')!.retained.map(r => r.id)).toContain('harpreet-bhatia');
    expect(getSeason(2012).teams.find(t => t.id === 'RR')!.retained.map(r => r.id)).toContain('amit-singh');
  });

  const statsOf = (y: number) => JSON.parse(readFileSync(`data/seasons/${y}/stats.json`, 'utf8')) as Record<string, { m?: number; r?: number; bf?: number; w?: number; bb?: number; rc?: number; teams?: string[] }>;
  for (const year of availableSeasons) {
    it(`${year}: no namesake borrows another player's IPL record, and nobody is listed twice`, () => {
      const stats = statsOf(year);
      const seen = new Map<string, string>();
      for (const [id, s] of Object.entries(stats)) {
        if (!s.m) continue;
        // the IPL totals and teams: two players can't share a career to the ball (their skills can differ by role prior)
        const key = JSON.stringify([s.m, s.r, s.bf, s.w, s.bb, s.rc, s.teams]);
        expect(seen.get(key), `${id} has the same record as ${seen.get(key)}`).toBeUndefined();
        seen.set(key, id);
      }
      const lots = new Set<string>();
      for (const p of getSeason(year).pool) {
        const k = `${p.name}|${p.set}|${p.basePriceLakh}|${p.status}|${p.role}`;
        expect(lots.has(k), `${p.name} listed twice`).toBe(false);
        lots.add(k);
      }
    });
  }

  it('keeps spinners as spinners and seamers as seamers', () => {
    const roleIn = (y: number, id: string) => {
      const d = getSeason(y);
      return d.pool.find(p => p.id === id)?.role ?? d.teams.flatMap(t => t.retained).find(r => r.id === id)?.role;
    };
    for (const id of ['shane-warne', 'anil-kumble', 'harbhajan-singh', 'muttiah-muralitharan']) expect(roleIn(2008, id), id).toBe('SPIN');
    expect(roleIn(2014, 'imran-tahir')).toBe('SPIN');
    expect(roleIn(2018, 'ish-sodhi')).toBe('SPIN');
    expect(roleIn(2025, 'akash-singh')).toBe('PACE');
  });

  // What each list says of a player: the pool, the retained players (roles only) and last season's squads.
  type Row = { id: string; year: number; where: string; role: string; status?: string; country?: string; overseas: boolean };
  const rows: Row[] = availableSeasons.slice().sort().flatMap(year => {
    const read = <T,>(f: string) => JSON.parse(readFileSync(`data/seasons/${year}/${f}`, 'utf8')) as T;
    const row = (where: string) => (p: Row): Row => ({ id: p.id, year, where, role: p.role, status: p.status, country: p.country, overseas: p.overseas });
    return [
      ...read<Row[]>('pool.json').map(row('pool')),
      ...read<{ id: string; retained: Row[] }[]>('teams.json').flatMap(t => t.retained.map(row(`${t.id} retained`))),
      ...Object.entries(read<{ teams: Record<string, { players: Row[] }> }>('squads.json').teams).flatMap(([t, q]) => q.players.map(row(`${t} squad`))),
    ];
  });
  const byPlayer = new Map<string, Row[]>();
  for (const r of rows) byPlayer.set(r.id, [...(byPlayer.get(r.id) ?? []), r]);
  const EARLY = 2013; // the seasons whose roles were checked by hand, 2008 to this one

  it('2008–2024: nobody is uncapped after being capped, or against the date of his first cap', () => {
    const wrong: string[] = [];
    for (const list of byPlayer.values()) for (const r of list) {
      if (r.year >= LISTED_FROM || r.status !== 'uncapped') continue;
      const before = list.find(x => x.status === 'capped' && x.year <= r.year);
      if (before) wrong.push(`${r.id}: capped in ${before.year} (${before.where}), uncapped in ${r.year} (${r.where})`);
    }
    for (const r of rows) {
      if (!r.status) continue;
      const want = capStatus(r.id, r.year, getSeasonMeta(r.year).auctionDate);
      if (want && r.status !== want) wrong.push(`${r.id}: ${r.status} in ${r.year} (${r.where}), first cap ${CAPS[r.id]!.first ?? 'never'}`);
    }
    expect(wrong).toEqual([]);
    for (const [id, c] of Object.entries(CAPS)) {
      expect(byPlayer.has(id), id).toBe(true);
      expect(c.first ?? '2000-01-01', id).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect(c.source, id).toMatch(/wikipedia\.org|cricsheet\.org/);
    }
    // from 2025 an Indian five years out of international cricket is uncapped again, so the lists decide
    expect(capStatus('sachin-tendulkar', LISTED_FROM, '2024-11-24')).toBeUndefined();
    expect(capStatus('ravindra-jadeja', 2009, '2009-02-06')).toBe('uncapped'); // his first ODI was two days later
  });

  it('a player has one nation, and the overseas flag goes with it, in every list', () => {
    const wrong: string[] = [];
    for (const [id, list] of byPlayer) {
      for (const r of list) {
        const want = nationFix(id, r.year)?.country ?? r.country;
        if (r.country !== want || r.overseas !== (r.country !== 'India')) wrong.push(`${id}: ${r.country}${r.overseas ? ', overseas' : ''} in ${r.year} (${r.where})`);
      }
      const nations = new Set(list.map(r => r.country));
      if (nations.size > 1 && !WRONG_NATION[id]?.before) wrong.push(`${id}: ${[...nations].join(' and ')}`);
    }
    expect(wrong).toEqual([]);
    const nation = (id: string, year: number) => [...new Set(byPlayer.get(id)!.filter(r => r.year === year).map(r => r.country))];
    expect(nation('james-pattinson', 2011)).toEqual(['Australia']);
    expect(nation('phillip-hughes', 2013)).toEqual(['Australia']);
    // Unmukt Chand was an Indian player until 2021, and is one in the all-time draft
    expect([2012, 2017, 2025].map(y => nation('unmukt-chand', y))).toEqual([['India'], ['India'], ['USA']]);
    const card = (JSON.parse(readFileSync('data/draft/peak/pool.json', 'utf8')) as Row[]).find(p => p.id === 'unmukt-chand');
    expect(card).toMatchObject({ country: 'India', overseas: false });
  });

  it('2008–2013: no role contradicts the same player in another season', () => {
    // labels next to each other (AR and BAT, AR and SPIN, WK and BAT) are a matter of opinion; these three are not
    const job = (role: string) => (role === 'BAT' || role === 'WK' ? 'bat' : role === 'AR' ? undefined : role);
    const wrong: string[] = [];
    for (const list of byPlayer.values()) {
      const jobs = new Map<string, Row>();
      for (const r of list) { const j = job(r.role); if (j && !jobs.has(j)) jobs.set(j, r); }
      if (jobs.size > 1 && list.some(r => r.year <= EARLY)) wrong.push([...jobs.values()].map(r => `${r.id}: ${r.role} in ${r.year} (${r.where})`).join(', '));
    }
    expect(wrong).toEqual([]);
  });
});
