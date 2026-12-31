// Where the feed and the game keep their state: small JSON rows under string keys. In production that is the
// Durable Object's SQLite (party/fantasy.ts); tests and the simulated season use memory. Synchronous, like
// SQLite in a Durable Object: a read, a decision and a write can't be interleaved with someone else's.

export interface Store {
  get<T>(key: string): T | undefined;
  set(key: string, value: unknown): void;
  del(key: string): void;
  /** Every row whose key starts with `prefix`, in key order. */
  list<T>(prefix: string): [string, T][];
}

export class MemoryStore implements Store {
  private rows = new Map<string, string>();
  /** Rows read and written, to check against Cloudflare's daily limits. */
  reads = 0;
  writes = 0;
  get<T>(key: string): T | undefined { this.reads++; const v = this.rows.get(key); return v === undefined ? undefined : JSON.parse(v) as T; }
  set(key: string, value: unknown): void { this.writes++; this.rows.set(key, JSON.stringify(value)); }
  del(key: string): void { if (this.rows.delete(key)) this.writes++; }
  list<T>(prefix: string): [string, T][] {
    const out = [...this.rows].filter(([k]) => k.startsWith(prefix)).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, v]) => [k, JSON.parse(v) as T] as [string, T]);
    this.reads += out.length;
    return out;
  }
}
