// Teams nobody has to pick: "Fill it for me", the bench, and the practice season's bots. All of them valid.

import { SEASON, pickEleven, squadRoles, type Eleven } from './season';
import { BENCH, BUDGET, GROUPS, SIDE_MAX, XI, groupOf, roleError, sideError, spent, type Counts, type Group, type Priced } from './squad';

export interface TeamRules { size: number; budget: number; side: number; have?: Counts }
const MATCH_RULES: TeamRules = { size: XI, budget: BUDGET, side: SIDE_MAX };

/**
 * A very good team by `worth` that keeps `keep` and the rules. Credits get a price of their own, tried at several
 * levels: at each, take the players worth the most after paying it, then make every single swap that helps.
 * Null when `keep` can't be finished.
 */
export function bestTeam(pool: Priced[], worth: (p: Priced) => number, keep: string[] = [], rules: TeamRules = MATCH_RULES, roles: (ps: Priced[]) => string | null = ps => roleError(ps, rules.have)): Priced[] | null {
  const ok = (ps: Priced[]) => spent(ps) <= rules.budget && !sideError(ps, rules.side) && !roles(ps);
  const fixed = pool.filter(p => keep.includes(p.id)), rest = pool.filter(p => !keep.includes(p.id));
  const w = pool.map(worth), c = pool.map(p => p.credits), per = (Math.max(...w) - Math.min(...w)) / (Math.max(...c) - Math.min(...c) || 1) || 1;
  let best: Priced[] | null = null, top = -Infinity;
  for (const x of [0, 0.25, 0.5, 0.75, 1, 1.5, 2, 4, 1000]) {
    const team = start(fixed, rest, rules, roles, p => worth(p) - x * per * p.credits);
    if (!team || !ok(team)) continue;
    const t = improve(team, rest, worth, keep, ok), v = t.reduce((n, p) => n + worth(p), 0);
    if (v > top) { top = v; best = t; }
  }
  return best;
}

function improve(team: Priced[], rest: Priced[], worth: (p: Priced) => number, keep: string[], ok: (ps: Priced[]) => boolean): Priced[] {
  for (let turn = 0; turn < 40; turn++) {
    let best = 1e-9, out = -1, by: Priced | null = null;
    for (let i = 0; i < team.length; i++) {
      if (keep.includes(team[i]!.id)) continue;
      for (const p of rest) {
        const gain = worth(p) - worth(team[i]!);
        if (gain <= best || team.includes(p)) continue;
        const next = team.slice(); next[i] = p;
        if (ok(next)) { best = gain; out = i; by = p; }
      }
    }
    if (!by) break;
    team[out] = by;
  }
  return team;
}

/** The team worth most by `value`, one split of roles at a time: there are only a few that work. */
function start(fixed: Priced[], rest: Priced[], rules: TeamRules, roles: (ps: Priced[]) => string | null, value: (p: Priced) => number): Priced[] | null {
  const s = rest.slice().sort((a, b) => value(b) - value(a) || a.credits - b.credits), of = (g: Group) => s.filter(p => groupOf(p.role) === g);
  const by = { WK: of('WK'), BAT: of('BAT'), AR: of('AR'), BOWL: of('BOWL') }, need = rules.size - fixed.length;
  let best: Priced[] | null = null, top = -Infinity;
  for (let w = 0; w <= Math.min(need, 5); w++) for (let b = 0; b <= Math.min(need - w, 8); b++) for (let a = 0; a <= Math.min(need - w - b, 8); a++) {
    const want = { WK: w, BAT: b, AR: a, BOWL: need - w - b - a }, ps = fixed.slice(), n = new Map<string, number>();
    for (const p of fixed) n.set(p.team, (n.get(p.team) ?? 0) + 1);
    let full = true;
    for (const g of GROUPS) {
      let k = want[g];
      for (const p of by[g]) { if (!k) break; if ((n.get(p.team) ?? 0) >= rules.side) continue; ps.push(p); n.set(p.team, (n.get(p.team) ?? 0) + 1); k--; }
      if (k) { full = false; break; }
    }
    if (!full || spent(ps) > rules.budget || roles(ps) || sideError(ps, rules.side)) continue;
    const v = ps.reduce((x, p) => x + value(p), 0);
    if (v > top) { top = v; best = ps; }
  }
  return best;
}

/** A bench for an XI: cover for each kind of role, the likeliest to play first. */
export function autoBench(pool: Priced[], xi: string[], worth: (p: Priced) => number, size = BENCH): string[] {
  const left = pool.filter(p => !xi.includes(p.id)).sort((a, b) => worth(b) - worth(a)), out: string[] = [];
  const room = BUDGET - spent(pool.filter(p => xi.includes(p.id)));
  // someone who costs more than he could ever replace is no use on a bench
  const cover = (g: string) => left.find(p => groupOf(p.role) === g && !out.includes(p.id) && pool.some(x => xi.includes(x.id) && groupOf(x.role) === g && p.credits <= x.credits + room));
  for (const g of ['BAT', 'BOWL', 'AR', 'WK']) { const p = cover(g) ?? left.find(x => !out.includes(x.id)); if (p && out.length < size) out.push(p.id); }
  for (const p of left) if (out.length < size && !out.includes(p.id)) out.push(p.id);
  return out;
}

/** A season squad and its eleven, from a value for each player. `keep` stays in. */
export function autoSquad(pool: Map<string, Priced>, worth: (p: Priced) => number, keep: string[] = [], budget = SEASON.budget): Eleven | null {
  const all = bestTeam([...pool.values()], worth, keep, { size: SEASON.squad, budget, side: SEASON.side }, squadRoles);
  return all && pickEleven(all, worth);
}

/** A whole match team, from a value for each player. */
export function autoTeam(pool: Map<string, Priced>, worth: (p: Priced) => number, keep: string[] = []): { p: string[]; b: string[]; c: string; v: string } | null {
  const all = [...pool.values()], xi = bestTeam(all, worth, keep);
  if (!xi) return null;
  const p = xi.map(x => x.id), top = xi.slice().sort((a, b) => worth(b) - worth(a));
  return { p, b: autoBench(all, p, worth), c: top[0]!.id, v: top[1]!.id };
}
