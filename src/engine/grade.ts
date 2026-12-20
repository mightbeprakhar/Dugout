// Interim squad grading for the results screen.
// Placeholder: phase 3's season simulator replaces this score with title odds and expected points.

import type { Rules, SquadEntry, TeamState } from './types';

export interface Grade {
  score: number; // 0-100
  xi: SquadEntry[];
  notes: string[];
}

export function bestXI(squad: SquadEntry[], overseasInXIMax: number): SquadEntry[] {
  const s = squad.slice().sort((a, b) => b.rating - a.rating);
  const xi: SquadEntry[] = [];
  let os = 0;
  for (const p of s) {
    if (xi.length === 11) break;
    if (p.overseas && os >= overseasInXIMax) continue;
    xi.push(p);
    if (p.overseas) os++;
  }
  const swap = (add: (p: SquadEntry) => boolean, drop: (p: SquadEntry) => boolean) => {
    const a = s.find(p => !xi.includes(p) && add(p) && (!p.overseas || os < overseasInXIMax));
    const d = xi.slice().reverse().find(drop);
    if (!a || !d) return false;
    xi[xi.indexOf(d)] = a;
    os += (a.overseas ? 1 : 0) - (d.overseas ? 1 : 0);
    return true;
  };
  if (!xi.some(p => p.role === 'WK')) swap(p => p.role === 'WK', p => p.role === 'BAT');
  const bowlingOptions = () => xi.filter(p => p.role === 'PACE' || p.role === 'SPIN' || p.role === 'AR').length;
  for (let i = 0; i < 5 && bowlingOptions() < 5; i++) {
    if (!swap(p => p.role === 'PACE' || p.role === 'SPIN', p => p.role === 'BAT' || (p.role === 'WK' && xi.filter(x => x.role === 'WK').length > 1))) break;
  }
  return xi;
}

export function grade(team: TeamState, rules: Rules): Grade {
  const xi = bestXI(team.squad, rules.overseasInXIMax);
  const bench = team.squad.filter(p => !xi.includes(p)).sort((a, b) => b.rating - a.rating).slice(0, 4);
  const avg = (a: SquadEntry[]) => a.reduce((s, p) => s + p.rating, 0) / Math.max(1, a.length);
  const v = 0.82 * avg(xi) + 0.18 * (bench.length ? avg(bench) : 60);
  const c = { WK: 0, BAT: 0, AR: 0, PACE: 0, SPIN: 0 };
  team.squad.forEach(p => c[p.role]++);
  const notes: string[] = [];
  let penalty = 0;
  if (c.WK < 2) { notes.push(c.WK ? 'Only one keeper, so no cover if he gets injured' : 'No wicketkeeper in the squad'); penalty += 3; }
  if (c.PACE + c.SPIN < 6) { notes.push(`Thin on specialist bowlers (${c.PACE + c.SPIN})`); penalty += 3; }
  if (c.SPIN < 2) { notes.push(c.SPIN === 0 ? 'No specialist spinner' : 'Only 1 specialist spinner'); penalty += 3; }
  if (team.squad.length < rules.squadMin) { notes.push(`Squad of ${team.squad.length} is below the ${rules.squadMin}-player minimum`); penalty += 5; }
  if (!notes.length) notes.push('Balanced squad with cover in every role');
  return { score: Math.max(0, Math.min(100, Math.round((v - 62) * 3.6) - penalty)), xi, notes };
}
