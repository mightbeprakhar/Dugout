import { describe, expect, it } from 'vitest';
import '../src/data/all';
import { getSeason } from '../src/data/load';
import { aiRetention, applyRetentions, checkRetention, choosable, hasRetentionRound, pickCosts, realKeep, realRetentions, squadOf } from '../src/engine/retention';
import { createAuction, simulateUntil } from '../src/engine/auction';
import { next, seedFrom } from '../src/engine/rng';
import { RoomCore, type Scheduler } from '../src/room/core';
import { RETENTION_MS } from '../src/room/protocol';
import type { SeasonData, SquadPlayer, TeamId } from '../src/engine/types';

function fakeClock() {
  let now = 0;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const sched: Scheduler = {
    now: () => now,
    set: (fn, ms) => { const id = nextId++; timers.push({ at: now + ms, fn, id }); return id; },
    clear: h => { timers = timers.filter(t => t.id !== h); },
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const t = timers.filter(x => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!t) break;
      timers = timers.filter(x => x !== t);
      now = t.at;
      t.fn();
    }
    now = end;
  };
  return { sched, advance };
}

const rng = (seed: string) => { const s = { rngState: seedFrom(seed) }; return () => next(s); };
const players = (d: SeasonData, team: TeamId) => squadOf(d, team)!.players;
const capped = (d: SeasonData, team: TeamId, f: (p: SquadPlayer) => boolean = () => true) => players(d, team).filter(p => choosable(p) && p.status === 'capped' && f(p));

describe('retention data', () => {
  it('has a round for every season but 2008, and the real choices give the real purse and RTM cards', () => {
    expect(hasRetentionRound(getSeason(2008))).toBe(false);
    for (let y = 2009; y <= 2027; y++) {
      const d = getSeason(y);
      expect(hasRetentionRound(d)).toBe(true);
      for (const t of d.teams) {
        if (!squadOf(d, t.id)) continue;
        const c = checkRetention(d, t.id, realKeep(d, t.id));
        expect(c.real).toBe(true);
        expect(c.errors).toEqual([]);
        expect(c.purseLakh).toBe(t.purseLakh);
        expect(c.rtmCards).toBe(d.rules.rtm ? t.rtmCards ?? 0 : 0);
      }
      // the real choices leave the season exactly as it was
      expect(applyRetentions(d, realRetentions(d)).pool).toEqual(d.pool);
    }
  });

  it('stores each mega season’s rules from its sources', () => {
    expect(getSeason(2025).retention!.rules).toMatchObject({ kind: 'mega', capLakh: 12000, maxRetain: 6, maxCapped: 5, maxUncapped: 2, uncappedLakh: 400 });
    expect(getSeason(2025).retention!.rules.slabs!.any).toEqual([1800, 1400, 1100, 1800, 1400]);
    expect(getSeason(2022).retention!.rules.slabs![4]).toEqual([1600, 1200, 800, 600]);
    expect(getSeason(2018).retention!.rules.slabs![2]).toEqual([1250, 850]);
    expect(getSeason(2014).retention!.rules.capLakh).toBe(6000);
    expect(getSeason(2027).retention!.rules.kind).toBe('mini');
  });
});

describe('purse maths', () => {
  it('mini: kept players cost their contract salary, off the cap', () => {
    const d = getSeason(2027);
    const sq = squadOf(d, 'CSK')!;
    expect(checkRetention(d, 'CSK', []).purseLakh).toBe(sq.capLakh);
    const two = sq.players.filter(choosable).slice(0, 2);
    const c = checkRetention(d, 'CSK', two.map(p => p.id));
    expect(c.purseLakh).toBe(sq.capLakh - two[0]!.salaryLakh - two[1]!.salaryLakh);
    expect(c.slotsLeft).toBe(d.rules.squadMax - 2);
    expect(c.overseasLeft).toBe(d.rules.overseasMax - two.filter(p => p.overseas).length);
  });

  it('mini: refuses going over the cap or leaving too little to fill the squad', () => {
    // LSG released ₹27.85 Cr of contracts before 2026 and went in with ₹22.95 Cr: keeping everyone is over the cap
    const d = getSeason(2026);
    const c = checkRetention(d, 'LSG', players(d, 'LSG').filter(p => p.real === 'kept' || p.real === 'released').map(p => p.id));
    expect(c.purseLakh).toBe(2295 - 2785);
    expect(c.errors).toContain('Over the cap by ₹4.9 Cr');
    // RR had 26 players they could keep before 2027: one more than a squad may hold
    const r = getSeason(2027);
    expect(checkRetention(r, 'RR', players(r, 'RR').filter(choosable).map(p => p.id)).errors).toContain('Squad is over 25');
    // a few kept players and little purse left: not enough to fill the squad at the minimum price
    const one = players(d, 'MI').filter(choosable).sort((a, b) => b.salaryLakh - a.salaryLakh).slice(0, 1).map(p => p.id);
    const tiny = { ...d, retention: { ...d.retention!, teams: { ...d.retention!.teams, MI: { ...squadOf(d, 'MI')!, capLakh: checkRetention(d, 'MI', one).spentLakh + 100 } } } };
    expect(checkRetention(tiny, 'MI', one).errors[0]).toMatch(/to reach 18 players/);
  });

  it('mega 2025: capped picks cost 18 / 14 / 11 / 18 / 14 Cr in pick order, uncapped 4 Cr', () => {
    const d = getSeason(2025);
    // players who were not really retained, so the slab applies
    const cs = capped(d, 'PBKS', p => p.real !== 'kept').slice(0, 5).map(p => p.id);
    expect(pickCosts(d, 'PBKS', cs)).toEqual([1800, 1400, 1100, 1800, 1400]);
    expect(pickCosts(d, 'PBKS', cs.slice().reverse())).toEqual([1800, 1400, 1100, 1800, 1400]);
    const un = players(d, 'PBKS').find(p => choosable(p) && p.status === 'uncapped' && p.real !== 'kept')!;
    expect(pickCosts(d, 'PBKS', [un.id, cs[0]!])).toEqual([400, 1800]);
  });

  it('mega 2022: the slab list goes by how many capped players are retained', () => {
    const d = getSeason(2022);
    const cs = capped(d, 'RCB', p => p.real !== 'kept').slice(0, 4).map(p => p.id);
    expect(pickCosts(d, 'RCB', cs.slice(0, 1))).toEqual([1400]);
    expect(pickCosts(d, 'RCB', cs.slice(0, 2))).toEqual([1400, 1000]);
    expect(pickCosts(d, 'RCB', cs.slice(0, 3))).toEqual([1500, 1100, 700]);
    const un = players(d, 'RCB').find(p => choosable(p) && p.status === 'uncapped' && p.real !== 'kept')!;
    expect(pickCosts(d, 'RCB', [...cs.slice(0, 2), un.id])).toEqual([1400, 1000, 400]);
  });

  it('mega 2018: the slab list goes by how many are retained, a pricier real retention costs his price', () => {
    const d = getSeason(2018);
    const cs = capped(d, 'KKR', p => p.real !== 'kept').slice(0, 3).map(p => p.id);
    expect(pickCosts(d, 'KKR', cs)).toEqual([1500, 1100, 700]);
    expect(pickCosts(d, 'KKR', cs.slice(0, 2))).toEqual([1250, 850]);
    const kohli = players(d, 'RCB').find(p => p.id === 'virat-kohli')!;
    expect(pickCosts(d, 'RCB', [kohli.id])).toEqual([1700]);
  });
});

describe('limits and RTM cards', () => {
  it('2025: at most five capped, and unused retentions become RTM cards', () => {
    const d = getSeason(2025);
    const six = capped(d, 'MI').slice(0, 6).map(p => p.id);
    expect(checkRetention(d, 'MI', six).errors).toContain('At most 5 capped players');
    const two = capped(d, 'MI', p => p.real !== 'kept').slice(0, 2).map(p => p.id);
    expect(checkRetention(d, 'MI', two).rtmCards).toBe(4);
    expect(checkRetention(d, 'MI', []).rtmCards).toBe(6);
    const five = capped(d, 'MI').slice(0, 5).map(p => p.id);
    const c5 = checkRetention(d, 'MI', five);
    if (!c5.real) expect(c5).toMatchObject({ rtmCards: 1, rtmUncappedOnly: true });
  });

  it('2018: three retentions at most, RTM cards up to five in all', () => {
    const d = getSeason(2018);
    expect(checkRetention(d, 'KXIP', []).rtmCards).toBe(3);
    const cs = capped(d, 'KXIP', p => p.real !== 'kept' && !p.overseas).slice(0, 4).map(p => p.id);
    expect(checkRetention(d, 'KXIP', cs.slice(0, 3)).rtmCards).toBe(2);
    expect(checkRetention(d, 'KXIP', cs).errors).toContain('Retain at most 3');
  });

  it('2022: at most two overseas, no RTM', () => {
    const d = getSeason(2022);
    const os = players(d, 'MI').filter(p => choosable(p) && p.overseas).slice(0, 3).map(p => p.id);
    const c = checkRetention(d, 'MI', os);
    expect(c.errors).toContain('At most 2 overseas');
    expect(c.rtmCards).toBe(0);
  });

  it('2014: one RTM card for three or more retained, three for none', () => {
    const d = getSeason(2014);
    expect(checkRetention(d, 'DD', []).rtmCards).toBe(3);
    const three = capped(d, 'DD').slice(0, 3).map(p => p.id);
    expect(checkRetention(d, 'DD', three).rtmCards).toBe(1);
  });

  it('cannot keep a player traded away or not in the auction', () => {
    const d = getSeason(2027);
    for (const t of d.teams) {
      const gone = players(d, t.id).find(p => !choosable(p));
      if (gone) { expect(checkRetention(d, t.id, [gone.id]).errors[0]).toMatch(/not yours/); return; }
    }
  });
});

describe('the pool after retentions', () => {
  it('releasing a real retention puts him in the pool in a set for his role, with a base price and RTM link', () => {
    const d = getSeason(2025);
    const star = realKeep(d, 'CSK')[0]!;
    const keep = realKeep(d, 'CSK').slice(1);
    const after = applyRetentions(d, { CSK: keep });
    const p = after.pool.find(x => x.id === star)!;
    expect(p).toBeTruthy();
    expect(p.prevTeam).toBe('CSK');
    expect(p.basePriceLakh).toBeGreaterThanOrEqual(d.rules.minPlayerPriceLakh);
    expect(after.pool.some(x => x.set === p.set && x.id !== p.id && x.role === p.role)).toBe(true);
    expect(after.fresh).toContain(star);
    expect(after.teams.find(t => t.id === 'CSK')!.retained.map(r => r.id)).toEqual(keep);
    // lots stay 1..n in order
    expect(after.pool.map(x => x.lot)).toEqual(after.pool.map((_, i) => i + 1));
  });

  it('keeping a player who was really released takes him out of the pool and the results', () => {
    const d = getSeason(2027);
    const team = d.teams.find(t => players(d, t.id).some(p => p.real === 'released' && d.results.some(r => r.playerId === p.id && r.team !== t.id)))!.id;
    const rel = players(d, team).find(p => p.real === 'released' && d.results.some(r => r.playerId === p.id && r.team !== team))!;
    const after = applyRetentions(d, { [team]: [...realKeep(d, team), rel.id] });
    expect(after.pool.some(x => x.id === rel.id)).toBe(false);
    expect(after.results.some(r => r.playerId === rel.id)).toBe(false);
    const buyer = d.results.find(r => r.playerId === rel.id)!.team;
    expect(after.realGone).toContainEqual({ team: buyer, role: rel.role });
    expect(after.teams.find(t => t.id === team)!.purseLakh).toBe(d.teams.find(t => t.id === team)!.purseLakh - rel.salaryLakh);
  });

  it('an auction runs to the end on the new pool', () => {
    const d = getSeason(2025);
    const ret = { ...realRetentions(d), CSK: [], RCB: capped(d, 'RCB', p => p.real !== 'kept').slice(0, 3).map(p => p.id) };
    const s = createAuction(d, { realism: 0.8, humans: [] }, 'pool', ret);
    expect(s.retentions).toEqual(ret);
    expect(s.teams.CSK!.purseLakh).toBe(squadOf(d, 'CSK')!.capLakh);
    expect(s.teams.CSK!.rtmLeft).toBe(6);
    simulateUntil(applyRetentions(d, ret), s, () => false);
    expect(s.phase).toBe('finished');
  });
});

describe('AI retentions', () => {
  it('keeps its real players from realism 0.5 up', () => {
    const d = getSeason(2027);
    for (const t of d.teams) expect(aiRetention(d, t.id, 0.5, rng('x'))).toEqual(realKeep(d, t.id));
  });

  it('below that, chooses on value within the rules, the same way for the same seed', () => {
    for (const y of [2025, 2027]) {
      const d = getSeason(y);
      for (const t of d.teams) {
        const a = aiRetention(d, t.id, 0.2, rng(`s${t.id}`));
        expect(a).toEqual(aiRetention(d, t.id, 0.2, rng(`s${t.id}`)));
        expect(checkRetention(d, t.id, a).errors).toEqual([]);
      }
    }
  });
});

describe('retention round in a room', () => {
  const setup = (season: number, opts: { local?: boolean } = {}, teams: [TeamId, TeamId] = ['CSK', 'MI']) => {
    const clock = fakeClock();
    const core = new RoomCore({ id: 'ret', scheduler: clock.sched, random: () => 0.5, seed: 11, ...opts });
    core.connect('a', 'Asha');
    core.connect('b', 'Ben');
    core.handle('a', { t: 'settings', settings: { season, realism: 0.2 } });
    core.handle('a', { t: 'claim', team: teams[0] });
    core.handle('b', { t: 'claim', team: teams[1] });
    expect(core.handle('a', { t: 'start' })).toBeNull();
    return { core, clock };
  };

  it('starts with each franchise’s real choices as its draft, and keeps drafts private', () => {
    const { core } = setup(2027);
    expect(core.stage).toBe('retention');
    const va = core.view(false, 'a');
    expect(Object.keys(va.retention!.drafts)).toEqual(['CSK']);
    expect(va.retention!.drafts.CSK).toEqual(realKeep(getSeason(2027), 'CSK'));
    expect(Object.keys(core.view(false, 'b').retention!.drafts)).toEqual(['MI']);
    expect(core.view(false).retention!.drafts).toEqual({});
    expect(va.clock!.totalMs).toBe(RETENTION_MS);
  });

  it('validates drafts and locks on the server', () => {
    const { core } = setup(2027, {}, ['CSK', 'RR']);
    const d = getSeason(2027);
    expect(core.handle('a', { t: 'retain', team: 'RR', keep: [] })).toMatch(/not your franchise/);
    expect(core.handle('a', { t: 'retain', team: 'CSK', keep: ['nobody-at-all'] })).toMatch(/not yours/);
    const all = players(d, 'RR').filter(choosable).map(p => p.id);
    expect(core.handle('b', { t: 'retain', team: 'RR', keep: all })).toBeNull();
    expect(core.handle('b', { t: 'lock', team: 'RR', on: true })).toBe('Squad is over 25');
    expect(core.stage).toBe('retention');
    const all2 = players(d, 'CSK').filter(choosable).map(p => p.id);
    expect(core.handle('a', { t: 'retain', team: 'CSK', keep: [] })).toBeNull();
    expect(core.handle('a', { t: 'lock', team: 'CSK', on: true })).toBeNull();
    expect(core.handle('a', { t: 'retain', team: 'CSK', keep: [all2[0]!] })).toMatch(/Unlock/);
  });

  it('when time runs out, anyone not locked keeps their real retentions, then the reveal, then lot 1', () => {
    const { core, clock } = setup(2027);
    const d = getSeason(2027);
    core.handle('a', { t: 'retain', team: 'CSK', keep: [] });
    core.handle('a', { t: 'lock', team: 'CSK', on: true });
    core.handle('b', { t: 'retain', team: 'MI', keep: [] }); // not locked
    expect(core.handle('b', { t: 'retentionClock', addMs: 60_000 })).toMatch(/host/);
    core.handle('a', { t: 'retentionClock', addMs: 60_000 });
    clock.advance(RETENTION_MS + 1000);
    expect(core.stage).toBe('retention');
    clock.advance(60_000);
    expect(core.stage).toBe('reveal');
    const final = core.view(false, 'b').retention!.final!;
    expect(final.CSK).toEqual([]);
    expect(final.MI).toEqual(realKeep(d, 'MI'));
    expect(Object.keys(final).length).toBe(d.teams.length);
    expect(core.handle('b', { t: 'begin' })).toMatch(/host/);
    expect(core.handle('a', { t: 'begin' })).toBeNull();
    expect(core.stage).toBe('bidding');
    expect(core.state!.retentions).toEqual(final);
    expect(core.state!.teams.CSK!.purseLakh).toBe(squadOf(d, 'CSK')!.capLakh);
    expect(core.data.pool.length).toBeGreaterThan(d.pool.length);
  });

  it('ends early once everyone locks in, and a mega auction gives RTM cards for unused retentions', () => {
    const { core } = setup(2025);
    core.handle('a', { t: 'retain', team: 'CSK', keep: [] });
    core.handle('a', { t: 'lock', team: 'CSK', on: true });
    expect(core.stage).toBe('retention');
    core.handle('b', { t: 'lock', team: 'MI', on: true });
    expect(core.stage).toBe('reveal');
    core.handle('a', { t: 'begin' });
    expect(core.state!.teams.CSK!.rtmLeft).toBe(6);
  });

  it('is repeatable: the same seed gives the same AI choices and the same auction', () => {
    const run = () => {
      const { core } = setup(2027);
      core.handle('a', { t: 'retentionClock', end: true });
      return core.view(false).retention!.final;
    };
    expect(run()).toEqual(run());
  });

  it('survives a snapshot mid-round', () => {
    const { core } = setup(2027);
    core.handle('a', { t: 'retain', team: 'CSK', keep: [] });
    const snap = JSON.parse(JSON.stringify(core.snapshot()));
    const clock = fakeClock();
    const again = new RoomCore({ id: 'ret', scheduler: clock.sched });
    again.restore(snap);
    expect(again.stage).toBe('retention');
    expect(again.view(false, 'a').retention!.drafts.CSK).toEqual([]);
    clock.advance(RETENTION_MS + 1);
    expect(again.stage).toBe('reveal');
  });

  it('a shared screen has no clock and sees every human franchise’s draft', () => {
    const { core } = setup(2027, { local: true });
    const v = core.view(false);
    expect(v.clock).toBeNull();
    expect(Object.keys(v.retention!.drafts).sort()).toEqual(['CSK', 'MI']);
  });

  it('skips the round with real retentions, or in 2008', () => {
    const clock = fakeClock();
    const core = new RoomCore({ id: 'r', scheduler: clock.sched, seed: 1 });
    core.connect('a', 'Asha');
    core.handle('a', { t: 'settings', settings: { season: 2008 } });
    core.handle('a', { t: 'claim', team: 'CSK' });
    core.handle('a', { t: 'start' });
    expect(core.stage).toBe('bidding');
  });
});
