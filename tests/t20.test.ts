// All-T20 ratings: nothing after the auction date is ever used, and the league factors stay sane.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { availableSeasons, getSeason, getSeasonModel } from '../src/data/all';
import { COMPS } from '../src/data/comps';
import { STATUS_FIX } from '../scripts/data/status';
import { buildT20, COMP_INDEX, envAt, leagueFactors, PRIOR, rateFactors, ratingImpact, recordAt, SET_FROM, settledAt, type CsMatch, type PM } from '../scripts/data/t20';
import { t20Skills } from '../scripts/data/skills';
import { leagueWeight, peakWindows, rateAt, rateRecord, standingAt } from '../scripts/data/rate';
import { profileFor } from '../src/sim/model';

const DIR = join(import.meta.dirname, '../data/seasons');
const json = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

// ---------- the pipeline, on made-up matches ----------

let seq = 0;
/** A 20-over match where `bat` faces every ball of the first innings and `bowl` bowls it; the rest is filler. */
function match(date: string, teams: [string, string], bat: string, bowl: string, runsPerBall: number, wickets: number): CsMatch {
  const reg: Record<string, string> = { [bat]: `id-${bat}`, [bowl]: `id-${bowl}`, Partner: 'id-partner', Other: 'id-other' };
  const overs = [];
  let w = 0;
  for (let o = 0; o < 20; o++) {
    const deliveries = [];
    for (let b = 0; b < 6; b++) {
      const out = w < wickets && b === 5 && o % 4 === 3;
      if (out) w++;
      deliveries.push({ batter: bat, bowler: bowl, non_striker: 'Partner', runs: { batter: out ? 0 : runsPerBall, extras: 0, total: out ? 0 : runsPerBall }, ...(out ? { wickets: [{ kind: 'bowled', player_out: bat }] } : {}) });
    }
    overs.push({ over: o, deliveries });
  }
  // second innings: filler players at an even 1.3 a ball, so every environment has an average
  const filler = [];
  for (let o = 0; o < 20; o++) filler.push({ over: o, deliveries: Array.from({ length: 6 }, (_, b) => ({ batter: 'Other', bowler: 'Partner', runs: { batter: b % 3 === 0 ? 4 : 0, extras: 0, total: b % 3 === 0 ? 4 : 0 }, ...(b === 5 && o % 5 === 4 ? { wickets: [{ kind: 'caught', player_out: 'Other' }] } : {}) })) });
  seq++;
  return {
    info: { dates: [date], season: date.slice(0, 4), teams, players: { [teams[0]]: [bat, 'Partner'], [teams[1]]: [bowl, 'Other'] }, registry: { people: reg }, gender: 'male', overs: 20 },
    innings: [{ team: teams[0], overs }, { team: teams[1], overs: filler }],
  };
}

const D = '2024-11-24';
const before = [
  { dir: 'ipl', m: match('2023-04-10', ['Mumbai Indians', 'Chennai Super Kings'], 'Ace', 'Spinner', 2, 2) },
  { dir: 'ipl', m: match('2024-04-12', ['Mumbai Indians', 'Chennai Super Kings'], 'Ace', 'Spinner', 1, 3) },
  { dir: 'bbl', m: match('2024-01-05', ['Perth Scorchers', 'Sydney Sixers'], 'Ace', 'Quick', 2, 1) },
  { dir: 'sma', m: match('2023-10-20', ['Mumbai', 'Delhi'], 'Rookie', 'Spinner', 2, 1) },
];
const after = [
  { dir: 'ipl', m: match('2025-04-01', ['Mumbai Indians', 'Chennai Super Kings'], 'Ace', 'Spinner', 0, 10) },
  { dir: 'bbl', m: match('2024-12-20', ['Perth Scorchers', 'Sydney Sixers'], 'Rookie', 'Quick', 6, 0) },
  { dir: 'sma', m: match('2024-11-24', ['Mumbai', 'Delhi'], 'Rookie', 'Spinner', 6, 0) }, // on the auction day: not before it
];

describe('ratings measure a batter against what is normal at that point of an innings', () => {
  const N = SET_FROM.length;
  const env = { rpb: [1.2, 1.2, 1.6], opb: [0.04, 0.04, 0.08], epb: [1.3, 1.3, 1.7], wpb: [0.03, 0.03, 0.07], all: { rpb: 1.3, epb: 1.4 } };
  // new batters score at 0.8 of the death-overs average, set ones at 1.2
  const settled = { runs: Array.from({ length: 3 * N }, (_, i) => (i < 2 * N ? 1 : i === 2 * N ? 0.8 : 1.2)), outs: new Array(3 * N).fill(1) as number[] };
  /** A line of `balls` faced in one phase and band, for `runs` runs and `outs` dismissals. */
  const pm = (phase: number, band: number, balls: number, runs: number, outs: number): PM => {
    const at = (x: number) => [0, 1, 2].map(p => (p === phase ? x : 0));
    const bs = new Array(3 * N).fill(0) as number[]; bs[phase * N + band] = balls;
    return { date: '2024-04-01', c: 0, env: 'IPL|2024', team: '', br: at(runs), bb: at(balls), bo: at(outs), bs, inn: 1, hs: runs, wr: [0, 0, 0], wb: [0, 0, 0], ww: [0, 0, 0], st: 0 };
  };

  it('the same runs off the same death-overs balls are worth more to a new batter than to a set one', () => {
    expect(ratingImpact(pm(2, 0, 100, 160, 8), env, settled).bat).toBeGreaterThan(ratingImpact(pm(2, 4, 100, 160, 8), env, settled).bat);
    // exactly what a new batter does there is exactly average
    expect(ratingImpact(pm(2, 0, 100, 128, 8), env, settled).bat).toBeCloseTo(0, 6);
  });

  it('ten runs above par count the same in the powerplay and at the death', () => {
    const pp = ratingImpact(pm(0, 1, 100, 130, 4), env, settled).bat, death = ratingImpact(pm(2, 0, 100, 138, 8), env, settled).bat;
    expect(pp).toBeCloseTo(10 / 1.3, 6);
    expect(death).toBeCloseTo(pp, 6);
  });

  it('counts balls by how many the batter had faced, and learns nothing from later matches', () => {
    const a = buildT20(before), b = buildT20([...before, ...after]);
    expect(settledAt(b, D)).toEqual(settledAt(a, D));
    expect(settledAt(b, '2026-01-01')).not.toEqual(settledAt(b, D));
    const l = a.people.get('id-Ace')![0]!;
    expect(l.bs.reduce((x, y) => x + y, 0)).toBe(l.bb.reduce((x, y) => x + y, 0));
    expect(l.bs.slice(0, N)).toEqual([5, 5, 10, 10, 6]); // 36 powerplay balls from one batter
    expect(envAt(a, l.env, D).all.rpb).toBeGreaterThan(0);
  });
});

describe('all-T20 ratings use matches before the auction only', () => {
  it('adding matches on or after the auction date changes no record, factor or skill', () => {
    const a = buildT20(before), b = buildT20([...before, ...after]);
    expect(leagueFactors(b, D)).toEqual(leagueFactors(a, D));
    for (const id of ['id-Ace', 'id-Rookie', 'id-Spinner', 'id-Quick']) {
      const ra = recordAt(a, id, D, leagueFactors(a, D)), rb = recordAt(b, id, D, leagueFactors(b, D));
      expect(rb, id).toEqual(ra);
      if (ra) expect(t20Skills(rb!, 'BAT', 60)).toEqual(t20Skills(ra, 'BAT', 60));
    }
  });

  it('nor does it change what ratings read: the recent record, the longer one and his standing', () => {
    const a = buildT20(before), b = buildT20([...before, ...after]);
    for (const id of ['id-Ace', 'id-Rookie', 'id-Spinner', 'id-Quick']) expect(rateAt(b, id, D, { status: 'capped' }), id).toEqual(rateAt(a, id, D, { status: 'capped' }));
  });

  it('weighs a match by its age in the recent record, and not in the longer one', () => {
    const t = buildT20([
      { dir: 'ipl', m: match('2021-04-10', ['Mumbai Indians', 'Chennai Super Kings'], 'Fader', 'X', 2, 1) },
      { dir: 'ipl', m: match('2024-04-11', ['Mumbai Indians', 'Chennai Super Kings'], 'Fader', 'Y', 0, 4) },
      { dir: 'ipl', m: match('2024-04-12', ['Mumbai Indians', 'Chennai Super Kings'], 'Par', 'Z', 1, 2) },
    ]);
    const recent = rateRecord(t, 'id-Fader', D, { halfLife: 365 })!, flat = rateRecord(t, 'id-Fader', D)!;
    expect(recent.vb).toBeLessThan(flat.vb);
    expect(recent.n).toBe(flat.n);
    const f = rateAt(t, 'id-Fader', D, { status: 'uncapped' })!;
    expect(f.vb).toBeLessThan(f.long![0]!);
  });

  it('standing comes from T20Is before the date, then the register', () => {
    const t20i = Array.from({ length: 20 }, (_, i) => ({ dir: 't20s', m: match(`2023-01-${String(i + 1).padStart(2, '0')}`, ['India', 'Australia'], 'Regular', 'Foe', 1, 2) }));
    const t = buildT20([...before, ...t20i]);
    expect(standingAt(t, 'id-Regular', D, {})).toBe(0);
    expect(standingAt(t, 'id-Regular', '2023-01-05', {})).toBe(1); // four so far
    expect(standingAt(t, 'id-Ace', D, { status: 'capped' })).toBe(1);
    expect(standingAt(t, 'id-Ace', D, { status: 'uncapped' })).toBe(3);
  });

  it("ratings' league gaps come from everyone who moved between leagues, and only from before the date", () => {
    const d = (i: number) => String(1 + (i % 28)).padStart(2, '0');
    // Mover bats far better in the Blast than in T20Is, never plays the IPL; Link ties T20Is to the IPL at the same level
    const games = Array.from({ length: 60 }, (_, i) => [
      { dir: 'ntb', m: match(`2022-06-${d(i)}`, ['Kent', 'Surrey'], 'Mover', 'Foe', 3, 1) },
      { dir: 't20s', m: match(`2022-07-${d(i)}`, ['England', 'India'], 'Mover', 'Foe2', 1, 1) },
      { dir: 't20s', m: match(`2022-08-${d(i)}`, ['England', 'India'], 'Link', 'Foe2', 1, 1) },
      { dir: 'ipl', m: match(`2022-04-${d(i)}`, ['Mumbai Indians', 'Chennai Super Kings'], 'Link', 'Foe3', 1, 1) },
      // filler, so the Blast's average isn't Mover's own
      { dir: 'ntb', m: match(`2022-06-${d(i)}`, ['Essex', 'Sussex'], 'Local', 'Foe4', 1, 1) },
    ]).flat();
    for (const g of games) Object.assign(g.m.info.registry.people, { Partner: `id-partner-${g.dir}`, Other: `id-other-${g.dir}` }); // fillers don't travel
    const later = [{ dir: 'ntb', m: match('2025-06-01', ['Kent', 'Surrey'], 'Mover', 'Foe', 0, 10) }];
    const f = rateFactors(buildT20(games), D), blast = f[COMP_INDEX.BLAST]!;
    expect(f[COMP_INDEX.IPL]).toMatchObject({ bat: 0, bowl: 0 });
    expect(blast.bat).toBeGreaterThan(PRIOR.BLAST + 0.1);
    expect(blast.movers).toBe(1);
    expect(leagueFactors(buildT20(games), D)[COMP_INDEX.BLAST]!.players).toBe(0); // the IPL-only pairs can't see him
    expect(rateFactors(buildT20([...games, ...later]), D)).toEqual(f);
    expect(f[COMP_INDEX.PSL]!.bat).toBeCloseTo(PRIOR.PSL, 4); // nobody there: the prior
    // and the further below the IPL, the less a ball there counts
    expect(leagueWeight({ bat: 0, bowl: 0 })).toBe(1);
    expect(leagueWeight(f[COMP_INDEX.BLAST]!)).toBeLessThan(leagueWeight(f[COMP_INDEX.T20I]!));
    expect(leagueWeight({ bat: 0.4, bowl: 0.2 })).toBe(0);
  });

  it('corrected statuses are in the registers, each player in a set of his kind', () => {
    for (const [y, fix] of Object.entries(STATUS_FIX)) {
      const pool = json<{ id: string; status: string; set: string; lot: number }[]>(join(import.meta.dirname, `../data/seasons/${y}/pool.json`)), at = new Map(pool.map(p => [p.id, p]));
      for (const id of fix.capped ?? []) expect(at.get(id)?.status, `${y} ${id}`).toBe('capped');
      for (const id of fix.uncapped ?? []) expect(at.get(id)?.status, `${y} ${id}`).toBe('uncapped');
      for (const id of [...(fix.capped ?? []), ...(fix.uncapped ?? [])]) expect(at.get(id)!.set.startsWith('U'), `${y} ${id}`).toBe(at.get(id)!.status === 'uncapped');
      expect(pool.map(p => p.lot)).toEqual(pool.map((_, i) => i + 1));
      expect(pool.filter((p, i) => i > 0 && p.set !== pool[i - 1]!.set).length, y).toBe(new Set(pool.map(p => p.set)).size - 1); // sets stay whole
    }
  });

  it('a peak is any three years with a real sample, IPL or not; without one, the whole career', () => {
    const run = (from: number, n: number, dir: string, teams: [string, string]) => Array.from({ length: n }, (_, i) => ({ dir, m: match(`${from + (i % 3)}-12-${String(1 + (i % 28)).padStart(2, '0')}`, teams, 'Peaker', 'Foe', 2, 1) }));
    const t = buildT20([...run(2014, 24, 'bbl', ['Perth Scorchers', 'Sydney Sixers']), { dir: 'ipl', m: match('2024-04-10', ['Mumbai Indians', 'Chennai Super Kings'], 'Peaker', 'Q', 1, 2) }]);
    const w = peakWindows(t, 'id-Peaker', '2027-03-01', { status: 'capped' })!;
    expect(w.windows.length).toBeGreaterThan(0);
    for (const x of w.windows) { expect(x.to - x.from).toBe(2); expect(x.rate.pick).toBe(true); expect(x.rate.long).toBeDefined(); }
    expect(w.windows.some(x => x.from === 2014 && x.rec.ipl === 0)).toBe(true);
    expect(w.whole.long).toBeUndefined();
    expect(peakWindows(t, 'id-Q', '2027-03-01', {})!.windows).toEqual([]);
  });

  it('counts every competition and keeps their records apart', () => {
    const t = buildT20([...before, ...after]);
    const ace = recordAt(t, 'id-Ace', D, leagueFactors(t, D))!;
    expect(ace.n).toBe(3);
    expect(ace.comps.map(c => COMPS[c[0]!]!.code)).toEqual(['IPL', 'BBL']);
    expect(ace.comps[0]![1]).toBe(2); // two IPL matches before the date, not the 2025 one
    // a player with matches only after the date has no record yet
    expect(recordAt(buildT20(after), 'id-Rookie', D, leagueFactors(buildT20(after), D))).toBeNull();
  });

  it('a better record in the same league gives better skills; a weaker league counts for less', () => {
    const t = buildT20([
      { dir: 'ipl', m: match('2024-04-10', ['Mumbai Indians', 'Chennai Super Kings'], 'Good', 'X', 2, 1) },
      { dir: 'ipl', m: match('2024-04-11', ['Mumbai Indians', 'Chennai Super Kings'], 'Poor', 'Y', 1, 4) },
      { dir: 'sma', m: match('2024-04-10', ['Mumbai', 'Delhi'], 'Dom', 'Z', 2, 1) },
      { dir: 'sma', m: match('2024-04-11', ['Mumbai', 'Delhi'], 'W', 'V', 1, 4) },
    ]);
    const f = leagueFactors(t, D);
    const bat = (id: string) => t20Skills(recordAt(t, id, D, f)!, 'BAT', 60).bat;
    expect(bat('id-Good')).toBeGreaterThan(bat('id-Poor'));
    expect(bat('id-Good')).toBeGreaterThan(bat('id-Dom')); // the same numbers in the Mushtaq Ali Trophy are worth less
  });
});

// ---------- the data ----------

const auctionDay = (y: number) => Number(json<{ auctionDate: string }>(join(DIR, String(y), 'season.json')).auctionDate.slice(2).replace(/-/g, ''));

describe('season T20 files', () => {
  for (const y of availableSeasons) {
    it(`${y}: every competition line ends before the auction and matches the rating's match count`, () => {
      const t20 = json<Record<string, number[][]>>(join(DIR, String(y), 't20.json'));
      const stats = getSeasonModel(y).stats;
      const day = auctionDay(y);
      for (const [id, lines] of Object.entries(t20)) {
        for (const l of lines) {
          expect(l[9]!, `${id} ${COMPS[l[0]!]!.code}`).toBeLessThan(day);
          expect(l[0]).toBeGreaterThanOrEqual(0);
          expect(l[0]).toBeLessThan(COMPS.length);
        }
        expect(stats[id], id).toBeDefined();
        expect(lines.reduce((a, l) => a + l[1]!, 0), id).toBe(stats[id]!.n);
        // the IPL line never shows more matches than the IPL sheet
        const ipl = lines.find(l => l[0] === 0);
        if (stats[id]!.m) expect(ipl?.[1] ?? 0, id).toBeGreaterThanOrEqual(stats[id]!.m - 1);
      }
    });
  }

  it('the 2027 ratings use matches up to 15 Dec 2026, not the auction day', () => {
    const t20 = json<Record<string, number[][]>>(join(DIR, '2027', 't20.json'));
    const last = Math.max(...Object.values(t20).flat().map(l => l[9]!));
    expect(last).toBeLessThanOrEqual(261215);
  });

  it('every player the sim sees with a T20 record gets phase-aware skills within bounds', () => {
    for (const y of [2018, 2025, 2027]) {
      const data = getSeason(y), stats = getSeasonModel(y).stats;
      for (const p of data.pool) {
        const st = stats[p.id];
        if (!st) continue;
        const prof = profileFor({ playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: 60, priceLakh: 100 }, 'X', st);
        expect(prof.bat).toBe(st.bat);
        for (const x of st.ph ?? []) expect(Math.abs(x), p.id).toBeLessThanOrEqual(0.08);
        expect(st.bat).toBeGreaterThan(0);
        expect(st.bat).toBeLessThanOrEqual(1.05);
        expect(st.bowl).toBeLessThanOrEqual(1.05);
      }
    }
  });
});

describe('league factors', () => {
  const file = json<{ seasons: Record<string, { auctionDate: string; factors: { code: string; bat: number; bowl: number; raw: { bat: number | null; bowl: number | null }; pairs: { bat: number; bowl: number } }[] }> }>(join(DIR, '..', 'league-factors.json'));

  it('has one set per season, every competition but the IPL, all within sane bounds', () => {
    expect(Object.keys(file.seasons).map(Number).sort()).toEqual(availableSeasons.slice().sort());
    for (const [y, s] of Object.entries(file.seasons)) {
      expect(s.factors.map(f => f.code)).toEqual(COMPS.slice(1).map(c => c.code));
      for (const f of s.factors) {
        // no competition is much stronger than the IPL, none is worth less than half of it
        expect(f.bat, `${y} ${f.code} bat`).toBeGreaterThanOrEqual(0.55);
        expect(f.bat, `${y} ${f.code} bat`).toBeLessThanOrEqual(1.08);
        expect(f.bowl, `${y} ${f.code} bowl`).toBeGreaterThanOrEqual(0.55);
        expect(f.bowl, `${y} ${f.code} bowl`).toBeLessThanOrEqual(1.08);
      }
    }
  });

  it('the well-measured competitions rank sensibly in the latest season', () => {
    const f = Object.fromEntries(file.seasons['2027']!.factors.map(x => [x.code, x]));
    for (const c of ['T20I', 'SMAT', 'BBL', 'CPL', 'BLAST']) expect(f[c]!.pairs.bat, c).toBeGreaterThan(30);
    // full internationals are closest to the IPL; associate T20Is and the domestic Indian competition furthest
    expect(f.T20I!.bat).toBeGreaterThan(f.SMAT!.bat);
    expect(f.T20I!.bat).toBeGreaterThan(f.T20IA!.bat);
    expect(f.BBL!.bat).toBeGreaterThan(f.SMAT!.bat);
  });

  it('each season only uses pairs from before its auction: earlier seasons never have more pairs', () => {
    const years = Object.keys(file.seasons).map(Number).sort();
    for (let i = 1; i < years.length; i++) {
      const a = file.seasons[years[i - 1]!]!.factors, b = file.seasons[years[i]!]!.factors;
      for (let j = 0; j < a.length; j++) expect(a[j]!.pairs.bat, `${years[i]} ${a[j]!.code}`).toBeLessThanOrEqual(b[j]!.pairs.bat);
    }
  });
});
