import type { Store } from '../src/fantasy/store';

/** A Durable Object's SQLite as a Store: one table, one row a key, so a write costs one row. */
export class SqlStore implements Store {
  constructor(private sql: SqlStorage) { sql.exec('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID'); }
  get<T>(key: string): T | undefined {
    const row = this.sql.exec<{ v: string }>('SELECT v FROM kv WHERE k = ?', key).toArray()[0];
    return row && JSON.parse(row.v) as T;
  }
  set(key: string, value: unknown): void { this.sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', key, JSON.stringify(value)); }
  del(key: string): void { this.sql.exec('DELETE FROM kv WHERE k = ?', key); }
  list<T>(prefix: string): [string, T][] {
    // every key is ASCII, so the first string after all of them is the prefix with its last letter moved on
    const end = prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1);
    return this.sql.exec<{ k: string; v: string }>('SELECT k, v FROM kv WHERE k >= ? AND k < ? ORDER BY k', prefix, end).toArray().map(r => [r.k, JSON.parse(r.v) as T]);
  }
}
