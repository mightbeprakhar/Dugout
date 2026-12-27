// Online rooms: spectators, takeovers, away players, chat, host controls, and the Live rooms list.
import { describe, expect, it } from 'vitest';
import '../src/data/all';
import { RoomCore, type Scheduler, type Snapshot } from '../src/room/core';
import { cleanChat } from '../src/room/chat';
import { Directory, LISTING_TTL_MS } from '../src/room/directory';
import { parseClientMsg } from '../src/room/validate';
import { AWAY_MS, CHAT_GAP_MS, CHAT_KEEP, CHAT_MAX, HAMMER_MS, MAX_PLAYERS, MAX_SPECTATORS, type ChatMsg, type ClientMsg, type RoomListing } from '../src/room/protocol';
import { getSeason } from '../src/data/all';
import { nextBidLakh } from '../src/engine/auction';

const data = getSeason(2027);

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

function room(opts: Partial<ConstructorParameters<typeof RoomCore>[0]> = {}) {
  const clock = fakeClock();
  const heard: ChatMsg[] = [], removed: string[] = [];
  let r = 0;
  const random = () => { r = (r * 9301 + 49297) % 233280; return r / 233280; };
  const core = new RoomCore({ id: 'abcde', scheduler: clock.sched, random, seed: 7, onChat: m => heard.push(m), onRemoved: id => removed.push(id), ...opts });
  core.updateSettingsDirect({ retentions: 'real' });
  const say = (id: string, msg: ClientMsg) => core.handle(id, msg);
  const who = (id: string) => core.members.find(m => m.id === id);
  /** Let the clock run until a new lot is open for bids. */
  const nextLot = () => {
    const now = core.state!.lot!.playerId;
    for (let i = 0; i < 2000 && (core.state!.lot?.playerId === now || core.stage !== 'bidding'); i++) clock.advance(50);
    expect(core.state!.lot!.playerId).not.toBe(now);
  };
  return { core, clock, heard, removed, say, who, nextLot };
}

/** Asha (host, MI) and Ben (CSK) at the first lot, with nobody else bidding on it. */
function auction() {
  const r = room();
  r.core.connect('asha', 'Asha');
  r.core.connect('ben', 'Ben');
  r.say('asha', { t: 'claim', team: 'MI' });
  r.say('ben', { t: 'claim', team: 'CSK' });
  r.say('asha', { t: 'start' });
  r.core.state!.lot!.aiLimits = {};
  return r;
}

describe('Live rooms list', () => {
  const listing = (over: Partial<RoomListing> = {}): RoomListing => ({ code: 'ABCDE', season: 2027, host: 'Asha', players: 1, spectators: 0, taken: 1, teams: 10, stage: 'lobby', ...over });

  it('adds, updates and removes rooms', () => {
    const d = new Directory();
    d.report('ABCDE', listing(), 0);
    d.report('FGHJK', listing({ code: 'FGHJK', stage: 'auction', lot: 3, lots: 90 }), 0);
    expect(d.list(1000).map(r => r.code)).toEqual(['ABCDE', 'FGHJK']);
    d.report('ABCDE', listing({ players: 4 }), 2000);
    expect(d.list(2000)[0]!.players).toBe(4);
    d.report('ABCDE', null, 3000);
    expect(d.list(3000).map(r => r.code)).toEqual(['FGHJK']);
  });

  it('drops a room that has not reported for two minutes, and keeps one that has', () => {
    const d = new Directory();
    d.report('ABCDE', listing(), 0);
    d.report('FGHJK', listing(), 0);
    d.report('FGHJK', listing(), 60_000);
    expect(LISTING_TTL_MS).toBe(120_000);
    expect(d.list(LISTING_TTL_MS - 1)).toHaveLength(2);
    expect(d.expire(LISTING_TTL_MS)).toEqual(['ABCDE']);
    expect(d.list(LISTING_TTL_MS).map(r => r.code)).toEqual(['FGHJK']);
  });

  it('lists only public rooms with someone in them, and one under way only while it has open teams', () => {
    const { core, say } = room();
    core.connect('asha', 'Asha');
    expect(core.listing()).toBeNull(); // private by default
    say('asha', { t: 'settings', settings: { visibility: 'public' } });
    expect(core.listing()).toMatchObject({ code: 'ABCDE', season: 2027, host: 'Asha', players: 1, taken: 0, teams: 10, stage: 'lobby' });
    say('asha', { t: 'claim', team: 'MI' });
    say('asha', { t: 'start' });
    expect(core.listing()).toMatchObject({ stage: 'auction', taken: 1, lot: 1, lots: data.pool.length });
    core.members.push(...data.teams.filter(t => t.id !== 'MI').map(t => ({ id: t.id, name: t.id, online: true, team: t.id })));
    expect(core.listing()).toBeNull(); // every franchise is taken
    core.members.length = 1;
    core.disconnect('asha');
    expect(core.listing()).toBeNull(); // nobody there
  });
});

describe('spectators', () => {
  it('see everything but cannot bid, pass, vote, change settings or run the room', () => {
    const { core, say } = auction();
    core.connect('sam', 'Sam', true);
    expect(core.members.find(m => m.id === 'sam')!.role).toBe('spectator');
    const amount = nextBidLakh(data, core.state!);
    const before = JSON.stringify(core.state);
    const tries: ClientMsg[] = [
      { t: 'bid', team: 'MI', amountLakh: amount }, { t: 'pass', team: 'MI' }, { t: 'autopass', team: 'MI', on: true }, { t: 'rtm', team: 'MI', use: true },
      { t: 'settings', settings: { speed: 'turbo' } }, { t: 'pause' }, { t: 'sim', until: 'end' }, { t: 'vote', team: 'MI' }, { t: 'rematch' },
      { t: 'retain', team: 'MI', keep: [] }, { t: 'mute', id: 'ben', on: true }, { t: 'remove', id: 'ben' }, { t: 'makeHost', id: 'sam' }, { t: 'takeoverAnswer', id: 'sam', ok: true },
    ];
    for (const msg of tries) expect(say('sam', msg), msg.t).toMatch(/watching/);
    expect(say('sam', { t: 'claim', team: 'RR' })).toMatch(/locked/);
    expect(JSON.stringify(core.state)).toBe(before);
    expect(core.stage).toBe('bidding');
    expect(core.view(true, 'sam').auction).toBeTruthy();
  });

  it('claim an open franchise in the lobby, and players can go back to watching', () => {
    const { core, say, who } = room();
    core.connect('asha', 'Asha');
    core.connect('sam', 'Sam', true);
    say('asha', { t: 'claim', team: 'MI' });
    expect(say('sam', { t: 'claim', team: 'MI' })).toMatch(/already has/);
    expect(who('sam')!.role).toBe('spectator');
    expect(say('sam', { t: 'claim', team: 'RR' })).toBeNull();
    expect(who('sam')).toMatchObject({ team: 'RR' });
    expect(who('sam')!.role).toBeUndefined();
    expect(say('sam', { t: 'spectate' })).toBeNull();
    expect(who('sam')).toMatchObject({ team: null, role: 'spectator' });
    expect(say('asha', { t: 'spectate' })).toMatch(/Hand host/);
  });

  it('caps a room at 10 players and 30 spectators', () => {
    const { core, say, who } = room();
    for (let i = 0; i < MAX_PLAYERS; i++) expect(core.connect(`p${i}`, `P${i}`)).toBeNull();
    for (let i = 0; i < MAX_SPECTATORS; i++) expect(core.connect(`s${i}`, `S${i}`, i % 2 === 0)).toBeNull(); // no player seat left: they watch
    expect(core.members.filter(m => !m.role)).toHaveLength(10);
    expect(core.members.filter(m => m.role)).toHaveLength(30);
    expect(core.connect('late', 'Late')).toBe('full');
    expect(who('late')).toBeUndefined();
    expect(say('s0', { t: 'claim', team: 'MI' })).toMatch(/10 players/);
    expect(core.connect('p3', 'P3')).toBeNull(); // already in: same seat
    core.disconnect('p4');
    expect(core.connect('late', 'Late')).toBeNull(); // takes the seat of someone who left without a franchise
    expect(who('late')!.role).toBeUndefined();
  });
});

describe('taking over an AI team', () => {
  it('waits for the host, then hands over between lots with the purse and squad as they are', () => {
    const { core, clock, say, who, nextLot } = auction();
    core.connect('sam', 'Sam', true);
    expect(say('sam', { t: 'takeover', team: 'CSK' })).toMatch(/Ben/);
    expect(say('sam', { t: 'takeover', team: 'RCB' })).toBeNull();
    expect(core.view(false).online!.requests).toEqual([{ id: 'sam', name: 'Sam', team: 'RCB', ok: false }]);
    expect(say('ben', { t: 'takeoverAnswer', id: 'sam', ok: true })).toMatch(/Only the host/);
    nextLot();
    expect(core.state!.teams.RCB!.human).toBe(false); // not approved yet
    const lot = core.state!.lot!.playerId;
    expect(say('asha', { t: 'takeoverAnswer', id: 'sam', ok: true })).toBeNull();
    // approved, but this lot still belongs to the AI
    expect(core.state!.lot!.playerId).toBe(lot);
    expect(core.state!.teams.RCB!.human).toBe(false);
    expect(who('sam')).toMatchObject({ team: null, role: 'spectator' });
    expect(say('sam', { t: 'bid', team: 'RCB', amountLakh: nextBidLakh(data, core.state!) })).toMatch(/watching/);
    // whatever the AI had by the end of the lot is what Sam gets
    let had = '';
    for (let i = 0; i < 2000 && core.state!.lot!.playerId === lot; i++) { had = JSON.stringify([core.state!.teams.RCB!.purseLakh, core.state!.teams.RCB!.squad]); say('asha', { t: 'pass', team: 'MI' }); say('ben', { t: 'pass', team: 'CSK' }); clock.advance(50); }
    expect(core.state!.teams.RCB!.human).toBe(true);
    expect(JSON.stringify([core.state!.teams.RCB!.purseLakh, core.state!.teams.RCB!.squad])).toBe(had);
    expect(who('sam')).toMatchObject({ team: 'RCB' });
    expect(who('sam')!.role).toBeUndefined();
    expect(core.state!.lot!.aiLimits.RCB).toBeUndefined(); // the AI has no say in the new lot
    expect(core.view(false).online!.requests).toEqual([]);
  });

  it('can be refused, and is automatic when the host allows it', () => {
    const { core, say, who, nextLot } = auction();
    core.connect('sam', 'Sam', true);
    say('sam', { t: 'takeover', team: 'RR' });
    say('asha', { t: 'takeoverAnswer', id: 'sam', ok: false });
    nextLot();
    expect(core.state!.teams.RR!.human).toBe(false);
    expect(say('ben', { t: 'settings', settings: { takeovers: 'open' } })).toMatch(/Only the host/);
    say('asha', { t: 'settings', settings: { takeovers: 'open' } });
    say('sam', { t: 'takeover', team: 'RR' });
    expect(who('sam')!.team).toBeNull();
    core.connect('kai', 'Kai', true);
    expect(say('kai', { t: 'takeover', team: 'RR' })).toMatch(/promised/);
    nextLot();
    expect(who('sam')!.team).toBe('RR');
    expect(core.state!.teams.RR!.human).toBe(true);
  });
});

describe('dropped connections', () => {
  it('rejoins the same seat mid-lot, with no second player and the lot still running', () => {
    const { core, clock, say, who } = auction();
    const lot = core.state!.lot!.playerId;
    core.disconnect('ben');
    clock.advance(1500);
    expect(core.stage).toBe('bidding');
    expect(core.connect('ben', 'Ben')).toBeNull();
    expect(core.members.filter(m => m.id === 'ben')).toHaveLength(1);
    expect(who('ben')).toMatchObject({ team: 'CSK', online: true });
    expect(core.state!.lot!.playerId).toBe(lot);
    expect(say('ben', { t: 'bid', team: 'CSK', amountLakh: nextBidLakh(data, core.state!) })).toBeNull();
    expect(core.state!.lot!.leader).toBe('CSK');
  });

  it('does not settle the lot of a lone player who refreshes, and holds the next one until they are back', () => {
    const { core, clock, say } = room();
    core.connect('asha', 'Asha');
    say('asha', { t: 'claim', team: 'MI' });
    say('asha', { t: 'start' });
    core.state!.lot!.aiLimits = {};
    const lot = core.state!.lot!.playerId;
    core.disconnect('asha');
    expect(core.stage).toBe('bidding');
    clock.advance(10 * 60_000);
    expect(core.stage).toBe('hammer');
    expect(core.state!.lot!.playerId).toBe(lot); // nobody there: the auction waits
    core.connect('asha', 'Asha');
    expect(core.stage).toBe('bidding');
    expect(core.state!.lot!.playerId).not.toBe(lot);
    expect(core.state!.teams.MI!.human).toBe(true);
  });

  it('gives the franchise to the AI after 60 s, and back when they return, between lots both times', () => {
    const { core, clock, say, who, nextLot, heard } = auction();
    core.disconnect('ben');
    clock.advance(AWAY_MS - 5000);
    expect(core.state!.teams.CSK!.human).toBe(true);
    expect(who('ben')!.standIn).toBeUndefined();
    clock.advance(6000);
    nextLot();
    expect(core.state!.teams.CSK!.human).toBe(false);
    expect(who('ben')).toMatchObject({ team: 'CSK', standIn: true, online: false }); // still Ben's team
    expect(heard.some(m => m.from === null && /AI runs CSK/.test(m.text))).toBe(true);
    // over a few lots the AI wants players for it, valued as the franchise's own personality would
    let wanted = false;
    for (let i = 0; i < 40 && !wanted; i++) { wanted = (core.state!.lot!.aiLimits.CSK ?? 0) > 0; if (!wanted) { say('asha', { t: 'pass', team: 'MI' }); nextLot(); } }
    expect(wanted).toBe(true);

    core.connect('ben', 'Ben');
    expect(core.members.filter(m => m.team === 'CSK')).toHaveLength(1);
    expect(core.state!.teams.CSK!.human).toBe(false); // this lot is still the AI's
    expect(say('ben', { t: 'bid', team: 'CSK', amountLakh: nextBidLakh(data, core.state!) })).toMatch(/next one/);
    const { purseLakh, squad } = core.state!.teams.CSK!;
    expect(purseLakh).toBeGreaterThan(0);
    expect(squad.length).toBeGreaterThan(0);
    nextLot();
    expect(core.state!.teams.CSK!.human).toBe(true);
    expect(core.state!.lot!.aiLimits.CSK).toBeUndefined();
    expect(who('ben')!.standIn).toBeUndefined();
    core.state!.lot!.aiLimits = {};
    if (core.stage === 'bidding') expect(say('ben', { t: 'pass', team: 'CSK' })).toBeNull();
  });

  it('counts from when they were last heard, if the connection died quietly', () => {
    const { core, clock, who, nextLot } = auction();
    clock.advance(AWAY_MS + 5000);
    core.disconnect('ben', clock.sched.now() - AWAY_MS);
    nextLot();
    expect(who('ben')!.standIn).toBe(true);
  });

  it('restores a room with its chat, removals and mutes, and saved seats', () => {
    const { core, say } = auction();
    core.connect('sam', 'Sam', true);
    say('asha', { t: 'chat', text: 'evening all' });
    say('asha', { t: 'mute', id: 'ben', on: true });
    say('asha', { t: 'remove', id: 'sam' });
    const snap = JSON.parse(JSON.stringify(core.snapshot())) as Snapshot;
    const copy = room().core;
    copy.restore(snap);
    expect(copy.chat.some(m => m.text === 'evening all')).toBe(true);
    expect(copy.connect('sam', 'Sam')).toBe('removed');
    expect(copy.connect('ben', 'Ben')).toBeNull();
    expect(copy.members.find(m => m.id === 'ben')!.team).toBe('CSK');
    expect(copy.handle('ben', { t: 'chat', text: 'hi' })).toMatch(/muted/);
    expect(copy.hostId).toBe('asha'); // the host has a minute to come back
  });
});

describe('chat and reactions', () => {
  it('allows one message a second per person', () => {
    const { core, clock, say } = auction();
    expect(say('asha', { t: 'chat', text: 'one' })).toBeNull();
    clock.advance(CHAT_GAP_MS - 1);
    expect(say('asha', { t: 'chat', text: 'two' })).toMatch(/One message a second/);
    expect(say('ben', { t: 'chat', text: 'me too' })).toBeNull(); // each person has their own limit
    clock.advance(1);
    expect(say('asha', { t: 'chat', text: 'three' })).toBeNull();
    expect(core.chat.filter(m => m.from).map(m => m.text)).toEqual(['one', 'me too', 'three']);
  });

  it('cuts at 200 characters and keeps the last 100 messages', () => {
    const { core, clock, say } = auction();
    say('asha', { t: 'chat', text: 'x'.repeat(900) });
    expect(core.chat[core.chat.length - 1]!.text).toHaveLength(CHAT_MAX);
    for (let i = 0; i < 130; i++) { clock.advance(CHAT_GAP_MS); say('asha', { t: 'chat', text: `m${i}` }); }
    expect(core.chat).toHaveLength(CHAT_KEEP);
    expect(core.chat[CHAT_KEEP - 1]!.text).toBe('m129');
    expect(new Set(core.chat.map(m => m.id)).size).toBe(CHAT_KEEP);
  });

  it('strips links and leaves ordinary cricket talk alone', () => {
    for (const [raw, clean] of [
      ['look https://evil.example/path?x=1 now', 'look now'],
      ['www.spam.test/win free stuff', 'free stuff'],
      ['join bit.ly/abc123 mates', 'join mates'],
      ['go to dugout-cheats.com!', 'go to !'],
      ['mail me@spam.org', 'mail'],
      ['hthttps://a.com tps://b.com hi', 'hi'],
      ['exa\u200bmple.c\u200bom hi', 'hi'],
      ['ｅｖｉｌ．ｃｏｍ hi', 'hi'],
      ['JAVASCRIPT:alert(1) hi', 'hi'],
      ['what a bid... 3.5cr for him? 9.2 an over!', 'what a bid... 3.5cr for him? 9.2 an over!'],
      ['ok.great, SRH v MI at 7:30', 'ok.great, SRH v MI at 7:30'],
      ['line one\nline two', 'line one line two'],
    ] as const) expect(cleanChat(raw), raw).toBe(clean);
    const { core, say } = auction();
    const n = core.chat.length;
    expect(say('asha', { t: 'chat', text: 'https://evil.example' })).toMatch(/Links/);
    expect(core.chat).toHaveLength(n);
    core.connect('spam', 'win.com Vik', true);
    expect(core.members.find(m => m.id === 'spam')!.name).toBe('Vik');
  });

  it('passes on a fixed set of reactions, from spectators too', () => {
    const got: string[] = [];
    const { core, clock } = room({ onReact: r => got.push(`${r.name} ${r.emoji}`) });
    core.connect('asha', 'Asha');
    core.connect('sam', 'Sam', true);
    expect(core.handle('sam', { t: 'react', emoji: '🔥' })).toBeNull();
    core.handle('sam', { t: 'react', emoji: '🔥' }); // too soon: dropped quietly
    clock.advance(1000);
    expect(core.handle('sam', { t: 'react', emoji: '🍕' as '🔥' })).toMatch(/Unknown/);
    expect(got).toEqual(['Sam 🔥']);
  });
});

describe('host controls', () => {
  it('mutes, moves to spectator and hands host over, for the host only', () => {
    const { core, clock, say, who, nextLot } = auction();
    core.connect('sam', 'Sam', true);
    for (const msg of [{ t: 'mute', id: 'asha', on: true }, { t: 'toSpectator', id: 'asha' }, { t: 'remove', id: 'asha' }, { t: 'makeHost', id: 'ben' }] as ClientMsg[]) expect(say('ben', msg)).toMatch(/Only the host/);
    say('asha', { t: 'mute', id: 'ben', on: true });
    expect(say('ben', { t: 'chat', text: 'hello?' })).toMatch(/muted/);
    expect(core.view(false).members.find(m => m.id === 'ben')!.muted).toBe(true);
    say('asha', { t: 'mute', id: 'ben', on: false });
    expect(say('ben', { t: 'chat', text: 'hello?' })).toBeNull();

    expect(say('asha', { t: 'makeHost', id: 'sam' })).toMatch(/has to be a player/);
    expect(say('asha', { t: 'makeHost', id: 'ben' })).toBeNull();
    expect(core.hostId).toBe('ben');
    expect(say('asha', { t: 'pause' })).toMatch(/Only the host/);

    expect(say('ben', { t: 'toSpectator', id: 'asha' })).toBeNull();
    expect(who('asha')).toMatchObject({ team: null, role: 'spectator' });
    say('ben', { t: 'pass', team: 'CSK' });
    clock.advance(1);
    nextLot();
    expect(core.state!.teams.MI!.human).toBe(false); // the AI runs it from the next lot
  });

  it('removes someone for good', () => {
    const { core, say, who, removed, nextLot } = auction();
    expect(say('asha', { t: 'remove', id: 'ben' })).toBeNull();
    expect(removed).toEqual(['ben']);
    expect(who('ben')).toBeUndefined();
    expect(core.connect('ben', 'Totally Not Ben')).toBe('removed');
    expect(who('ben')).toBeUndefined();
    expect(say('ben', { t: 'bid', team: 'CSK', amountLakh: 20 })).toMatch(/Join the room/);
    say('asha', { t: 'pass', team: 'MI' });
    nextLot();
    expect(core.state!.teams.CSK!.human).toBe(false);
    expect(say('asha', { t: 'remove', id: 'asha' })).toMatch(/yourself/);
  });

  it('passes host to the longest-connected player once the host has been gone for 60 s', () => {
    const { core, clock } = room();
    core.connect('asha', 'Asha');
    clock.advance(100);
    core.connect('sam', 'Sam', true); // connected longer than Ben, but watching
    clock.advance(100);
    core.connect('ben', 'Ben');
    clock.advance(100);
    core.connect('cal', 'Cal');
    core.disconnect('ben'); // a refresh doesn't cost Ben his place in the queue
    clock.advance(1000);
    core.connect('ben', 'Ben');
    core.disconnect('asha');
    clock.advance(AWAY_MS - 1);
    expect(core.hostId).toBe('asha');
    clock.advance(1);
    expect(core.hostId).toBe('ben');
    core.connect('asha', 'Asha');
    expect(core.hostId).toBe('ben');
  });

  it('keeps the host who comes back within the minute', () => {
    const { core, clock } = auction();
    core.disconnect('asha');
    clock.advance(AWAY_MS / 2);
    core.connect('asha', 'Asha');
    clock.advance(AWAY_MS * 2);
    expect(core.hostId).toBe('asha');
  });
});

describe('shared screen and solo', () => {
  it('have none of it: no online part in the view, no chat, no spectators', () => {
    const core = room({ local: true }).core;
    core.connect('p1', 'You');
    core.handle('p1', { t: 'claim', team: 'MI' });
    core.start();
    expect(core.view(true).online).toBeUndefined();
    expect(core.snapshot().chat).toBeUndefined();
    expect(core.handle('p1', { t: 'chat', text: 'hi' })).toMatch(/online/);
    expect(core.chat).toEqual([]);
    expect(core.stage).toBe('bidding');
    expect(core.view(false).clock!.totalMs).toBe(HAMMER_MS.normal);
  });
});

describe('message checks', () => {
  it('accept what the client sends and nothing else', () => {
    expect(parseClientMsg({ t: 'bid', team: 'MI', amountLakh: 200, extra: 1 })).toEqual({ t: 'bid', team: 'MI', amountLakh: 200 });
    expect(parseClientMsg({ t: 'hello', id: 'abcdef123', name: 'A' })).toEqual({ t: 'hello', id: 'abcdef123', name: 'A' });
    expect(parseClientMsg({ t: 'claim', team: null })).toEqual({ t: 'claim', team: null });
    for (const bad of [
      null, 7, [], {}, { t: 'nope' }, { t: 'toString' }, { t: 'hello', id: 'a b', name: 'x' }, { t: 'hello', id: 'abcdef', name: 5 },
      { t: 'bid', team: 'constructor', amountLakh: 1 }, { t: 'bid', team: 'MI', amountLakh: '20' }, { t: 'bid', team: 'MI', amountLakh: NaN },
      { t: 'settings' }, { t: 'settings', settings: { speed: 'warp' } }, { t: 'settings', settings: { visibility: 1 } }, { t: 'chat' }, { t: 'chat', text: {} },
      { t: 'react', emoji: '🍕' }, { t: 'remove' }, { t: 'mute', id: 'x' }, { t: 'stars', ids: [1] }, { t: 'retain', team: 'MI', keep: 'all' }, { t: 'sim', until: 'x' }, { t: 'takeover', team: '__proto__' },
    ]) expect(parseClientMsg(bad), JSON.stringify(bad)).toBeNull();
  });
});
