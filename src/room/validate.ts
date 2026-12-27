// Every message from a client is checked here before the room sees it: the right shape, sane sizes.
// Whether that person may do it (host only, spectators, whose franchise) is RoomCore's job.

import { REACTIONS, type ClientMsg, type RoomSettings } from './protocol';

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown, max: number): x is string => typeof x === 'string' && x.length <= max;
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const bool = (x: unknown): x is boolean => typeof x === 'boolean';
const team = (x: unknown): x is string => typeof x === 'string' && /^[A-Z]{2,6}$/.test(x);
const member = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);
const ids = (x: unknown, max: number): x is string[] => Array.isArray(x) && x.length <= max && x.every(i => str(i, 80));

/** This device's secret id, as sent in hello. */
export const SECRET = /^[\w-]{6,64}$/;

function settings(x: unknown): Partial<RoomSettings> | null {
  if (!isObj(x)) return null;
  const out: Obj = {};
  if (x.season !== undefined) { if (!num(x.season)) return null; out.season = x.season; }
  if (x.realism !== undefined) { if (!num(x.realism)) return null; out.realism = x.realism; }
  for (const [k, allowed] of [['speed', ['normal', 'fast', 'turbo']], ['retentions', ['real', 'pick']], ['visibility', ['private', 'public']], ['takeovers', ['ask', 'open']]] as const) {
    if (x[k] === undefined) continue;
    if (!(allowed as readonly unknown[]).includes(x[k])) return null;
    out[k] = x[k];
  }
  if (x.draft !== undefined) {
    if (!isObj(x.draft)) return null;
    const d: Obj = {};
    for (const k of ['squad', 'overseas', 'overseasXI', 'purseLakh']) if (num(x.draft[k])) d[k] = x.draft[k];
    out.draft = d;
  }
  return out as Partial<RoomSettings>;
}

/** The message with only the fields it should have, or null if it isn't one we know or its fields are wrong. */
export function parseClientMsg(m: unknown): ClientMsg | null {
  if (!isObj(m) || typeof m.t !== 'string') return null;
  switch (m.t) {
    case 'hello': return typeof m.id === 'string' && SECRET.test(m.id) && str(m.name, 200) ? { t: 'hello', id: m.id, name: m.name, ...(m.watch === true ? { watch: true } : {}) } : null;
    case 'ping': return num(m.at) ? { t: 'ping', at: m.at } : null;
    case 'claim': return m.team === null || team(m.team) ? { t: 'claim', team: m.team } : null;
    case 'takeover': return m.team === null || team(m.team) ? { t: 'takeover', team: m.team } : null;
    case 'settings': { const s = settings(m.settings); return s && { t: 'settings', settings: s }; }
    case 'start': case 'begin': case 'pause': case 'resume': case 'rematch': case 'spectate': return { t: m.t };
    case 'retain': return team(m.team) && ids(m.keep, 60) ? { t: 'retain', team: m.team, keep: m.keep } : null;
    case 'lock': case 'autopass': return team(m.team) && bool(m.on) ? { t: m.t, team: m.team, on: m.on } : null;
    case 'retentionClock':
      if (m.end === true) return { t: 'retentionClock', end: true };
      return m.addMs === undefined ? { t: 'retentionClock' } : num(m.addMs) ? { t: 'retentionClock', addMs: m.addMs } : null;
    case 'bid': return team(m.team) && num(m.amountLakh) ? { t: 'bid', team: m.team, amountLakh: m.amountLakh } : null;
    case 'pass': case 'vote': return team(m.team) ? { t: m.t, team: m.team } : null;
    case 'cantBid': return m.mode === 'speed' || m.mode === 'watch' ? { t: 'cantBid', mode: m.mode } : null;
    case 'stars': return ids(m.ids, 300) ? { t: 'stars', ids: m.ids } : null;
    case 'rtm': {
      if (!team(m.team) || (m.use !== undefined && !bool(m.use)) || (m.toLakh !== undefined && m.toLakh !== null && !num(m.toLakh))) return null;
      return { t: 'rtm', team: m.team, ...(m.use !== undefined ? { use: m.use } : {}), ...(m.toLakh !== undefined ? { toLakh: m.toLakh as number | null } : {}) };
    }
    case 'sim': return m.until === 'set' || m.until === 'end' ? { t: 'sim', until: m.until } : null;
    case 'takeoverAnswer': return member(m.id) && bool(m.ok) ? { t: 'takeoverAnswer', id: m.id, ok: m.ok } : null;
    case 'chat': return str(m.text, 1000) ? { t: 'chat', text: m.text } : null;
    case 'react': { const e = REACTIONS.find(x => x === m.emoji); return e ? { t: 'react', emoji: e } : null; }
    case 'mute': return member(m.id) && bool(m.on) ? { t: 'mute', id: m.id, on: m.on } : null;
    case 'toSpectator': case 'remove': case 'makeHost': return member(m.id) ? { t: m.t, id: m.id } : null;
    default: return null;
  }
}
