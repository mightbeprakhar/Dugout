// The one door for everything a person does in Dugout Fantasy: POST /fantasy/<mode>/api with { op, … }. Every
// field is checked here, and the game checks what it means (locks, budgets, roles). Pure, so tests drive it as
// the Worker does.

import { Limiter, netOf, type Accounts, type Me } from './accounts';
import type { RoomSetup } from './auction';
import type { GameCore } from './game';
import { KINDS, readLeagueCode, type League } from './leagues';
import { WHY, type Why } from './reports';
import { BOOSTS, SEASON } from './season';
import type { MatchTeam } from './squad';
import { MIN } from './time';

export type Answer = Record<string, unknown> | { error: string; signIn?: true };
type Body = Record<string, unknown>;

/** What a person may do per minute. Reads and writes both count; a normal visit is a handful. */
const PER_USER = 60, PER_IP = 600;
/** And changes, of those: a team is saved a few times, not dozens. */
const WRITES = 30, READS = ['me', 'account', 'season', 'leagues', 'league', 'auctionSide', 'auctionSeat'];

export interface Door {
  game: GameCore;
  /** Accounts live with the real season; the practice season asks for them (party/fantasy.ts). */
  accounts: Accounts | null;
  who(token: string): Promise<Me | null>;
  limit: Limiter;
  /** Set up a league's auction room. Returns what went wrong, or null. */
  openRoom(r: RoomSetup): Promise<string | null>;
  /** The number of the Google account that signed this, or null. Absent when Google sign-in isn't set up. */
  google?(credential: unknown): Promise<string | null>;
  /** The practice season's teams move with an account too. Returns what went wrong, or null. */
  moveElsewhere?(from: string, to: Me): Promise<string | null>;
}

const ids = (x: unknown, max: number): string[] | null => (Array.isArray(x) && x.length <= max && x.every(i => typeof i === 'string' && i.length <= 60) ? x as string[] : null);
const id = (x: unknown): string => (typeof x === 'string' && x.length <= 60 ? x : '');
const MATCH = /^m\d{1,3}$/;
const whole = (x: unknown): number | undefined => (typeof x === 'number' && Number.isInteger(x) ? x : undefined);

export async function answer(d: Door, b: Body, token: string, ip: string): Promise<Answer> {
  const now = Date.now(); // limits run on the real clock, whatever the season's says
  if (!d.limit.allow(`ip:${netOf(ip)}`, PER_IP, MIN, now)) return { error: 'Too fast. Wait a minute' };
  const a = d.accounts;
  if (a) {
    if (b.op === 'create') return a.create(b.name, ip);
    if (b.op === 'restore') return a.restore(b.code, ip);
    if (b.op === 'google') return google(d, a, b, token, ip);
  }
  const me = token ? await d.who(token) : null;
  if (!me) return { error: 'Pick a name to play', signIn: true };
  if (!d.limit.allow(`u:${me.id}`, PER_USER, MIN, now)) return { error: 'Too fast. Wait a minute' };
  if (!READS.includes(String(b.op)) && !d.limit.allow(`w:${me.id}`, WRITES, MIN, now)) return { error: 'Too many changes. Wait a minute' };
  const g = d.game;
  g.meet(me);

  if (a) switch (b.op) {
    case 'code': return a.freshCode(a.user(me.id)!);
    case 'rename': { const r = a.rename(a.user(me.id)!, b.name); if ('me' in r) g.meet(r.me); return r as Answer; }
    case 'signOut': a.signOut(token); return { ok: true };
    case 'account': { const u = a.user(me.id)!; return { me, google: !!u.google, code: !!u.code, canGoogle: !!d.google }; }
    case 'unlink': { const no = a.unlink(a.user(me.id)!); return no ? { error: no } : { ok: true }; }
    case 'report': { const why = (Object.keys(WHY) as Why[]).find(x => x === b.why) ?? 'other', no = a.report(me.id, id(b.u), why); return no ? { error: no } : { ok: true }; }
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
    case 'leagues': return { me, leagues: g.leagues.mine(me.id), rank: g.rankIn('auction', me.id) };
    case 'leagueNew': {
      const kind = KINDS.find(k => k === b.kind);
      if (!kind) return { error: 'Pick what the league plays' };
      const l = g.leagues.create(me.id, b.name, kind);
      if (typeof l === 'string') return { error: l };
      if (kind === 'auction') g.auction.start(l, { squad: whole(b.squad), purseLakh: whole(b.purseLakh) });
      return leagueView(d, me, l, b);
    }
    case 'leagueJoin': { const l = g.leagues.join(me.id, readLeagueCode(b.code)); return typeof l === 'string' ? { error: l } : leagueView(d, me, l, b); }
  }

  // everything else is inside one league, for its members only
  const l = g.leagues.get(readLeagueCode(b.code));
  if (!l?.members.includes(me.id)) return { error: String(b.op ?? '').startsWith('league') || String(b.op ?? '').startsWith('auction') ? 'You are not in this league' : 'Unknown action' };
  const after = (no: string | null): Answer => (no ? { error: no } : leagueView(d, me, g.leagues.get(l.code)!, b)), auction = g.auction;
  switch (b.op) {
    case 'league': return leagueView(d, me, l, b);
    case 'leagueLeave': { const no = g.leagues.leave(me.id, l.code); return no ? { error: no } : { ok: true }; }
    case 'leagueRemove': return after(g.leagues.leave(me.id, l.code, id(b.u)));
    case 'auctionRules': return after(auction.setRules(me.id, l, { squad: whole(b.squad), purseLakh: whole(b.purseLakh) }));
    case 'auctionOpen': {
      const setup = auction.open(me.id, l);
      return typeof setup === 'string' ? { error: setup } : after(await d.openRoom(setup));
    }
    case 'auctionSeat': return auction.seat(me.id, l.code) ?? { error: 'The auction isn’t open' };
    case 'auctionTeam': {
      const p = ids(b.p, 11), bench = ids(b.b, 20);
      return p && bench ? after(auction.saveEleven(me.id, l.code, { p, b: bench, c: id(b.c), v: id(b.v) })) : { error: 'That isn’t a team' };
    }
    case 'auctionOffer': { const give = ids(b.give, 3), get = ids(b.get, 3); return give && get ? after(auction.offer(me.id, l.code, id(b.to), give, get)) : { error: 'That isn’t a trade' }; }
    case 'auctionTrade': { const what = (['accept', 'decline', 'withdraw', 'veto', 'approve'] as const).find(x => x === b.answer); return what ? after(auction.trade(me.id, l, whole(b.id) ?? 0, what)) : { error: 'Unknown answer' }; }
    case 'auctionClaim': return after(auction.claim(me.id, l.code, id(b.add), id(b.drop) || null));
    case 'auctionUnclaim': return after(auction.unclaim(me.id, l.code, whole(b.id) ?? 0));
    case 'auctionSide': return { team: auction.sides(l.code, whole(b.n) ?? 0).find(t => t.u === id(b.u)) ?? null };
    default: return { error: 'Unknown action' };
  }
}

/**
 * Signed in with Google. On a device with no team: into the account it belongs to, or a new one once there is a
 * name. On a device with a team: that team's account is linked, or, if Google already has another account here,
 * the two become one when the person says so (`join`), or this device just changes accounts (`leave`).
 */
async function google(d: Door, a: Accounts, b: Body, token: string, ip: string): Promise<Answer> {
  if (!d.google) return { error: 'Google sign-in isn’t set up here' };
  if (!d.limit.allow(`g:${netOf(ip)}`, 60, 60 * MIN, Date.now())) return { error: 'Too many tries. Wait an hour' };
  let sub: string | null;
  try { sub = await d.google(b.credential); } catch { return { error: 'Google didn’t answer. Try again' }; }
  if (!sub) return { error: 'Google sign-in didn’t work. Try again' };
  const here = a.byToken(token), theirs = a.byGoogle(sub);
  if (!theirs) {
    if (here) { a.link(here, sub); return { linked: true, me: { id: here.id, name: here.name }, token }; }
    return b.name === undefined ? { needName: true } : a.createWith(sub, b.name, ip);
  }
  if (!here) return a.enter(theirs);
  if (here.id === theirs.id) return { linked: true, me: { id: here.id, name: here.name }, token };
  if (b.how === 'leave') { a.signOut(token); return a.enter(theirs); }
  if (b.how !== 'join') return { other: theirs.name, clubs: d.game.leagues.both(here.id, theirs.id).map(l => l.name) };
  const to: Me = { id: theirs.id, name: theirs.name }, no = await d.moveElsewhere?.(here.id, to);
  if (no) return { error: no };
  d.game.meet(to);
  d.game.move(here.id, theirs.id);
  a.join(here, theirs);
  a.signOut(token);
  return { linked: true, ...a.enter(theirs) };
}

/** A league as one of its members sees it. */
function leagueView(d: Door, me: Me, l: League, b: Body): Answer {
  const g = d.game, t = typeof b.t === 'string' && /^(match|season|m:m\d{1,3}|w:\d{1,2})$/.test(b.t) ? b.t : l.kind;
  const weeks = l.kind === 'auction' && typeof b.t === 'string' && b.t.startsWith('w:') ? Number(b.t.slice(2)) : 0, a = l.kind === 'auction' ? g.auction.get(l.code) : undefined, w = a && g.auction.weeks(a).find(x => x.n === weeks);
  return {
    me, now: g.now(), league: { ...l, members: l.members.map(u => ({ u, name: g.name(u) })) },
    ...(l.kind === 'auction'
      ? { auction: g.auction.view(me.id, l), ...(w ? { table: g.auction.weekTable(l.code, w).map(r => ({ ...r, name: g.name(r.u) })) } : {}) }
      : { table: g.leagues.table(l, t).map(r => ({ ...r, name: g.name(r.u) })) }),
  };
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
