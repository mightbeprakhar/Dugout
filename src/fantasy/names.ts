// Matching a source's player to ours: by its id when we know it, else by name within his team.
// Sources write names in full ("Ruturaj Gaikwad"), as initials ("RD Gaikwad") or both, so a name counts only
// when it fits exactly one player of that side. Anything else is a gap for the admin page, never a guess.

import type { FantasyPlayer, NameGap } from './types';
import extra from '../../data/fantasy/names.json';

const words = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\((?:c|wk|c & wk|wk & c)\)/g, ' ').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);

/** Other names a player goes by: data/fantasy/names.json, our id → names. */
const ALSO = extra as Record<string, string[]>;
const namesOf = (p: FantasyPlayer) => [p.name, ...(ALSO[p.id] ?? [])];

/** How well a written name fits: 3 the same, 2 the same words in another order or run together, 1 initials and surname, 0 no. */
export function fit(written: string, ours: string): 0 | 1 | 2 | 3 {
  const a = words(written), b = words(ours);
  if (!a.length || !b.length) return 0;
  if (a.join(' ') === b.join(' ')) return 3;
  if (a.join('') === b.join('') || a.slice().sort().join(' ') === b.slice().sort().join(' ')) return 2;
  if (a.length < 2 || b.length < 2) return 0;
  // the last word has to be the same, and the first ones have to agree as far as they go: "RD Gaikwad", "R Gaikwad"
  if (a.at(-1) !== b.at(-1)) return 0;
  const [x, y] = [a[0]!, b[0]!];
  return x[0] === y[0] && (x.length <= 3 || y.length <= 2 || x.startsWith(y) || y.startsWith(x)) ? 1 : 0;
}

/** The one player of `team` this name fits best, or null when none does or two fit equally well. */
export function byName(players: FantasyPlayer[], written: string, team: string): FantasyPlayer | null {
  let best = 0, hit: FantasyPlayer | null = null;
  for (const p of players) {
    if (p.team !== team) continue;
    const f = Math.max(...namesOf(p).map(n => fit(written, n)));
    if (f > best) { best = f; hit = p; } else if (f === best && f > 0) hit = null;
  }
  return hit;
}

/**
 * The feed's register of players. `match()` answers from ids it knows, then names, and remembers what it worked
 * out; what it can't place goes to `gaps` for the admin page.
 */
export class Register {
  private ids = { cricketdata: new Map<string, string>(), cricsheet: new Map<string, string>() };
  readonly gaps = new Map<string, NameGap>();
  /** Set when something was learned or a gap appeared: the feed saves then. */
  dirty = false;

  constructor(readonly players: FantasyPlayer[], links: Record<string, string> = {}, gaps: NameGap[] = []) {
    for (const p of players) { if (p.cs) this.ids.cricsheet.set(p.cs, p.id); if (p.cd) this.ids.cricketdata.set(p.cd, p.id); }
    for (const [k, id] of Object.entries(links)) { const [src, ext] = split(k); this.ids[src].set(ext, id); }
    for (const g of gaps) this.gaps.set(`${g.source}:${g.id}`, g);
  }

  match(source: NameGap['source'], ext: string, name: string, team: string, at: number, match?: string): string | null {
    const known = this.ids[source].get(ext);
    if (known) return known;
    const p = byName(this.players, name, team);
    // a name match can't claim a player who already has another id in this source
    const taken = p && [...this.ids[source].values()].includes(p.id);
    if (p && !taken) {
      if (ext) { this.ids[source].set(ext, p.id); this.dirty = true; }
      return p.id;
    }
    const key = `${source}:${ext || name}`;
    if (!this.gaps.has(key)) { this.gaps.set(key, { source, id: ext || name, name, team, at, ...(match ? { match } : {}) }); this.dirty = true; }
    return null;
  }

  /** An admin says who this is. */
  link(source: NameGap['source'], ext: string, id: string): boolean {
    if (!this.players.some(p => p.id === id)) return false;
    this.ids[source].set(ext, id);
    this.gaps.delete(`${source}:${ext}`);
    this.dirty = true;
    return true;
  }

  add(p: FantasyPlayer): void {
    this.players.push(p);
    if (p.cs) this.ids.cricsheet.set(p.cs, p.id);
    this.dirty = true;
  }

  /** Every id learned, for storage: "cricketdata:<id>" → ours. */
  links(): Record<string, string> {
    return Object.fromEntries((['cricketdata', 'cricsheet'] as const).flatMap(s => [...this.ids[s]].map(([ext, id]) => [`${s}:${ext}`, id])));
  }
}
const split = (k: string): [NameGap['source'], string] => { const i = k.indexOf(':'); return [k.slice(0, i) as NameGap['source'], k.slice(i + 1)]; };
