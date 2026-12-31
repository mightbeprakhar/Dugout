// Private leagues: a name, a six-letter code to join with, and the people in it. Match and season leagues are
// the public tables with only their members in them. An auction league is a game of its own (auction.ts).

import { rank, type Line, type Ranked } from './board';
import type { GameCore } from './game';
import { checkName } from './handle';
import { MAX_OWNERS } from '../data/league';

export type LeagueKind = 'match' | 'season' | 'auction';
export const KINDS: LeagueKind[] = ['match', 'season', 'auction'];
export const KIND_NAME: Record<LeagueKind, string> = { match: 'Match contests', season: 'Season-long', auction: 'Fantasy auction' };
export interface League { code: string; name: string; kind: LeagueKind; host: string; made: number; members: string[] }
export interface LeagueCard { code: string; name: string; kind: LeagueKind; n: number; host: boolean; rank?: number; p?: number; stage?: string }

export const LEAGUE_MAX = 100, PER_PERSON = 20;
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const LEAGUE_CODE = /^[2-9A-HJ-NP-Z]{6}$/;
export const readLeagueCode = (raw: unknown): string => { const c = typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z0-9]/g, '') : ''; return LEAGUE_CODE.test(c) ? c : ''; };
const newCode = (n = 6) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => LETTERS[b % 32]).join('');

export class Leagues {
  constructor(private g: GameCore) {}
  private get s() { return this.g.s; }

  get(code: string): League | undefined { return code ? this.s.get<League>(`lg:${code}`) : undefined; }
  put(l: League): void { this.s.set(`lg:${l.code}`, l); }
  codes(u: string): string[] { return this.s.get<string[]>(`lu:${u}`) ?? []; }
  private setCodes(u: string, c: string[]): void { if (c.length) this.s.set(`lu:${u}`, c); else this.s.del(`lu:${u}`); }

  create(u: string, rawName: unknown, kind: LeagueKind): League | string {
    const n = checkName(rawName, 30), mine = this.codes(u);
    if ('error' in n) return n.error;
    if (mine.length >= PER_PERSON) return `You are in ${PER_PERSON} leagues already. Leave one first`;
    let code = newCode();
    while (this.get(code)) code = newCode();
    const l: League = { code, name: n.name, kind, host: u, made: this.g.now(), members: [u] };
    this.put(l);
    this.setCodes(u, [...mine, code]);
    return l;
  }

  join(u: string, code: string): League | string {
    const l = this.get(code), mine = this.codes(u);
    if (!l) return 'No league has that code';
    if (l.members.includes(u)) return l;
    if (mine.length >= PER_PERSON) return `You are in ${PER_PERSON} leagues already. Leave one first`;
    if (l.kind === 'auction') {
      if (this.g.auction.get(code)?.stage !== 'lobby') return 'This league’s auction has started, so nobody can join any more';
      if (l.members.length >= MAX_OWNERS) return `This league is full: ${MAX_OWNERS} clubs`;
    }
    if (l.members.length >= LEAGUE_MAX) return 'This league is full';
    l.members.push(u);
    this.put(l);
    this.setCodes(u, [...mine, code]);
    return l;
  }

  /** Leave, or (the host) take someone out. The last one out closes the league. */
  leave(u: string, code: string, who = u): string | null {
    const l = this.get(code);
    if (!l?.members.includes(u)) return 'You are not in this league';
    if (who !== u && l.host !== u) return 'Only the host can take someone out';
    if (!l.members.includes(who)) return 'They have left already';
    if (l.kind === 'auction' && this.g.auction.get(code)?.stage !== 'lobby') return 'Clubs are fixed once the auction has been opened';
    l.members = l.members.filter(x => x !== who);
    this.setCodes(who, this.codes(who).filter(c => c !== code));
    if (!l.members.length) { this.s.del(`lg:${code}`); this.g.auction.close(code); return null; }
    if (l.host === who) l.host = l.members[0]!;
    this.put(l);
    return null;
  }

  /** Auction leagues both have bought a club in. Only one of the clubs can be his; the computer runs the other. */
  both(a: string, b: string): League[] {
    const theirs = this.codes(b);
    return this.codes(a).filter(c => theirs.includes(c)).flatMap(c => { const l = this.get(c); return l?.kind === 'auction' && this.g.auction.get(c)?.stage !== 'lobby' ? [l] : []; });
  }

  /** Move every membership of one account to another: a device's team brought into an account. */
  move(from: string, to: string): void {
    const clubs = this.both(from, to).map(l => l.code);
    for (const code of this.codes(from)) {
      const l = this.get(code);
      if (!l) continue;
      if (clubs.includes(code)) { if (l.host === from) { l.host = to; this.put(l); } continue; }
      if (l.members.includes(to)) l.members = l.members.filter(x => x !== from);
      else l.members = l.members.map(x => (x === from ? to : x));
      if (l.host === from) l.host = to;
      this.put(l);
      this.setCodes(to, [...new Set([...this.codes(to), code])]);
    }
    this.setCodes(from, []);
  }

  /** The public table, with only these people in it, ranked among themselves. */
  table(l: League, t: string): Ranked[] {
    const rows = this.g.tableOf(t) ?? [], by = new Map(rows.map(r => [r.u, r]));
    return rank(l.members.map((u): Line => { const r = by.get(u); return r ? { u, p: r.p, c: r.c, at: r.at } : { u, p: 0, c: 0, at: Infinity }; }));
  }

  /** The leagues someone is in, with his place in each. */
  mine(u: string): LeagueCard[] {
    return this.codes(u).flatMap(code => {
      const l = this.get(code);
      if (!l) return [];
      const rows = l.kind === 'auction' ? this.g.auction.table(code) : this.table(l, l.kind), r = rows.find(x => x.u === u);
      return [{ code, name: l.name, kind: l.kind, n: l.members.length, host: l.host === u, ...(r ? { rank: r.rank, p: r.p } : {}), ...(l.kind === 'auction' ? { stage: this.g.auction.get(code)?.stage } : {}) }];
    });
  }
}
