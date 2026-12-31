// The one door for everything a person does in Dugout Fantasy: POST /fantasy/<mode>/api with { op, … }. Every
// field is checked here, and the game checks what it means (locks, budgets, roles). Pure, so tests drive it as
// the Worker does.

import type { Accounts, Me } from './accounts';
import { Limiter } from './accounts';
import type { GameCore } from './game';
import { BOOSTS, SEASON } from './season';
import type { MatchTeam } from './squad';
import { MIN } from './time';

export type Answer = Record<string, unknown> | { error: string; signIn?: true };
type Body = Record<string, unknown>;

/** What a person may do per minute. Reads and writes both count; a normal visit is a handful. */
const PER_USER = 60, PER_IP = 240;

export interface Door {
  game: GameCore;
  /** Accounts live with the real season; the practice season asks for them (party/fantasy.ts). */
  accounts: Accounts | null;
  who(token: string): Promise<Me | null>;
  limit: Limiter;
}

const ids = (x: unknown, max: number): string[] | null => (Array.isArray(x) && x.length <= max && x.every(i => typeof i === 'string' && i.length <= 60) ? x as string[] : null);
const id = (x: unknown): string => (typeof x === 'string' && x.length <= 60 ? x : '');
const MATCH = /^m\d{1,3}$/;

export async function answer(d: Door, b: Body, token: string, ip: string): Promise<Answer> {
  const now = Date.now(); // limits run on the real clock, whatever the season's says
  if (!d.limit.allow(`ip:${ip}`, PER_IP, MIN, now)) return { error: 'Too fast. Wait a minute' };
  const a = d.accounts;
  if (a) {
    if (b.op === 'create') return a.create(b.name, ip);
    if (b.op === 'restore') return a.restore(b.code, ip);
  }
  const me = token ? await d.who(token) : null;
  if (!me) return { error: 'Pick a name to play', signIn: true };
  if (!d.limit.allow(`u:${me.id}`, PER_USER, MIN, now)) return { error: 'Too fast. Wait a minute' };
  const g = d.game;
  g.meet(me);

  if (a) switch (b.op) {
    case 'code': return a.freshCode(a.user(me.id)!);
    case 'rename': { const r = a.rename(a.user(me.id)!, b.name); if ('me' in r) g.meet(r.me); return r as Answer; }
    case 'signOut': a.signOut(token); return { ok: true };
  }
  switch (b.op) {
    case 'me': {
      const list = (ids(b.matches, 12) ?? []).filter(m => MATCH.test(m));
      return { me, now: g.now(), matches: Object.fromEntries(list.map(m => [m, { team: g.matchTeam(me.id, m) ?? null, rank: g.rankIn(`m:${m}`, me.id) }])), rank: g.rankIn('match', me.id) };
    }
    case 'saveMatch': {
      const p = ids(b.p, 11), bench = ids(b.b, 4), match = id(b.match);
      if (!p || !bench || !MATCH.test(match)) return { error: 'That isn’t a team' };
      const team: Omit<MatchTeam, 'at'> = { p, b: bench, c: id(b.c), v: id(b.v) };
      const no = g.saveMatchTeam(me.id, match, team);
      return no ? { error: no } : { team: g.matchTeam(me.id, match)! };
    }
    case 'season': return { me, now: g.now(), ...g.season.mine(me.id) };
    case 'saveSeason': {
      const p = ids(b.p, 11), bench = ids(b.b, SEASON.squad - 11), boost = BOOSTS.find(x => x === b.boost) ?? null;
      if (!p || !bench) return { error: 'That isn’t a team' };
      const no = g.season.save(me.id, { p, b: bench, c: id(b.c), v: id(b.v) }, boost);
      return no ? { error: no } : { me, now: g.now(), ...g.season.mine(me.id) };
    }
    default: return { error: 'Unknown action' };
  }
}

/** What anyone can read, cached for everyone: tables, prices, and a rival's team once it is locked. */
export function read(g: GameCore, q: URLSearchParams): unknown {
  const k = q.get('k') ?? '', m = q.get('m') ?? '';
  if (k === 'pool') return MATCH.test(m) ? g.publicPool(m) : null;
  if (k === 'team') return MATCH.test(m) ? { team: g.lockedTeam(m, id(q.get('u'))) } : null;
  const w = Number(q.get('m')) || 0;
  if (k === 'season') return g.season.info();
  if (k === 'week') return g.season.weekPoints(w);
  if (k === 'side') return { team: g.season.lockedTeam(w, id(q.get('u'))) };
  if (k === 'table') return g.publicTable(q.get('t') ?? '');
  return null;
}
