// Teams nobody has to pick: "Fill it for me", the bench, and the practice season's bots. All of them valid.

import { BENCH, BUDGET, SIDE_MAX, XI, groupOf, roleError, sideError, spent, type Counts, type Priced } from './squad';

export interface TeamRules { size: number; budget: number; side: number; have?: Counts }
const MATCH_RULES: TeamRules = { size: XI, budget: BUDGET, side: SIDE_MAX };

/**
 * The best team by `worth` that keeps `keep` and the rules: start cheap and valid, then make every swap that
 * helps until none does. Null when `keep` can't be finished.
 */
export function bestTeam(pool: Priced[], worth: (p: Priced) => number, keep: string[] = [], rules: TeamRules = MATCH_RULES, roles: (ps: Priced[]) => string | null = ps => roleError(ps, rules.have)): Priced[] | null {
  const ok = (ps: Priced[]) => spent(ps) <= rules.budget && !sideError(ps, rules.side) && !roles(ps);
  const fixed = pool.filter(p => keep.includes(p.id)), rest = pool.filter(p => !keep.includes(p.id)).sort((a, b) => a.credits - b.credits || worth(b) - worth(a));
  const team = start(fixed, rest, rules, roles);
  if (!team || !ok(team)) return null;
  for (let turn = 0; turn < 200; turn++) {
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
    if (!by) return team;
    team[out] = by;
  }
  return team;
}

/** A cheap valid team: fill what the rules demand first, then the cheapest who fit. */
function start(fixed: Priced[], cheap: Priced[], rules: TeamRules, roles: (ps: Priced[]) => string | null): Priced[] | null {
  // try every split of roles that could work, cheapest first; there are only a few
  const by = { WK: cheap.filter(p => groupOf(p.role) === 'WK'), BAT: cheap.filter(p => groupOf(p.role) === 'BAT'), AR: cheap.filter(p => groupOf(p.role) === 'AR'), BOWL: cheap.filter(p => groupOf(p.role) === 'BOWL') };
  const need = rules.size - fixed.length;
  let best: Priced[] | null = null;
  for (let w = 0; w <= Math.min(need, 5); w++) for (let b = 0; b <= Math.min(need - w, 8); b++) for (let a = 0; a <= Math.min(need - w - b, 8); a++) {
    const o = need - w - b - a, want = { WK: w, BAT: b, AR: a, BOWL: o };
    const ps = fixed.slice(), n = new Map<string, number>();
    for (const p of fixed) n.set(p.team, (n.get(p.team) ?? 0) + 1);
    let full = true;
    for (const g of ['WK', 'BAT', 'AR', 'BOWL'] as const) {
      let k = want[g];
      for (const p of by[g]) { if (!k) break; if ((n.get(p.team) ?? 0) >= rules.side) continue; ps.push(p); n.set(p.team, (n.get(p.team) ?? 0) + 1); k--; }
      if (k) { full = false; break; }
    }
    if (full && !roles(ps) && !sideError(ps, rules.side) && spent(ps) <= rules.budget && (!best || spent(ps) < spent(best))) best = ps;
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

/** A whole match team, from a value for each player. */
export function autoTeam(pool: Map<string, Priced>, worth: (p: Priced) => number, keep: string[] = []): { p: string[]; b: string[]; c: string; v: string } | null {
  const all = [...pool.values()], xi = bestTeam(all, worth, keep);
  if (!xi) return null;
  const p = xi.map(x => x.id), top = xi.slice().sort((a, b) => worth(b) - worth(a));
  return { p, b: autoBench(all, p, worth), c: top[0]!.id, v: top[1]!.id };
}
