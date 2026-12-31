// Who is playing. An account is optional to notice: the first save makes one for this device, kept there by a
// token. A 16-character backup code, shown once, brings it back on another device; so does a Google account, if
// one is linked (google.ts). Only hashes are stored, so none of them can be read back out of the server.

import { createHash, randomBytes } from 'node:crypto';
import { checkName } from './handle';
import type { Why } from './reports';
import type { Store } from './store';
import { DAY, HOUR } from './time';

export interface User {
  id: string; name: string; created: number;
  /** Hash of the current backup code. Empty for someone who came in with Google and never asked for one. */
  code: string;
  /** Hash of the linked Google account. */
  google?: string;
  /** Joined into this account: its devices and its code open that one now. */
  into?: string;
  /** The admin changed the name: it can't be changed again until then. */
  held?: number;
}
/** What others have said about a name. */
export interface Report { u: string; name: string; at: number; n: number; by: string[]; why: Partial<Record<Why, number>> }
export interface Me { id: string; name: string }
export type Fail = { error: string };

const hash = (s: string) => createHash('sha256').update(s).digest('base64url').slice(0, 32);
/** No 0, 1, I or O: a code gets read off a screen and typed. 32 letters, so 16 of them are 80 bits. */
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const code16 = () => [...randomBytes(16)].map(b => LETTERS[b % 32]).join('');
export const showCode = (c: string) => c.match(/.{4}/g)!.join('-');
const readCode = (raw: unknown) => { const c = typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z0-9]/g, '') : ''; return c.length === 16 ? c : null; };

/** One home or phone, for limits. An IPv6 connection owns a whole /64, so its last half says nothing. */
export const netOf = (ip: string): string => {
  if (!ip.includes(':')) return ip;
  const [a = '', b] = ip.toLowerCase().split('::'), left = a.split(':').filter(Boolean), right = (b ?? '').split(':').filter(Boolean);
  const all = b === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return all.slice(0, 4).map(x => x.replace(/^0+(?=.)/, '')).join(':');
};

/** So many per window, for each key. In memory: enough to stop a flood, and it costs no storage. */
export class Limiter {
  private seen = new Map<string, { n: number; until: number }>();
  allow(key: string, max: number, windowMs: number, now: number): boolean {
    const x = this.seen.get(key);
    if (!x || x.until <= now) { if (this.seen.size > 20_000) this.seen.clear(); this.seen.set(key, { n: 1, until: now + windowMs }); return true; }
    return ++x.n <= max;
  }
}

export class Accounts {
  readonly limit = new Limiter();
  constructor(private s: Store, private now: () => number) {}

  /** The account, or the one it has been joined into. */
  user(id: string): User | undefined {
    let u = this.s.get<User>(`u:${id}`);
    for (let i = 0; u?.into && i < 10; i++) u = this.s.get<User>(`u:${u.into}`);
    return u;
  }
  private put(u: User): void { this.s.set(`u:${u.id}`, u); }
  byToken(token: unknown): User | null {
    if (typeof token !== 'string' || token.length !== 43) return null;
    const id = this.s.get<string>(`tok:${hash(token)}`);
    return (id && this.user(id)) || null;
  }

  private token(id: string): string { const t = randomBytes(32).toString('base64url'); this.s.set(`tok:${hash(t)}`, id); return t; }
  private newCode(u: User): string {
    if (u.code) this.s.del(`code:${u.code}`);
    const c = code16();
    u.code = hash(c);
    this.s.set(`code:${u.code}`, u.id);
    this.put(u);
    return showCode(c);
  }

  /** A new account for this device. The code is in the answer and nowhere else. */
  create(rawName: unknown, ip: string): Fail | { me: Me; token: string; code: string } {
    const n = checkName(rawName);
    if ('error' in n) return n;
    if (!this.limit.allow(`new:${netOf(ip)}`, 60, HOUR, this.now())) return { error: 'Too many new players from this connection. Try again in an hour' };
    const u: User = { id: `u${randomBytes(9).toString('hex')}`, name: n.name, created: this.now(), code: '' };
    const code = this.newCode(u);
    return { me: { id: u.id, name: u.name }, token: this.token(u.id), code };
  }

  /** Back on another device, with the code. The other devices stay signed in. */
  restore(raw: unknown, ip: string): Fail | { me: Me; token: string } {
    if (!this.limit.allow(`code:${netOf(ip)}`, 10, HOUR, this.now())) return { error: 'Too many tries. Wait an hour' };
    const c = readCode(raw), id = c && this.s.get<string>(`code:${hash(c)}`), u = id && this.user(id);
    return u ? { me: { id: u.id, name: u.name }, token: this.token(u.id) } : { error: 'That code doesn’t match a team' };
  }

  /** A new code, for someone who lost theirs but still has the device. The old one stops working. */
  freshCode(u: User): { code: string } { return { code: this.newCode(u) }; }

  rename(u: User, raw: unknown): Fail | { me: Me } {
    if ((u.held ?? 0) > this.now()) return { error: 'Your name was changed after a report. You can pick a new one in a week' };
    const n = checkName(raw);
    if ('error' in n) return n;
    u.name = n.name;
    this.put(u);
    return { me: { id: u.id, name: u.name } };
  }

  // ---------- Google ----------

  /** Whose Google account this is, if it is linked. */
  byGoogle(sub: string): User | undefined { const id = this.s.get<string>(`g:${hash(`google:${sub}`)}`); return id ? this.user(id) : undefined; }
  /** Link it. An account has one Google account at most; linking another replaces it. */
  link(u: User, sub: string): void {
    if (u.google) this.s.del(`g:${u.google}`);
    u.google = hash(`google:${sub}`);
    this.s.set(`g:${u.google}`, u.id);
    this.put(u);
  }
  /** Unlink, unless it is the only way back in. */
  unlink(u: User): string | null {
    if (!u.google) return null;
    if (!u.code) return 'Get a backup code first, or you couldn’t get back in';
    this.s.del(`g:${u.google}`);
    delete u.google;
    this.put(u);
    return null;
  }
  /** Someone new, straight from Google: no backup code until they ask for one. */
  createWith(sub: string, rawName: unknown, ip: string): Fail | { me: Me; token: string } {
    const n = checkName(rawName);
    if ('error' in n) return n;
    if (!this.limit.allow(`new:${netOf(ip)}`, 60, HOUR, this.now())) return { error: 'Too many new players from this connection. Try again in an hour' };
    const u: User = { id: `u${randomBytes(9).toString('hex')}`, name: n.name, created: this.now(), code: '' };
    this.link(u, sub);
    return this.enter(u);
  }
  /** Signed in on this device. */
  enter(u: User): { me: Me; token: string } { return { me: { id: u.id, name: u.name }, token: this.token(u.id) }; }
  /** One account from two: every device and the code of `from` open `to` from now on. Their teams are the game's to move. */
  join(from: User, to: User): void {
    if (from.google) { this.s.del(`g:${from.google}`); delete from.google; }
    from.into = to.id;
    this.put(from);
  }

  // ---------- reports ----------

  /** Tell the admin about a name. Once a person for each name, and ten a day. */
  report(by: string, id: string, why: Why): string | null {
    const u = this.user(id);
    if (!u) return 'They have left';
    if (u.id === by) return 'That’s you';
    const r = this.s.get<Report>(`rp:${u.id}`) ?? { u: u.id, name: u.name, at: 0, n: 0, by: [], why: {} };
    if (r.by.includes(by)) return null;
    if (!this.limit.allow(`rp:${by}`, 10, DAY, this.now())) return 'That’s enough reports for today';
    this.s.set(`rp:${u.id}`, { ...r, name: u.name, at: this.now(), n: r.n + 1, by: [...r.by, by].slice(-50), why: { ...r.why, [why]: (r.why[why] ?? 0) + 1 } } satisfies Report);
    return null;
  }
  reports(): Report[] { return this.s.list<Report>('rp:').map(([, r]) => ({ ...r, name: this.user(r.u)?.name ?? r.name })).sort((a, b) => b.n - a.n || b.at - a.at); }
  /** The admin's answer: a new name in place of the reported one, or nothing wrong with it. */
  settle(id: string, name: string | null): Fail | { me: Me } | null {
    const u = this.user(id);
    if (name !== null) {
      if (!u) return { error: 'No such player' };
      const n = checkName(name);
      if ('error' in n) return n;
      u.name = n.name;
      u.held = this.now() + 7 * DAY;
      this.put(u);
    }
    this.s.del(`rp:${id}`);
    return name !== null && u ? { me: { id: u.id, name: u.name } } : null;
  }

  signOut(token: string): void { this.s.del(`tok:${hash(token)}`); }
}
