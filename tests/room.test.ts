import { describe, expect, it } from 'vitest';
import { RoomCore, type Scheduler } from '../src/room/core';
import { HAMMER_MS } from '../src/room/protocol';
import { nextBidLakh } from '../src/engine/auction';
import { getSeason } from '../src/data/all';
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

  it('hands host to someone else when the host leaves, and the room carries on', () => {
    const { core } = room();
    core.connect('a', 'Asha');
    core.connect('b', 'Ben');
    core.handle('a', { t: 'claim', team: 'LSG' });
    core.handle('b', { t: 'claim', team: 'RCB' });
    core.handle('a', { t: 'start' });
    core.disconnect('a');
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
