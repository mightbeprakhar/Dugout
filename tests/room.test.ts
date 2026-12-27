import { describe, expect, it } from 'vitest';
import { RoomCore, type Scheduler } from '../src/room/core';
import { AWAY_MS, HAMMER_MS, QUICK_REVEAL_MS } from '../src/room/protocol';
import { nextBidLakh } from '../src/engine/auction';
import { getSeason } from '../src/data/all';
import { blockFor } from '../src/lib/bidding';
const data = getSeason(2027);

/** A virtual clock so timer-driven flow runs instantly and deterministically. */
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
  return { sched, advance, get now() { return now; } };
}

function room(opts: { local?: boolean } = {}) {
  const clock = fakeClock();
  let r = 0;
  const random = () => { r = (r * 9301 + 49297) % 233280; return r / 233280; };
  const core = new RoomCore({ id: 'test', scheduler: clock.sched, random, seed: 7, ...opts });
  // These tests are about the auction itself: real retentions, straight to lot 1.
  core.updateSettingsDirect({ retentions: 'real' });
  return { core, clock };
}

describe('room flow', () => {
  it('needs a franchise before starting, and only the host can start', () => {
    const { core } = room();
    core.connect('a', 'Asha');
    core.connect('b', 'Ben');
    expect(core.handle('a', { t: 'start' })).toMatch(/Pick a franchise/);
    expect(core.handle('b', { t: 'claim', team: 'MI' })).toBeNull();
    expect(core.handle('a', { t: 'claim', team: 'MI' })).toMatch(/Ben already has MI/);
    expect(core.handle('b', { t: 'start' })).toMatch(/Only the host/);
    expect(core.handle('a', { t: 'start' })).toBeNull();
    expect(core.stage).toBe('bidding');
    expect(core.state!.teams.MI!.human).toBe(true);
  });

  it('lets a human win a lot when the hammer falls', () => {
    const { core, clock } = room();
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'KKR' });
    core.handle('a', { t: 'start' });
    core.state!.lot!.aiLimits = {}; // no AI interest
    const amount = nextBidLakh(data, core.state!);
    expect(core.handle('a', { t: 'bid', team: 'KKR', amountLakh: amount })).toBeNull();
    clock.advance(HAMMER_MS.normal + 10);
    expect(core.stage).toBe('hammer');
    expect(core.event?.kind).toBe('sold');
    const pid = core.state!.lot!.playerId;
    expect(core.state!.sold[pid]?.team).toBe('KKR');
  });

  it('refuses a stale bid amount so a double press does not bid twice', () => {
    const { core } = room();
    core.connect('a', 'Asha');
    core.connect('b', 'Ben');
    core.handle('a', { t: 'claim', team: 'KKR' });
    core.handle('b', { t: 'claim', team: 'CSK' });
    core.handle('a', { t: 'start' });
    const amount = nextBidLakh(data, core.state!);
    expect(core.handle('a', { t: 'bid', team: 'KKR', amountLakh: amount })).toBeNull();
    expect(core.handle('b', { t: 'bid', team: 'CSK', amountLakh: amount })).toMatch(/got there first/);
    expect(core.handle('a', { t: 'bid', team: 'CSK', amountLakh: amount })).toMatch(/not your franchise/);
  });

  it('settles the lot at once when every human passes', () => {
    const { core } = room();
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'RR' });
    core.handle('a', { t: 'start' });
    const lotBefore = core.state!.lot!.playerId;
    core.handle('a', { t: 'pass', team: 'RR' });
    expect(core.stage).toBe('hammer');
    expect(core.state!.lot!.playerId).toBe(lotBefore);
    expect(core.state!.lot!.status).not.toBe('open');
  });

  it('plays a whole auction on the clock with an idle human, then votes', () => {
    const { core, clock } = room();
    core.connect('a', 'Asha');
    core.connect('b', 'Ben');
    core.handle('a', { t: 'claim', team: 'GT' });
    core.handle('b', { t: 'claim', team: 'DC' });
    core.handle('a', { t: 'settings', settings: { speed: 'turbo' } });
    core.handle('a', { t: 'start' });
    clock.advance(60 * 60 * 1000);
    expect(core.stage).toBe('results');
    expect(core.handle('a', { t: 'vote', team: 'GT' })).toMatch(/own squad/);
    expect(core.handle('a', { t: 'vote', team: 'DC' })).toBeNull();
    expect(core.votes.a).toBe('DC');
  });

  it('skips the rest of a set and stops on the next set', () => {
    const { core } = room();
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'SRH' });
    core.handle('a', { t: 'start' });
    const set = data.pool.find(p => p.id === core.state!.lot!.playerId)!.set;
    core.handle('a', { t: 'sim', until: 'set' });
    expect(core.stage).toBe('bidding');
    const now = data.pool.find(p => p.id === core.state!.lot!.playerId)!.set;
    expect(now).not.toBe(set);
    expect(core.event?.kind).toBe('sim');
  });

  it('pauses and resumes with the time that was left', () => {
    const { core, clock } = room();
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'PBKS' });
    core.handle('a', { t: 'start' });
    core.state!.lot!.aiLimits = {};
    clock.advance(2000);
    core.handle('a', { t: 'pause' });
    clock.advance(60_000);
    expect(core.stage).toBe('paused');
    core.handle('a', { t: 'resume' });
    expect(core.view(false).clock!.remainingMs).toBe(3000);
  });

  it('hands host to someone else when the host has been gone for a minute, and the room carries on', () => {
    const { core, clock } = room();
    core.connect('a', 'Asha');
    core.connect('b', 'Ben');
    core.handle('a', { t: 'claim', team: 'LSG' });
    core.handle('b', { t: 'claim', team: 'RCB' });
    core.handle('a', { t: 'start' });
    core.disconnect('a');
    expect(core.hostId).toBe('a'); // a refresh or a dropped connection doesn't cost them the room
    clock.advance(AWAY_MS);
    expect(core.hostId).toBe('b');
    expect(core.handle('b', { t: 'pause' })).toBeNull();
  });

  it('hides AI limits and market values from the public view', () => {
    const { core } = room();
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'MI' });
    core.handle('a', { t: 'start' });
    const json = JSON.stringify(core.view(true));
    expect(json).not.toContain('aiLimits');
    expect(json).not.toContain('valueLakh');
    expect(json).not.toContain('rngState');
  });

  it('restores a snapshot paused on the same lot', () => {
    const { core } = room();
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'MI' });
    core.handle('a', { t: 'start' });
    core.handle('a', { t: 'sim', until: 'set' });
    const snap = JSON.parse(JSON.stringify(core.snapshot()));
    const { core: copy } = room();
    copy.restore(snap);
    expect(copy.stage).toBe('paused');
    expect(copy.state!.lot!.playerId).toBe(core.state!.lot!.playerId);
    copy.connect('a', 'Asha');
    expect(copy.handle('a', { t: 'resume' })).toBeNull();
    expect(copy.stage).toBe('bidding');
  });
});

describe('auto-pass', () => {
  /** An online room where Asha holds MI, at the first lot. MI's squad holds `have` players of that lot's role. */
  function online(have: number) {
    const { core, clock } = room();
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'MI' });
    core.handle('a', { t: 'start' });
    const s = core.state!;
    const role = data.pool.find(p => p.id === s.lot!.playerId)!.role;
    s.teams.MI!.squad = Array.from({ length: have }, (_, i) => ({ playerId: `x${i}`, name: `X${i}`, role, overseas: false, rating: 60, priceLakh: null }));
    return { core, clock, s, me: () => core.members.find(m => m.id === 'a')! };
  }
  const settle = (core: RoomCore, clock: ReturnType<typeof fakeClock>) => {
    for (let i = 0; i < 400 && core.stage !== 'bidding'; i++) clock.advance(100);
  };

  it('passes on a role the team already has enough of, so the lot settles at once', () => {
    const { core } = online(5);
    expect(core.handle('a', { t: 'autopass', team: 'MI', on: true })).toBeNull();
    expect(core.stage).not.toBe('bidding');
    expect(core.view(false).members[0]!.autoPass).toBe('on');
  });

  it('stays in when the team still needs that role, or the player is starred', () => {
    const needs = online(0);
    needs.core.handle('a', { t: 'autopass', team: 'MI', on: true });
    expect(needs.core.stage).toBe('bidding');
    expect(needs.core.passed.has('MI')).toBe(false);

    const starred = online(5);
    starred.core.handle('a', { t: 'stars', ids: [starred.s.lot!.playerId] });
    starred.core.handle('a', { t: 'autopass', team: 'MI', on: true });
    expect(starred.core.stage).toBe('bidding');
    expect(starred.core.passed.has('MI')).toBe(false);
  });

  it('puts a player who sits through 3 full-timer lots on auto-pass, until they act again', () => {
    const { core, clock, me } = online(0);
    for (let lot = 0; lot < 3; lot++) {
      expect(me().autoPass).toBeUndefined();
      core.state!.lot!.aiLimits = {}; // nobody else bids: the lot runs the full timer
      clock.advance(HAMMER_MS.normal + 1);
      settle(core, clock);
    }
    expect(me().autoPass).toBe('away');
    expect(core.view(false).members[0]!.autoPass).toBe('away');
    // away auto-pass passes on everything, so lots no longer wait for them
    expect(core.stage).not.toBe('bidding');
    core.handle('a', { t: 'pass', team: 'MI' });
    expect(me().autoPass).toBeUndefined();
  });

  it('does not count a player who bid or passed on the lot', () => {
    const { core, clock, me } = online(0);
    for (let lot = 0; lot < 4; lot++) {
      core.state!.lot!.aiLimits = {};
      if (lot === 1) core.handle('a', { t: 'bid', team: 'MI', amountLakh: nextBidLakh(data, core.state!) });
      clock.advance(HAMMER_MS.normal + 1);
      settle(core, clock);
    }
    expect(me().autoPass).toBeUndefined();
  });

  it('never marks anyone away on a shared screen', () => {
    const { core, clock } = room({ local: true });
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'MI' });
    core.handle('a', { t: 'start' });
    for (let lot = 0; lot < 4; lot++) {
      core.state!.lot!.aiLimits = {};
      clock.advance(HAMMER_MS.normal + 1);
      for (let i = 0; i < 400 && core.stage !== 'bidding'; i++) clock.advance(100);
    }
    expect(core.members[0]!.autoPass).toBeUndefined();
  });

  it('keeps stars out of the shared view but in the saved snapshot', () => {
    const { core } = online(5);
    core.handle('a', { t: 'stars', ids: ['someone'] });
    expect(JSON.stringify(core.view(false))).not.toContain('someone');
    expect(core.snapshot().stars).toEqual({ a: ['someone'] });
  });
});

describe('lots a team cannot bid on', () => {
  function core0() {
    const { core } = room();
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'RCB' });
    core.handle('a', { t: 'start' });
    return core;
  }

  /** RCB with every overseas slot filled, and the next `n` lots all overseas players. */
  function overseasFull(n: number, opts: { watch?: boolean; round2?: boolean } = {}) {
    const { core, clock } = room();
    core.connect('a', 'Asha');
    core.handle('a', { t: 'claim', team: 'RCB' });
    if (opts.watch) core.handle('a', { t: 'cantBid', mode: 'watch' });
    core.handle('a', { t: 'start' });
    const s = core.state!;
    if (opts.round2) s.round = 2;
    const rcb = s.teams.RCB!;
    let k = 0;
    while (rcb.squad.filter(p => p.overseas).length < data.rules.overseasMax) {
      rcb.squad.push({ playerId: `fake-${k++}`, name: 'Fake', role: 'BAT', overseas: true, rating: 50, priceLakh: 100 });
    }
    const pid = (id: string) => data.pool.find(p => p.id === id)!;
    const targets: string[] = [];
    for (let i = 1; i <= n; i++) {
      const j = s.order.findIndex((id, idx) => idx >= s.cursor + i && pid(id).overseas && !pid(id).prevTeam);
      [s.order[s.cursor + i], s.order[j]] = [s.order[j]!, s.order[s.cursor + i]!];
      targets.push(s.order[s.cursor + i]!);
    }
    // the first lot is for RCB to deal with: pass, so it settles and the overseas lots come up
    if (s.lot!.leader !== 'RCB') core.handle('a', { t: 'pass', team: 'RCB' });
    const reach = (id: string) => {
      for (let g = 0; g < 2000 && core.state!.lot?.playerId !== id; g++) clock.advance(20);
      expect(core.state!.lot!.playerId).toBe(id);
    };
    return { core, clock, targets, reach };
  }

  it('settles an overseas-full team’s overseas lots at once, says why, and shows the result for the minimum time', () => {
    const { core, clock, targets, reach } = overseasFull(2);
    reach(targets[0]!);
    expect(core.stage).toBe('hammer');
    const e = core.event!;
    expect(e.kind === 'sold' || e.kind === 'unsold').toBe(true);
    expect((e as { quick?: Record<string, string> }).quick).toEqual({ RCB: 'overseas-full' });
    clock.advance(QUICK_REVEAL_MS.normal - 40);
    expect(core.state!.lot!.playerId).toBe(targets[0]);
    expect(core.stage).toBe('hammer');
    clock.advance(60);
    expect(core.state!.lot!.playerId).toBe(targets[1]);
  });

  it('runs the normal hammer timer for a member who chose to watch them', () => {
    const { core, clock, targets, reach } = overseasFull(1, { watch: true });
    expect(core.members[0]!.cantBid).toBe('watch');
    reach(targets[0]!);
    expect(core.stage).toBe('bidding');
    expect(core.view(false).clock!.totalMs).toBe(HAMMER_MS.normal);
    clock.advance(HAMMER_MS.normal - 100);
    expect(core.state!.lot!.playerId).toBe(targets[0]);
    expect(core.stage).toBe('bidding');
  });

  it('lets a watcher pass to settle one lot, and watches the next one again', () => {
    const { core, targets, reach } = overseasFull(2, { watch: true });
    reach(targets[0]!);
    expect(core.stage).toBe('bidding');
    core.handle('a', { t: 'pass', team: 'RCB' });
    expect(core.stage).toBe('hammer');
    expect((core.event as { quick?: Record<string, string> }).quick).toEqual({ RCB: 'overseas-full' });
    reach(targets[1]!);
    expect(core.stage).toBe('bidding');
    expect(core.passed.size).toBe(0);
  });

  it('works the same in the accelerated round: quick lots keep the minimum reveal, watched ones its faster timer', () => {
    const q = overseasFull(2, { round2: true });
    q.reach(q.targets[0]!);
    expect(q.core.stage).toBe('hammer');
    q.clock.advance(QUICK_REVEAL_MS.normal - 40);
    expect(q.core.state!.lot!.playerId).toBe(q.targets[0]);
    const w = overseasFull(1, { watch: true, round2: true });
    w.reach(w.targets[0]!);
    expect(w.core.stage).toBe('bidding');
    expect(w.core.view(false).clock!.totalMs).toBe(Math.round(HAMMER_MS.normal * 0.6));
  });

  it('words the reason for the lot card and the Bid button', () => {
    const t = { ...core0().state!.teams.RCB!, squad: [] as never[] };
    const os = data.pool.find(p => p.overseas)!;
    const full = { ...t, squad: Array.from({ length: data.rules.overseasMax }, (_, i) => ({ playerId: `f${i}`, name: 'F', role: 'BAT' as const, overseas: true, rating: 50, priceLakh: 100 })) };
    expect(blockFor(data, full, os, os.basePriceLakh)).toMatchObject({ reason: 'overseas-full', text: `Overseas slots full (${data.rules.overseasMax}/${data.rules.overseasMax})` });
    expect(blockFor(data, { ...t, purseLakh: 10 }, os, os.basePriceLakh)?.text).toMatch(/^Not enough purse \(₹.* base ₹/);
    expect(blockFor(data, t, os, os.basePriceLakh)).toBeNull();
  });

  it('switches back to speeding through, which settles the watched lot', () => {
    const { core, targets, reach } = overseasFull(1, { watch: true });
    reach(targets[0]!);
    expect(core.stage).toBe('bidding');
    expect(core.handle('a', { t: 'cantBid', mode: 'speed' })).toBeNull();
    expect(core.stage).toBe('hammer');
    expect(core.handle('a', { t: 'cantBid', mode: 'nope' as 'speed' })).toMatch(/Unknown/);
  });
});
