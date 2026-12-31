// Career mode (src/career): the whole loop, headless. Seasons run on the AI's bidding for the user's franchise too.
import { describe, expect, it } from 'vitest';
import bornFile from '../data/players/born.json';
import photoIndex from '../data/photos/index.json';
import { getSeason, getSeasonMeta, getSeasonModel, registerCareerSeason } from '../src/data/all';
import { careerId, seasonTitle, seasonYear } from '../src/data/draft';
import { availableSeasons } from '../src/data/load';
import { auctionSeed, finishAuction, newCareer, nextYear, playSeason, retain, review, runAuction, suggestion, type Born, type NewCareer } from '../src/career/career';
import { YEAR_CAP, ageMove, agedRating, ageOn, ceilingOf, MADE_UP_SURNAMES, performances, retireChance, talent, youngsters } from '../src/career/people';
import { LAST_REAL, auctionType, capOf, clubOf, fillTo, realYear, retentionRules } from '../src/career/rules';
import { auctionSeason, baseSeason, careerMeta, careerModel, rosterSeason, type Real } from '../src/career/season';
import { exportSave, importSave, isCareerSave, readSlot, slotKey, writeSlot } from '../src/career/save';
import type { Career } from '../src/career/types';
import { RoomCore } from '../src/room/core';
import { cardFor } from '../src/lib/playerCard';
import { photoUrl } from '../src/lib/photos';
import type { AuctionState } from '../src/engine/types';
import { runCareer, type Look, type YearLook } from '../scripts/sim-career';

const born = (bornFile as unknown as { players: Born }).players;
const real = (y: number): Real => { const r = realYear(y); return { data: getSeason(r), model: getSeasonModel(r), meta: getSeasonMeta(r) }; };
/** A season whose real results blow up when anything looks at them. */
const blind = (y: number): Real => {
  const r = real(y), { results: _, ...rest } = r.data;
  return { ...r, data: Object.defineProperty({ ...rest }, 'results', { enumerable: false, get() { throw new Error(`read the real ${y} results`); } }) as Real['data'] };
};

const begin = (o: Partial<NewCareer> & Pick<NewCareer, 'start' | 'team'>, first = real(o.start)) =>
  newCareer({ form: 'real', cycle: 'real', realism: 0.7, seed: 'test', ...o }, first, o.start > 2008 ? blind(o.start - 1) : null, born);

interface Year { career: Career; state: AuctionState; pool: number }
/** Play n seasons, checking the rules every year. `look` sees the career after each stage. */
function play(c: Career, n: number, look?: (c: Career, r: Real) => void): Year[] {
  const out: Year[] = [];
  for (let i = 0; i < n; i++) {
    const r = c.year === c.start && i === 0 ? real(c.year) : blind(c.year);
    if (c.stage === 'retention') {
      look?.(c, r);
      expect(retain(c, r, suggestion(c, r, baseSeason(c, r)))).toBeNull();
    } else expect(c.stage).toBe('auction');
    const data = auctionSeason(c, r);
    if (c.year > c.start) expect(data.results).toEqual([]);
    look?.(c, r);
    const state = runAuction(c, r);
    finishAuction(c, r, state);
    look?.(c, r);
    // purse and squad rules
    for (const t of c.teams) {
      const squad = Object.values(c.players).filter(p => p.club === t.club), who = `${c.year} ${t.id}`;
      expect(squad.length, `${who}: squad`).toBeLessThanOrEqual(data.rules.squadMax);
      expect(squad.length, `${who}: squad`).toBeGreaterThanOrEqual(Math.min(fillTo(data.rules), 16));
      expect(squad.filter(p => p.overseas).length, `${who}: overseas`).toBeLessThanOrEqual(data.rules.overseasMax);
      const late = c.late!.filter(x => x.club === t.club).reduce((a, x) => a + x.priceLakh, 0);
      expect(state.teams[t.id]!.purseLakh - late, `${who}: purse`).toBeGreaterThanOrEqual(0);
      expect(squad.every(p => p.pay >= data.rules.minPlayerPriceLakh), `${who}: pay`).toBe(true);
      if (c.year > c.start) expect(squad.reduce((a, p) => a + p.pay, 0), `${who}: salary bill`).toBeLessThanOrEqual(capOf(c.year));
    }
    playSeason(c, r, 4);
    expect(c.season!.table).toHaveLength(c.teams.length);
    expect(c.season!.playoffs.at(-1)!.stage).toBe('Final');
    look?.(c, r);
    const before = new Map(Object.values(c.players).map(p => [p.id, p.rating]));
    review(c, r);
    for (const p of Object.values(c.players)) expect(Math.abs(p.rating - before.get(p.id)!), `${p.name} ${c.year}`).toBeLessThanOrEqual(YEAR_CAP + 2.11); // and the league's level, at most 2
    look?.(c, r);
    out.push({ career: structuredClone(c), state, pool: data.pool.length });
    if (i < n - 1) nextYear(c, r, blind(c.year + 1), born);
  }
  return out;
}

describe('the full loop', () => {
  const runs = [
    { start: 2008, team: 'MI', form: 'real', n: 5 }, { start: 2008, team: 'DCH', form: 'own', n: 5 },
    { start: 2025, team: 'CSK', form: 'real', n: 3 }, { start: 2025, team: 'GT', form: 'own', n: 3 },
  ] as const;
  it.each(runs)('$n seasons from $start with $form form: rules hold every year, and the same seed gives the same career', ({ start, team, form, n }) => {
    const a = begin({ start, team, form }), b = begin({ start, team, form });
    const years = play(a, n);
    play(b, n);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(a.history.map(h => h.year)).toEqual(Array.from({ length: n }, (_, i) => start + i));
    expect(a.history.flatMap(h => h.retired).length, 'retirements').toBeGreaterThan(0);
    for (const h of a.history) {
      expect(h.verdict).toBeTruthy();
      expect(h.finish === 'Champions').toBe(h.champion === h.team);
      expect(h.trophies.includes(`IPL ${h.year}`)).toBe(h.champion === h.team);
      expect(h.top.length).toBe(5);
    }
    // the retired are gone for good
    const gone = new Set(a.history.flatMap(h => h.retired.map(r => r.id)));
    expect(Object.keys(a.players).filter(id => gone.has(id))).toEqual([]);
    expect(years.every(y => y.pool > 0)).toBe(true);
    const other = begin({ start, team, form, seed: 'another' });
    play(other, 1);
    expect(JSON.stringify(other.season)).not.toBe(JSON.stringify(years[0]!.career.season));
  }, 60_000);

  it('carries on past the real data: purses grow, generated youngsters enter, uncapped and without a photo', () => {
    const c = begin({ start: 2026, team: 'RCB', form: 'real' });
    let seen = 0, fresh = 0;
    play(c, 5, (x, r) => {
      if (x.year <= LAST_REAL) { expect(Object.values(x.players).filter(p => p.gen)).toEqual([]); return; }
      if (x.year === 2028) fresh = Math.max(fresh, Object.values(x.players).filter(p => p.gen).length);
      const roster = rosterSeason(x, r);
      const stats = careerModel(x, r).stats;
      registerCareerSeason({ data: roster, model: careerModel(x, r), meta: careerMeta(x, r, roster) });
      for (const p of Object.values(x.players).filter(q => q.gen).slice(0, 40)) {
        const card = cardFor(roster, stats, p.id);
        expect(card.career?.gen).toBe(true);
        expect(photoUrl(roster, p.id)).toBeNull();
        expect(p.id in photoIndex).toBe(false);
        seen++;
      }
    });
    expect(seen).toBeGreaterThan(0);
    expect(c.year).toBe(2030);
    expect(capOf(2030)).toBeGreaterThan(capOf(2027) * 1.15);
    // about as many uncapped players on offer as in a real mini auction
    const uncapped = getSeason(2027).pool.filter(p => p.status === 'uncapped').length;
    expect(fresh).toBeGreaterThan(40);
    nextYear(c, real(c.year), real(c.year + 1), born);
    const free = Object.values(c.players).filter(p => !p.club && p.status !== 'capped').length;
    expect(free).toBeGreaterThan(uncapped * 0.8);
    expect(free).toBeLessThan(uncapped * 1.6);
  }, 60_000);

  it.each(['mini', 'mega'] as const)('every year %s: that kind of auction from the first season, whatever really happened', cycle => {
    const c = begin({ start: cycle === 'mini' ? 2018 : 2019, team: 'KKR', cycle, form: 'own' });
    expect(c.stage).toBe('retention');
    const years = play(c, 3);
    expect(years.map(y => y.career.type)).toEqual([cycle, cycle, cycle]);
  }, 60_000);
});

describe('no hindsight', () => {
  it('reads real results only for the first real auction, and never for another season', () => {
    // play() hands every later season with a `results` that throws; here the first is blind too, with its own kind of auction changed
    const c = newCareer({ start: 2019, team: 'MI', form: 'real', cycle: 'mega', realism: 1, seed: 'x' }, blind(2019), blind(2018), born);
    const r = blind(2019);
    retain(c, r, suggestion(c, r, baseSeason(c, r)));
    finishAuction(c, r, runAuction(c, r));
    playSeason(c, r, 2);
    review(c, r);
    nextYear(c, r, blind(2020), born);
    expect(c.year).toBe(2020);
  });
  it('scores at the level of the season before, never the one being played', () => {
    const c = begin({ start: 2018, team: 'MI' });
    expect(careerModel(c, real(2018)).venues.every(v => v.shift === getSeasonModel(2017).venues[0]!.shift)).toBe(true);
    play(c, 1);
    nextYear(c, real(2018), real(2019), born);
    expect(careerModel(c, real(2019)).venues.every(v => v.shift === getSeasonModel(2018).venues[0]!.shift)).toBe(true);
  });
  it('own timeline: a player already in it never takes a later real rating or record', () => {
    const c = begin({ start: 2015, team: 'MI', form: 'own' });
    play(c, 1);
    const before = structuredClone(c.players);
    nextYear(c, real(2015), real(2016), born);
    const same = Object.values(c.players).filter(p => before[p.id]), by = (p: { id: string; rating: number }) => p.rating - before[p.id]!.rating;
    for (const p of same) expect(p.rec, p.name).toEqual(before[p.id]!.rec);
    // the only thing that moves him is the league's level: the same for all of 32 and over, and for younger ones by how good they already were
    const veterans = same.filter(p => ageOn(p, '2015-12-16') >= 32).map(by);
    expect(veterans.length).toBeGreaterThan(20);
    expect(Math.max(...veterans) - Math.min(...veterans)).toBeLessThan(0.21);
    const young = same.filter(p => ageOn(p, '2015-12-16') < 32 && p.rating < 86).sort((x, y) => before[x.id]!.rating - before[y.id]!.rating).map(by);
    for (let i = 1; i < young.length; i++) expect(young[i]! - young[i - 1]!).toBeGreaterThan(-0.21);
    expect(Object.values(c.players).filter(p => p.since === 2016).length, 'debutants').toBeGreaterThan(10);
  });
  it('real form: the next year’s ratings are that auction’s', () => {
    const c = begin({ start: 2015, team: 'MI' });
    play(c, 1);
    const capped = new Set(Object.values(c.players).filter(p => p.status === 'capped').map(p => p.id));
    nextYear(c, real(2015), real(2016), born);
    const pool = getSeason(2016).retention!.teams.MI!;
    expect(pool.players.filter(p => c.players[p.id] && p.real !== 'left').length).toBeGreaterThan(10);
    expect(Object.values(c.players).filter(p => p.status !== 'capped' && capped.has(p.id)).map(p => p.id), 'lost a cap').toEqual([]);
    expect(c.players['virat-kohli']!.rec[1]).toBe(getSeasonModel(2016).stats['virat-kohli']!.r);
  });
});

describe('franchises', () => {
  const ids = (c: Career) => c.teams.map(t => t.id);
  it.each([['KTK', 2011, 2012], ['CSK', 2015, 2016], ['RR', 2015, 2016], ['PWI', 2013, 2014], ['RPS', 2017, 2018], ['GL', 2017, 2022]] as const)('%s keeps going after %i', (team, start, until) => {
    const c = begin({ start, team, form: 'own' });
    play(c, until - start + 1);
    expect(ids(c)).toContain(team);
    expect(c.teams.length).toBeLessThanOrEqual(10);
    expect(c.season!.table.map(r => r.id).sort()).toEqual(ids(c).sort());
  }, 60_000);
  it('plays under the new name when a club changes it', () => {
    const c = begin({ start: 2012, team: 'DCH' });
    play(c, 2);
    expect(c.history.map(h => h.team)).toEqual(['DCH', 'SRH']);
    expect(clubOf('DD')).toBe('DC');
    expect(clubOf('KXIP')).toBe('PBKS');
  });
  it('follows the real calendar, then holds a mega auction every third year', () => {
    const types = [2009, 2011, 2014, 2018, 2021, 2022, 2025, 2027].map(y => auctionType('real', y, getSeasonMeta(y).type));
    expect(types).toEqual(['mini', 'mega', 'mega', 'mega', 'mini', 'mega', 'mega', 'mini']);
    expect([2028, 2029, 2030, 2031, 2034].map(y => auctionType('real', y, undefined))).toEqual(['mega', 'mini', 'mini', 'mega', 'mega']);
    expect(availableSeasons.every(y => capOf(y) > 0)).toBe(true);
    for (const y of availableSeasons) if (getSeason(y).retention?.rules.capLakh) expect(capOf(y), `${y} cap`).toBe(getSeason(y).retention!.rules.capLakh);
    expect(capOf(2028)).toBe(13650);
    // later mega auctions charge the latest slabs, grown with the cap
    expect(retentionRules(2028, 'mega').slabs!.any![0]).toBeGreaterThan(retentionRules(2025, 'mega').slabs!.any![0]!);
  });
});

describe('players over time', () => {
  it('retires more often every year from 34, however good he is, and sooner without a team', () => {
    expect(retireChance(33, true)).toBe(0);
    const ages = Array.from({ length: 11 }, (_, i) => retireChance(34 + i, false));
    for (let i = 1; i < ages.length; i++) expect(ages[i]!).toBeGreaterThan(ages[i - 1]!);
    expect(ages[2]!).toBeGreaterThan(0.2); // 36
    expect(ages[2]!).toBeLessThan(0.35);
    expect(ages[6]!).toBeGreaterThan(0.7); // 40
    expect(retireChance(36, true)).toBeGreaterThan(ages[2]!);
    expect(retireChance(45, false)).toBe(1);
  });
  it('declines from 33, faster every year', () => {
    for (const r of [60, 75, 90]) {
      expect(ageMove(r, 32)).toBe(0);
      expect(ageMove(r, 28)).toBe(0);
      const lost = (from: number) => [0, 1, 2].reduce(k => k + ageMove(r + k, from), 0);
      expect(ageMove(r, 33)).toBeLessThan(0);
      expect(lost(36)).toBeLessThan(lost(33));
      expect(lost(40)).toBeLessThan(lost(36));
    }
    expect(ageOn({ born: '2000-12-17' }, '2020-12-16')).toBe(19);
  });
  it('young players grow towards what they have in them, slower on the bench, and are done at 27', () => {
    const grow = (matches: number) => { let r = 56; for (let age = 19; age < 27; age++) r += ageMove(r, age, 86, matches); return r; };
    expect(grow(14)).toBeCloseTo(86, 5);
    expect(grow(0)).toBeLessThan(72);
    expect(grow(6)).toBeGreaterThan(grow(0));
    expect(grow(6)).toBeLessThan(grow(14));
    expect(ageMove(60, 27, 86, 14)).toBe(0);
    expect(talent('s', 'a')).toBe(talent('s', 'a'));
    // a year's intake: most stay ordinary, two or three could reach the high 80s
    const top = Array.from({ length: 15_000 }, (_, i) => ceilingOf('s', `gen-${i}`, 55, 19));
    const perYear = (q: number) => (top.filter(v => v >= q).length / top.length) * 150;
    expect(top.filter(v => v < 65).length / top.length).toBeGreaterThan(0.75);
    expect(perYear(86)).toBeGreaterThan(1);
    expect(perYear(86)).toBeLessThan(5);
  });
  it('real form: age counts on top of a long record too', () => {
    const line = getSeasonModel(2021).stats['imran-tahir']!, age = ageOn({ born: born['imran-tahir']!.born }, '2020-12-16');
    expect(age).toBeGreaterThan(40);
    expect(agedRating(88, age, line)).toBeLessThan(87);
    expect(agedRating(76, age, line)).toBeLessThan(73);
    expect(agedRating(88, 30, line)).toBe(88);
    // and in the career itself: every real player over 33 comes in at his own auction's rating or below it
    const c = begin({ start: 2020, team: 'CSK' });
    play(c, 1);
    nextYear(c, real(2020), real(2021), born);
    const tahir = c.players['imran-tahir'], listed = getSeason(2021).retention!.teams.CSK!.players.find(p => p.id === 'imran-tahir');
    if (tahir && listed?.rating) expect(tahir.rating).toBeLessThan(listed.rating);
  });
  it('form follows the season: the better of two equal players reads higher', () => {
    const ps = Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, role: 'BAT' as const, rating: 60 + i, club: i % 2 ? 'A' : 'B' }));
    const figures = Object.fromEntries(ps.map((p, i) => [p.id, [14, i === 4 ? 700 : 250 + 5 * i, i === 4 ? 420 : 190, 12, 0, 0, 0] as [number, number, number, number, number, number, number]]));
    const w = performances(ps, figures);
    expect(w.get('p4')! - 64).toBeGreaterThan(5);
    expect(w.get('p5')! - 65).toBeLessThan(w.get('p4')! - 64);
  });
  it('generated names belong to no real player', () => {
    const names = new Set(availableSeasons.flatMap(y => [...getSeason(y).pool, ...getSeason(y).teams.flatMap(t => t.retained), ...Object.values(getSeason(y).retention?.teams ?? {}).flatMap(t => t.players)].map(p => p.name.toLowerCase())));
    for (const n of Object.keys(photoIndex)) names.add(n.toLowerCase());
    const last = new Set([...names].map(n => n.split(' ').at(-1)!));
    expect(MADE_UP_SURNAMES.filter(n => last.has(n.toLowerCase()))).toEqual([]);
    expect(new Set(MADE_UP_SURNAMES).size).toBe(MADE_UP_SURNAMES.length);
    const c = begin({ start: 2027, team: 'MI' });
    c.year = 2028;
    const kids = youngsters(c, 400, '2027-12-16');
    expect(new Set(kids.map(k => k.name)).size).toBe(400);
    for (const k of kids) {
      expect(names.has(k.name.toLowerCase()), k.name).toBe(false);
      expect(last.has(k.name.split(' ').at(-1)!.toLowerCase()), k.name).toBe(false);
      expect(ageOn(k, '2027-12-16')).toBeGreaterThanOrEqual(18);
      expect(ageOn(k, '2027-12-16')).toBeLessThanOrEqual(21);
      expect([k.status, k.gen]).toEqual(['uncapped', true]);
    }
  });
});

describe('the auction room', () => {
  it('runs a career season as it is, resumes it, and hands the squads back', () => {
    const c = begin({ start: 2009, team: 'RR', form: 'own' }), r = real(2009);
    if (c.stage === 'retention') retain(c, r, suggestion(c, r, baseSeason(c, r)));
    const data = auctionSeason(c, r), season = careerId(2009);
    registerCareerSeason({ data, model: careerModel(c, r), meta: careerMeta(c, r, data) });
    expect([seasonYear(season), seasonTitle(season)]).toEqual([2009, 'IPL 2009']);
    const settings = { season, realism: 0.7, speed: 'normal' as const, retentions: 'real' as const };
    const room = new RoomCore({ id: 'career', local: true, seed: auctionSeed(c), onChange: () => {} });
    room.restore({ v: 1, id: 'career', hostId: null, settings, members: [], stage: 'lobby', state: null, passed: [], votes: {}, remainingMs: 0, auctionRev: 0, seq: 0 });
    room.connect('p1', 'You');
    expect(room.handle('p1', { t: 'claim', team: 'RR' })).toBeFalsy();
    expect(room.start()).toBeNull();
    const snap = JSON.parse(JSON.stringify(room.snapshot()));
    room.dispose();
    const again = new RoomCore({ id: 'career', local: true, seed: auctionSeed(c), onChange: () => {} });
    again.restore(snap);
    again.connect('p1', 'You');
    again.handle('p1', { t: 'sim', until: 'end' });
    const done = again.snapshot();
    expect(done.stage).toBe('results');
    finishAuction(c, r, done.state!);
    expect(c.stage).toBe('done');
    expect(Object.values(c.players).filter(p => p.club === 'RR').length).toBeGreaterThanOrEqual(16);
    again.dispose();
  });
});

describe('saves', () => {
  const fake = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
  it('round-trips through a file and a slot at every stage, and plays on the same', () => {
    const c = begin({ start: 2025, team: 'MI', form: 'own' });
    const stages: string[] = [];
    play(c, 2, x => {
      stages.push(x.stage);
      const back = importSave(exportSave({ career: x }));
      expect(back).toEqual({ career: x });
      const store = fake();
      expect(writeSlot(store, 2, { career: x })).toBe(true);
      expect(readSlot(store, 2)).toEqual({ career: x });
    });
    expect(new Set(stages)).toEqual(new Set(['retention', 'reveal', 'done', 'season', 'review']));
    const copy = (importSave(exportSave({ career: c })) as { career: Career }).career;
    for (const x of [c, copy]) nextYear(x, real(2026), real(2027), born);
    play(c, 1); play(copy, 1);
    expect(JSON.stringify(copy)).toBe(JSON.stringify(c));
  }, 60_000);
  it('puts a career saved before the second ball model on its scoring scale, once', () => {
    const { scale: _, ...old } = begin({ start: 2025, team: 'MI' });
    const back = (importSave(exportSave({ career: { ...old, shift: 0.08 } as Career })) as { career: Career }).career;
    expect([back.shift, back.scale]).toEqual([0.496, 2]); // 2024 had 0.08 on the old scale and has 0.52 on this one
    expect(importSave(exportSave({ career: back }))).toEqual({ career: back });
  });
  it('turns down files that aren’t a career, and survives storage that throws', () => {
    for (const junk of ['', 'hello', '{}', '[]', 'null', '{"app":"dugout","kind":"career","v":1}', '{"app":"dugout","kind":"career","career":{"v":2}}']) expect(typeof importSave(junk)).toBe('string');
    const c = begin({ start: 2025, team: 'MI' });
    expect(isCareerSave(c)).toBe(true);
    for (const bad of [{ stage: 'party' }, { club: 'XYZ' }, { players: {} }, { year: 1999 }, { teams: [{ ...c.teams[0]!, colors: { primary: 'url(x)', onPrimary: '#fff' } }, ...c.teams.slice(1)] }]) expect(isCareerSave({ ...c, ...bad }), JSON.stringify(bad).slice(0, 40)).toBe(false);
    const boom = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('blocked'); } };
    expect(writeSlot(boom, 1, { career: c })).toBe(false);
    expect(readSlot(boom, 1)).toBeNull();
    expect(slotKey(1)).toBe('dugout:career:1');
  });
});

// What years of it do to the league. ARCHITECTURE.md, "Career mode", has what these come from; npm run sim:career prints them.
describe('the balance over many seasons', () => {
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const seeds = ['audit', 'b', 'c'];
  const own = new Map<string, YearLook[]>();
  const runs = () => seeds.map(seed => { if (!own.has(seed)) own.set(seed, runCareer({ seed, start: 2025, form: 'own', seasons: 15 })); return own.get(seed)!; });
  const squads = (ys: YearLook[], lo: number, hi: number): Look[] => ys.flatMap(y => y.everyone.filter(p => p.club && p.age >= lo && p.age <= hi));

  it('own timeline: the average squad rating stays within a point of the first year’s', () => {
    // every year on average, and any one season but for a little luck (at most 1.05 off in 180 seasons)
    for (const [i, ys] of runs().entries()) for (const y of ys) expect(Math.abs(y.mean - ys[0]!.mean), `${seeds[i]} ${y.year}: ${y.mean.toFixed(1)} from ${ys[0]!.mean.toFixed(1)}`).toBeLessThanOrEqual(1.2);
    for (let k = 1; k < 15; k++) expect(Math.abs(avg(runs().map(ys => ys[k]!.mean - ys[0]!.mean))), `year ${k + 1}`).toBeLessThanOrEqual(1);
  }, 60_000);
  it('own timeline: once the real ratings have worn off, players of 36 and more rate below those of 26 to 31', () => {
    const later = runs().flatMap(ys => ys.slice(5));
    expect(avg(squads(later, 36, 99).map(p => p.rating))).toBeLessThan(avg(squads(later, 26, 31).map(p => p.rating)));
  }, 60_000);
  it('own timeline: two to four generated players in the top 30 by the tenth year, and a star among them soon after', () => {
    // one career has anything from one to nine: the average needs more of them than the other checks do
    const more = ['d', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'].map(seed => runCareer({ seed, start: 2025, form: 'own', seasons: 10 }));
    const counts = [...runs(), ...more].map(ys => ys[9]!.top.filter(p => p.gen).length);
    expect(avg(counts), counts.join(', ')).toBeGreaterThanOrEqual(2);
    expect(avg(counts), counts.join(', ')).toBeLessThanOrEqual(4);
    for (const ys of runs()) {
      expect(ys.slice(0, 6).flatMap(y => y.top.slice(0, 10)).filter(p => p.gen)).toEqual([]);
      expect(Math.max(...ys.slice(10).map(y => y.gens[0]!.rating))).toBeGreaterThanOrEqual(87);
    }
  }, 90_000);
  it('own timeline: a 40-year-old rated 85 is a rarity', () => {
    const seen = runs().flatMap(ys => ys.slice(1).flatMap(y => y.everyone.filter(p => p.age >= 40 && p.rating >= 84.5)));
    expect(seen.length, seen.map(p => `${p.name} ${p.rating} at ${p.age}`).join(', ')).toBeLessThanOrEqual(3); // in 42 seasons
  }, 60_000);
  it('real form from 2016: nobody of 40 or more rates 85, and the league doesn’t drift', () => {
    for (const seed of seeds) {
      const ys = runCareer({ seed, start: 2016, form: 'real', seasons: 8 });
      expect(ys.slice(1).flatMap(y => y.everyone.filter(p => p.age >= 40 && p.rating >= 84.5)).map(p => `${p.name} ${p.rating} at ${p.age}`)).toEqual([]);
      // these are the real ratings of each year, so the average goes up and down with them, up to about 2.5: but no trend
      const x = ys.map(y => y.year - 2019.5), slope = x.reduce((a, v, k) => a + v * ys[k]!.mean, 0) / x.reduce((a, v) => a + v * v, 0);
      expect(Math.abs(slope), `${seed}: a year`).toBeLessThan(0.15);
      for (const y of ys) expect(Math.abs(y.mean - ys[0]!.mean), `${seed} ${y.year}`).toBeLessThanOrEqual(2.7);
    }
  }, 60_000);
});
