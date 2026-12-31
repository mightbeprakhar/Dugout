// Who is playing. An account is optional to notice: the first save makes one for this device, kept there by a
// token. A 16-character backup code, shown once, brings it back on another device. Only hashes are stored, so
// neither can be read back out of the server.

import { createHash, randomBytes } from 'node:crypto';
import { checkName } from './handle';
import type { Store } from './store';
import { HOUR } from './time';

export interface User { id: string; name: string; created: number; /** Hash of the current backup code. */ code: string }
export interface Me { id: string; name: string }
export type Fail = { error: string };

const hash = (s: string) => createHash('sha256').update(s).digest('base64url').slice(0, 32);
/** No 0, 1, I or O: a code gets read off a screen and typed. 32 letters, so 16 of them are 80 bits. */
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const code16 = () => [...randomBytes(16)].map(b => LETTERS[b % 32]).join('');
export const showCode = (c: string) => c.match(/.{4}/g)!.join('-');
const readCode = (raw: unknown) => { const c = typeof raw === 'string' ? raw.toUpperCase().replace(/[^A-Z0-9]/g, '') : ''; return c.length === 16 ? c : null; };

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

  user(id: string): User | undefined { return this.s.get<User>(`u:${id}`); }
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
    this.s.set(`u:${u.id}`, u);
    return showCode(c);
  }

  /** A new account for this device. The code is in the answer and nowhere else. */
  create(rawName: unknown, ip: string): Fail | { me: Me; token: string; code: string } {
    const n = checkName(rawName);
    if ('error' in n) return n;
    if (!this.limit.allow(`new:${ip}`, 20, HOUR, this.now())) return { error: 'Too many new players from this connection. Try again in an hour' };
    const u: User = { id: `u${randomBytes(9).toString('hex')}`, name: n.name, created: this.now(), code: '' };
    const code = this.newCode(u);
    return { me: { id: u.id, name: u.name }, token: this.token(u.id), code };
  }

  /** Back on another device, with the code. The other devices stay signed in. */
  restore(raw: unknown, ip: string): Fail | { me: Me; token: string } {
    if (!this.limit.allow(`code:${ip}`, 10, HOUR, this.now())) return { error: 'Too many tries. Wait an hour' };
    const c = readCode(raw), id = c && this.s.get<string>(`code:${hash(c)}`), u = id && this.user(id);
    return u ? { me: { id: u.id, name: u.name }, token: this.token(u.id) } : { error: 'That code doesn’t match a team' };
  }

  /** A new code, for someone who lost theirs but still has the device. The old one stops working. */
  freshCode(u: User): { code: string } { return { code: this.newCode(u) }; }

  rename(u: User, raw: unknown): Fail | { me: Me } {
    const n = checkName(raw);
    if ('error' in n) return n;
    u.name = n.name;
    this.s.set(`u:${u.id}`, u);
    return { me: { id: u.id, name: u.name } };
  }

  signOut(token: string): void { this.s.del(`tok:${hash(token)}`); }
}
