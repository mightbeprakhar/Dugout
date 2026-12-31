import type { Store } from '../src/fantasy/store';

/** Rows kept in memory, by size: a Durable Object has 128 MB, and two of these may share it. */
const ROWS = 3000, CHARS = 6_000_000;

/**
 * A Durable Object's SQLite as a Store: one table, one row a key, so a write costs one row. Nobody else writes
 * to it, so what has been read or written stays true, and reading it again costs nothing.
 */
export class SqlStore implements Store {
  private kept = new Map<string, string | null>();
  private chars = 0;
  constructor(private sql: SqlStorage) { sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID'); }
  get<T>(key: string): T | undefined {
    let v = this.kept.get(key);
    if (v === undefined) this.keep(key, (v = this.sql.exec<{ v: string }>('SELECT v FROM kv WHERE k = ?', key).toArray()[0]?.v ?? null));
    return v === null ? undefined : JSON.parse(v) as T;
  }
  private keep(key: string, v: string | null): void {
    this.chars += (v?.length ?? 0) - (this.kept.get(key)?.length ?? 0);
    if (this.kept.size >= ROWS || this.chars > CHARS) { this.kept.clear(); this.chars = v?.length ?? 0; }
    this.kept.set(key, v);
  }
  set(key: string, value: unknown): void {
    const v = JSON.stringify(value);
    this.sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', key, v);
    this.keep(key, v);
  }
  del(key: string): void { if (this.kept.get(key) === null) return; this.sql.exec('DELETE FROM kv WHERE k = ?', key); this.keep(key, null); }
  /** Everything, except the rows named here. */
  clear(keep: string[]): void { this.kept.clear(); this.chars = 0; this.sql.exec(`DELETE FROM kv WHERE k NOT IN (${keep.map(() => '?').join()})`, ...keep); }
  list<T>(prefix: string): [string, T][] {
    // every key is ASCII, so the first string after all of them is the prefix with its last letter moved on
    const end = prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);
    return this.sql.exec<{ k: string; v: string }>('SELECT k, v FROM kv WHERE k >= ? AND k < ? ORDER BY k', prefix, end).toArray().map(r => [r.k, JSON.parse(r.v) as T]);
  }
}
