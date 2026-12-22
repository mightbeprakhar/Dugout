import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getSeason, getSeasonModel } from '../src/data/all';
import { availableSeasons, getSeasonMeta } from '../src/data/load';
import {
  DRAFT_DEFAULTS, DRAFT_PEAK, DRAFT_YEARS, SQUAD_MAX, SQUAD_MIN, draftId, draftRules, draftSeasons, maxSquad, seasonTitle, versionLabel, withDraftRules,
} from '../src/data/draft';
import { createAuction, estimateRating, simulateUntil } from '../src/engine/auction';
import { RoomCore, type Scheduler } from '../src/room/core';
import { cardFor } from '../src/lib/playerCard';
import { makeFixtures, SIDE_SIZE, simulateSeasons } from '../src/sim/season';

const peak = getSeason(DRAFT_PEAK);
const peakStats = getSeasonModel(DRAFT_PEAK).stats;
const CURRENT = ['CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RR', 'RCB', 'SRH'];

describe('all-time draft: the pool', () => {
  it('has every player with an IPL match in any season, once', () => {
    const inPool = new Set(peak.pool.map(p => p.id));
    expect(inPool.size).toBe(peak.pool.length);
    const missing: string[] = [];
    for (const S of availableSeasons) {
      for (const [id, l] of Object.entries(getSeasonModel(S).stats)) if (l.m > 0 && !inPool.has(id)) missing.push(`${id} (${S})`);
    }
    // and those who played a season but are in none of the next season's lists
    const ends = JSON.parse(readFileSync(join(import.meta.dirname, '../data/season-ends.json'), 'utf8')) as Record<string, Record<string, unknown>>;
    for (const [y, lines] of Object.entries(ends)) for (const id of Object.keys(lines)) if (!inPool.has(id)) missing.push(`${id} (end of ${y})`);
    expect(missing).toEqual([]);
    expect(peak.pool.length).toBeGreaterThan(700);
  });

  it('is for today’s ten franchises, with empty squads and the same purse', () => {
    for (const S of draftSeasons()) {
      const d = getSeason(S);
      expect(d.draft).toBe(true);
      expect(d.teams.map(t => t.id).sort()).toEqual([...CURRENT].sort());
      for (const t of d.teams) {
        expect(t.retained).toEqual([]);
        expect(t.purseLakh).toBe(DRAFT_DEFAULTS.purseLakh);
      }
      expect(d.results).toEqual([]);
      expect(d.rules.rtmCards).toBe(0);
      expect(d.rules.acceleratedRound).toBe(true);
    }
  });

  it('runs like a mega auction: marquee sets first, then capped sets by role, then the rest', () => {
    const order = peak.pool.slice().sort((a, b) => a.lot - b.lot);
    expect(order.map(p => p.lot)).toEqual(order.map((_, i) => i + 1));
    const kind = (set: string) => (set.startsWith('M') ? 0 : set.startsWith('U') ? 2 : 1);
    for (let i = 1; i < order.length; i++) expect(kind(order[i]!.set)).toBeGreaterThanOrEqual(kind(order[i - 1]!.set));
    const marquee = order.filter(p => p.set.startsWith('M'));
    expect(marquee.length).toBe(12);
    // the marquee players are the twelve best by all-time rating
    const best = peak.pool.map(p => estimateRating(peak, p)).sort((a, b) => b - a);
    for (const p of marquee) expect(estimateRating(peak, p)).toBeGreaterThanOrEqual(best[11]!);
  });

  it('sets base prices in tiers by rating: a better player never has a lower base', () => {
    const rows = peak.pool.map(p => ({ r: estimateRating(peak, p), b: p.basePriceLakh })).sort((a, b) => a.r - b.r);
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.b).toBeGreaterThanOrEqual(rows[i - 1]!.b);
    expect(new Set(rows.map(r => r.b))).toEqual(new Set([30, 50, 75, 100, 150, 200]));
    expect(rows.filter(r => r.b === 200).length / rows.length).toBeLessThan(0.08);
  });
});

describe('all-time draft: peak windows', () => {
  it('is three years of T20 cricket, in the IPL or not, or his whole career, and the IPL sheet stays inside it', () => {
    let whole = 0, away = 0;
    for (const p of peak.pool) {
      const v = p.ver!;
      expect(v.asOf).toBeUndefined();
      expect(v.from).toBeGreaterThanOrEqual(2003); // the first T20s
      expect(v.to).toBeLessThanOrEqual(2026);
      expect(v.to).toBeGreaterThanOrEqual(v.from);
      if (v.whole) whole++;
      else expect(v.to - v.from, p.id).toBe(2);
      const st = peakStats[p.id];
      if (!st) continue;
      if (st.m > 0) { expect(st.last, p.id).toBeGreaterThanOrEqual(v.from); expect(st.last, p.id).toBeLessThanOrEqual(v.to); }
      else if (!v.whole) { away++; expect(cardFor(peak, peakStats, p.id).empty, p.id).toContain('rated on his other T20s'); }
    }
    // a peak before or between his IPL seasons counts, but most hold some
    expect(away).toBeGreaterThan(0);
    expect(away / peak.pool.length).toBeLessThan(0.2);
    expect(whole).toBeGreaterThan(100);
    expect(peak.pool.length - whole).toBeGreaterThan(250);
  });

  it('needs a real sample: no single season makes a top rating', () => {
    const rated = peak.pool.map(p => ({ p, r: estimateRating(peak, p) })).sort((a, b) => b.r - a.r);
    const top1 = rated[Math.floor(rated.length * 0.01)]!.r;
    for (const { p, r } of rated) if (p.ver!.whole && p.ver!.from === p.ver!.to) expect(r, `${p.id} (one season)`).toBeLessThan(top1);
    // a short career is shrunk: under two seasons' worth of IPL matches keeps clear of the top 1%
    for (const { p, r } of rated) if (p.ver!.whole && (peakStats[p.id]?.m ?? 0) < 20) expect(r, p.id).toBeLessThan(top1);
  });

  it('rates players who left the IPL after one season on their T20s around it', () => {
    // Sohail Tanvir: purple cap in 2008, never back, but he went on playing for Pakistan
    const tanvir = peak.pool.find(p => p.id === 'sohail-tanvir')!;
    expect(tanvir.ver).toEqual({ from: 2008, to: 2010 });
    expect(peakStats['sohail-tanvir']!.n).toBeGreaterThan(peakStats['sohail-tanvir']!.m);
    expect(peakStats['sohail-tanvir']!.m).toBeGreaterThanOrEqual(10);
    expect(peakStats['sohail-tanvir']!.last).toBe(2008);
    const asOf = getSeasonModel(draftId(2008)).stats['sohail-tanvir']!;
    expect(asOf.w).toBeGreaterThanOrEqual(20);
  });

  it('counts only the window on the card, IPL and T20s', () => {
    // Gayle's best run of three is 2011–2013: the IPL sheet holds those seasons only
    const g = peakStats['chris-gayle']!;
    expect(g.last).toBe(2013);
    expect(g.m).toBeGreaterThan(30);
    expect(g.m).toBeLessThan(50);
    const t20 = JSON.parse(readFileSync(join(import.meta.dirname, '../data/draft/peak/t20.json'), 'utf8')) as Record<string, number[][]>;
    expect(t20['chris-gayle']!.reduce((a, l) => a + l[1]!, 0)).toBe(g.n);
  });

  it('a season out of the IPL does not break a peak; too little cricket for one means the whole career', () => {
    // Scott Styris played 2008–2009, missed 2010 and came back in 2011
    const styris = peak.pool.find(p => p.id === 'scott-styris')!;
    expect(styris.ver).toEqual({ from: 2008, to: 2010 });
    // Mitchell Starc's best years are 2015–17; he played one IPL season in them
    const starc = peak.pool.find(p => p.id === 'mitchell-starc')!;
    expect(starc.ver).toEqual({ from: 2015, to: 2017 });
    expect(peakStats['mitchell-starc']!.last).toBe(2015);
    for (const p of peak.pool) {
      const l = peakStats[p.id];
      if (!l) continue;
      expect(l.pick === true, p.id).toBe(!p.ver!.whole); // the best of several windows is shrunk harder
    }
  });

  it('labels the version on the card', () => {
    expect(versionLabel({ from: 2016, to: 2018 })).toBe('Peak: 2016–2018');
    expect(versionLabel({ from: 2008, to: 2008 })).toBe('Peak: 2008');
    expect(versionLabel({ from: 2013, to: 2013, asOf: true })).toBe('As of 2013');
    expect(versionLabel({ from: 2008, to: 2008, whole: true })).toBe('Career: 2008');
    const gayle = cardFor(peak, peakStats, 'chris-gayle');
    expect(gayle.ver?.label).toBe('Peak: 2011–2013');
    expect(gayle.record).not.toBeNull();
    expect(seasonTitle(DRAFT_PEAK)).toBe('All-time draft');
    expect(seasonTitle(draftId(2013))).toBe('All-time draft · 2013');
    expect(seasonTitle(2024)).toBe('IPL 2024');
  });
});

describe('all-time draft: as of a year', () => {
  it('has only the players in the IPL that year, with that season’s numbers', () => {
    for (const y of DRAFT_YEARS) {
      const d = getSeason(draftId(y));
      const st = getSeasonModel(draftId(y)).stats;
      for (const p of d.pool) {
        expect(p.ver).toMatchObject({ from: y, to: y, asOf: true });
        const l = st[p.id];
        if (l && l.m > 0) expect(l.last).toBeLessThanOrEqual(y);
      }
      // most of the season's players played that season
      const played = d.pool.filter(p => st[p.id]?.last === y).length;
      expect(played / d.pool.length).toBeGreaterThan(0.7);
    }
  });

  it('leaves out players from later eras', () => {
    const in2013 = new Set(getSeason(draftId(2013)).pool.map(p => p.id));
    expect(in2013.has('chris-gayle')).toBe(true);
    expect(in2013.has('vaibhav-suryavanshi')).toBe(false);
    expect(in2013.has('jasprit-bumrah')).toBe(true); // his first season
    const gayle = getSeason(draftId(2013)).pool.find(p => p.id === 'chris-gayle')!;
    expect(versionLabel(gayle.ver!)).toBe('As of 2013');
  });

  it('caps the squad so every franchise can fill it from a small pool', () => {
    for (const y of DRAFT_YEARS) {
      const meta = getSeasonMeta(draftId(y));
      const most = maxSquad(meta.pool, meta.teams.length);
      expect(most).toBeGreaterThanOrEqual(SQUAD_MIN);
      expect(most * meta.teams.length).toBeLessThanOrEqual(meta.pool);
      expect(draftRules({ squad: 25 }, meta.pool, meta.teams.length).squad).toBe(most);
    }
  });
});

describe('all-time draft: host rules', () => {
  it('clamps and fixes up what the host asks for', () => {
    const r = draftRules({ squad: 40, overseas: 30, overseasXI: 9, purseLakh: 123 }, 694, 10);
    expect(r.squad).toBe(SQUAD_MAX);
    expect(r.overseas).toBeLessThanOrEqual(r.squad);
    expect(r.overseasXI).toBeLessThanOrEqual(Math.min(11, r.overseas));
    expect(r.purseLakh).toBe(6000); // the smallest purse on offer
    expect(draftRules(undefined, 694, 10)).toEqual(DRAFT_DEFAULTS);
  });

  it('applies the rules to the season, once per set of rules', () => {
    const d = withDraftRules(peak, { squad: 20, overseas: 6, overseasXI: 3, purseLakh: 12000 });
    expect(d.rules.squadMax).toBe(20);
    expect(d.rules.squadMin).toBe(20);
    expect(d.rules.overseasMax).toBe(6);
    expect(d.rules.overseasInXIMax).toBe(3);
    expect(d.teams.every(t => t.purseLakh === 12000)).toBe(true);
    expect(withDraftRules(peak, { squad: 20, overseas: 6, overseasXI: 3, purseLakh: 12000 })).toBe(d);
    // a real season is left alone
    const real = getSeason(2024);
    expect(withDraftRules(real, { squad: 20 })).toBe(real);
  });
});

describe('all-time draft: purse', () => {
  // the same measure as npm run sim:draft, over a few runs
  const run = (data: ReturnType<typeof getSeason>, seeds: number) => {
    const top30 = new Set(data.pool.map(p => ({ id: p.id, r: estimateRating(data, p) })).sort((a, b) => b.r - a.r).slice(0, 30).map(x => x.id));
    let spend = 0, unfilled = 0, worst = 0;
    for (let seed = 0; seed < seeds; seed++) {
      const s = createAuction(data, { realism: 0, humans: [] }, `draft-test-${seed}`);
      simulateUntil(data, s, () => false);
      for (const t of Object.values(s.teams)) {
        spend += (t.startPurseLakh - t.purseLakh) / t.startPurseLakh;
        if (t.squad.length < data.rules.squadMax) unfilled++;
        worst = Math.max(worst, t.squad.filter(p => top30.has(p.playerId)).length);
        expect(t.purseLakh).toBeGreaterThanOrEqual(0);
        expect(t.squad.filter(p => p.overseas).length).toBeLessThanOrEqual(data.rules.overseasMax);
      }
    }
    return { spend: spend / (seeds * data.teams.length), unfilled, worst };
  };

  it('at the default purse, the AI fills every squad, spends 85–98% and spreads the stars', () => {
    const r = run(withDraftRules(peak, DRAFT_DEFAULTS), 3);
    expect(r.unfilled).toBe(0);
    expect(r.spend).toBeGreaterThan(0.85);
    expect(r.spend).toBeLessThan(0.98);
    expect(r.worst).toBeLessThanOrEqual(4);
  }, 60_000);

  it('fills every squad in the smallest pool at its largest squad', () => {
    const y = DRAFT_YEARS.reduce((a, b) => (getSeasonMeta(draftId(b)).pool < getSeasonMeta(draftId(a)).pool ? b : a));
    const base = getSeason(draftId(y));
    const data = withDraftRules(base, draftRules({ squad: SQUAD_MAX }, base.pool.length, base.teams.length));
    expect(run(data, 2).unfilled).toBe(0);
  }, 60_000);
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

describe('all-time draft: room flow', () => {
  const room = () => {
    const clock = fakeClock();
    let r = 0;
    const random = () => { r = (r * 9301 + 49297) % 233280; return r / 233280; };
    return { core: new RoomCore({ id: 'draft', scheduler: clock.sched, random, seed: 11 }), clock };
  };

  it('takes the draft and its rules in the lobby, and drops them for a real season', () => {
    const { core } = room();
    core.connect('a', 'Asha');
    expect(core.handle('a', { t: 'settings', settings: { season: DRAFT_PEAK } })).toBeNull();
    expect(core.settings.draft).toEqual(DRAFT_DEFAULTS);
    core.handle('a', { t: 'settings', settings: { draft: { ...DRAFT_DEFAULTS, squad: 40, purseLakh: 15000 } } });
    expect(core.settings.draft).toMatchObject({ squad: SQUAD_MAX, purseLakh: 15000 });
    // an "as of" year with a smaller pool brings the squad down to what it can fill
    core.handle('a', { t: 'settings', settings: { season: draftId(2009) } });
    expect(core.settings.draft!.squad).toBe(maxSquad(getSeasonMeta(draftId(2009)).pool, 10));
    core.handle('a', { t: 'settings', settings: { season: 2024 } });
    expect(core.settings.draft).toBeUndefined();
  });

  it('plays a whole draft with two humans, then votes', () => {
    const { core, clock } = room();
    core.connect('a', 'Asha');
    core.connect('b', 'Ben');
    core.handle('a', { t: 'settings', settings: { season: DRAFT_PEAK, speed: 'turbo', draft: { ...DRAFT_DEFAULTS, squad: 16, overseas: 6, overseasXI: 3, purseLakh: 12000 } } });
    core.handle('a', { t: 'claim', team: 'MI' });
    core.handle('b', { t: 'claim', team: 'RCB' });
    expect(core.handle('a', { t: 'start' })).toBeNull();
    expect(core.stage).toBe('bidding'); // no retention round
    expect(core.handle('a', { t: 'settings', settings: { draft: { ...DRAFT_DEFAULTS, squad: 20 } } })).toMatch(/before the auction starts/);
    const first = peak.pool.find(p => p.id === core.state!.lot!.playerId)!;
    expect(first.set).toBe('M1');
    expect(core.state!.teams.MI!.purseLakh).toBe(12000);
    clock.advance(12 * 60 * 60 * 1000);
    expect(core.stage).toBe('results');
    for (const t of Object.values(core.state!.teams)) {
      expect(t.squad.length).toBeLessThanOrEqual(16);
      expect(t.squad.filter(p => p.overseas).length).toBeLessThanOrEqual(6);
      if (!t.human) expect(t.squad.length).toBe(16);
    }
    expect(core.handle('a', { t: 'vote', team: 'RCB' })).toBeNull();
    expect(core.votes.a).toBe('RCB');
  }, 120_000);
});

describe('all-time draft: the season after', () => {
  const model = getSeasonModel(DRAFT_PEAK);

  it('plays a 14-game league and playoffs with today’s rules', () => {
    expect(model.impactPlayer).toBe(true);
    const fixtures = makeFixtures(model, CURRENT);
    expect(fixtures.length).toBe(70);
    for (const t of CURRENT) expect(fixtures.filter(f => f.home === t || f.away === t).length).toBe(14);
    // the 2026 run environment at every ground, and neutral grounds (no home team)
    const shift = getSeasonModel(2026).venues[0]!.shift;
    expect(shift).toBeTypeOf('number');
    for (const v of model.venues) { expect(v.shift).toBe(shift); expect(v.home).toBe(''); }
    // the same for every "as of" year: only the players change
    for (const v of getSeasonModel(draftId(2008)).venues) expect(v.shift).toBe(shift);
  });

  it('tops up a squad too short to field a side, and keeps the stand-ins off the leaderboards', () => {
    const data = withDraftRules(peak, DRAFT_DEFAULTS);
    const s = createAuction(data, { realism: 0, humans: ['CSK'] }, 'short');
    s.teams.CSK!.human = false; // let the AI buy for everyone else, then empty one squad
    simulateUntil(data, s, () => false);
    s.teams.CSK!.squad = s.teams.CSK!.squad.slice(0, 2);
    const out = simulateSeasons({ season: DRAFT_PEAK, teams: Object.values(s.teams).map(t => ({ id: t.id, squad: t.squad })), overseasXI: 4 }, model, 'short', 30);
    expect(out.teams.find(t => t.id === 'CSK')!.title).toBeLessThan(0.2);
    expect(out.players.some(p => p.id.startsWith('stand-in:'))).toBe(false);
    expect(out.avgFirstInnings).toBeGreaterThan(150);
    expect(SIDE_SIZE).toBe(12);
    // an empty squad still plays
    s.teams.MI!.squad = [];
    expect(() => simulateSeasons({ season: DRAFT_PEAK, teams: Object.values(s.teams).map(t => ({ id: t.id, squad: t.squad })) }, model, 'empty', 5)).not.toThrow();
  }, 60_000);
});
