// What makes a team valid, for every format. The server checks each save with these; the screens use the same
// functions to say what is still missing.

import type { Role } from '../engine/types';

export type Group = 'WK' | 'BAT' | 'AR' | 'BOWL';
export const GROUPS: Group[] = ['WK', 'BAT', 'AR', 'BOWL'];
export const groupOf = (r: Role): Group => (r === 'PACE' || r === 'SPIN' ? 'BOWL' : r);
export const GROUP_NAME: Record<Group, string> = { WK: 'Wicketkeepers', BAT: 'Batters', AR: 'All-rounders', BOWL: 'Bowlers' };
export const GROUP_ONE: Record<Group, string> = { WK: 'wicketkeeper', BAT: 'batter', AR: 'all-rounder', BOWL: 'bowler' };

/** How many of each an XI may have. */
export const LIMITS_XI: Record<Group, [number, number]> = { WK: [1, 4], BAT: [3, 6], AR: [1, 4], BOWL: [3, 6] };
export const XI = 11, BENCH = 4, BUDGET = 100, SIDE_MAX = 7;

export interface Priced { id: string; team: string; role: Role; credits: number }
export type Counts = Record<Group, number>;
export const countRoles = (ps: { role: Role }[]): Counts => { const n: Counts = { WK: 0, BAT: 0, AR: 0, BOWL: 0 }; for (const p of ps) n[groupOf(p.role)]++; return n; };
export const spent = (ps: { credits: number }[]): number => Math.round(ps.reduce((n, p) => n + p.credits, 0) * 10) / 10;

/** Why an XI's roles aren't allowed, or null. `have` lowers a minimum the squad can't fill (auction leagues). */
export function roleError(ps: { role: Role }[], have?: Counts): string | null {
  const n = countRoles(ps);
  for (const g of GROUPS) {
    const [min, max] = LIMITS_XI[g], need = have ? Math.min(min, have[g]) : min;
    if (n[g] < need) return `Pick at least ${need} ${need === 1 ? GROUP_ONE[g] : GROUP_NAME[g].toLowerCase()}`;
    if (n[g] > max) return `No more than ${max} ${GROUP_NAME[g].toLowerCase()}`;
  }
  return null;
}

/** The most from one side, or null when nobody has too many. */
export function sideError(ps: { team: string }[], max: number): string | null {
  const n = new Map<string, number>();
  for (const p of ps) n.set(p.team, (n.get(p.team) ?? 0) + 1);
  for (const [t, k] of n) if (k > max) return `No more than ${max} from ${t}`;
  return null;
}

/** Could another player of this role still be added to a part-built XI and leave it possible to finish? */
export function roomFor(ps: { role: Role }[], role: Role): boolean {
  const n = countRoles(ps), g = groupOf(role);
  if (ps.length >= XI || n[g] >= LIMITS_XI[g][1]) return false;
  n[g]++;
  return GROUPS.reduce((k, x) => k + Math.max(0, LIMITS_XI[x][0] - n[x]), 0) <= XI - ps.length - 1;
}

// ---------- one match ----------

/** A team for one match, as it is saved. */
export interface MatchTeam { /** The XI. */ p: string[]; /** The bench, in order. */ b: string[]; /** Captain and vice-captain. */ c: string; v: string; /** When it was last saved, epoch ms. */ at: number }

export function matchTeamError(t: Omit<MatchTeam, 'at'>, pool: Map<string, Priced>): string | null {
  if (!Array.isArray(t.p) || !Array.isArray(t.b) || typeof t.c !== 'string' || typeof t.v !== 'string') return 'That isn’t a team';
  const all = [...t.p, ...t.b];
  if (all.some(id => typeof id !== 'string' || !pool.has(id))) return 'Someone in this team isn’t in either squad';
  if (new Set(all).size !== all.length) return 'A player is in the team twice';
  if (t.p.length !== XI) return `Pick ${XI} players`;
  if (t.b.length !== BENCH) return `Pick ${BENCH} for the bench`;
  const xi = t.p.map(id => pool.get(id)!);
  const roles = roleError(xi) ?? sideError(xi, SIDE_MAX);
  if (roles) return roles;
  if (spent(xi) > BUDGET) return `Over budget: ${spent(xi)} of ${BUDGET} credits`;
  if (t.c === t.v || !t.p.includes(t.c) || !t.p.includes(t.v)) return 'Pick a captain and a vice-captain from the XI';
  return null;
}

/**
 * The bench steps in for anyone who didn't play: a player neither in the announced XI nor brought in as a sub.
 * Each one out, in the order he was picked, is replaced by the first bench player who did play and has the same
 * role, or else by the first of any role who leaves the team valid. The team stays inside its credits and side
 * limits throughout, so a bench can't be used to smuggle in players the budget wouldn't allow.
 */
export function withBench(t: Pick<MatchTeam, 'p' | 'b'>, played: Set<string>, pool: Map<string, Priced>, limits: { budget?: number; side?: number; have?: Counts } = { budget: BUDGET, side: SIDE_MAX }): { xi: string[]; swaps: { out: string; in: string }[] } {
  const xi = t.p.slice(), swaps: { out: string; in: string }[] = [];
  const bench = t.b.filter(id => played.has(id) && pool.has(id));
  const valid = (ids: string[]) => {
    const ps = ids.map(id => pool.get(id)!);
    return !roleError(ps, limits.have) && (!limits.side || !sideError(ps, limits.side)) && (!limits.budget || spent(ps) <= limits.budget);
  };
  for (const out of t.p) {
    if (played.has(out) || !bench.length) continue;
    const at = xi.indexOf(out), role = pool.get(out) && groupOf(pool.get(out)!.role);
    const fits = (id: string) => { const next = xi.slice(); next[at] = id; return valid(next); };
    const by = bench.find(id => groupOf(pool.get(id)!.role) === role && fits(id)) ?? bench.find(fits);
    if (!by) continue;
    xi[at] = by;
    bench.splice(bench.indexOf(by), 1);
    swaps.push({ out, in: by });
  }
  return { xi, swaps };
}

/** Who gets the captain's double and the vice-captain's 1.5: if the captain didn't play, the vice-captain takes over. */
export function armband(t: { c: string; v: string }, played: Set<string>): { double: string | null; half: string | null } {
  if (played.has(t.c)) return { double: t.c, half: played.has(t.v) ? t.v : null };
  return { double: played.has(t.v) ? t.v : null, half: null };
}
