// Tables: points, shared ranks, and who wins an award when points are level.

/** One person's line in a table: points, the part of them their captains earned, and when the team was saved. */
export interface Line { u: string; p: number; c: number; at: number }
export type Ranked = Line & { rank: number };

/** Most points first. Level points share a rank ("1, 1, 3"); inside it, the order awards are given in. */
export function rank(lines: Line[]): Ranked[] {
  const s = lines.slice().sort(byAward);
  let r = 0;
  return s.map((l, i) => { if (!i || l.p !== s[i - 1]!.p) r = i + 1; return { ...l, rank: r }; });
}
/** Awards: the most points, then the most captain points, then the earliest team saved. */
export const byAward = (a: Line, b: Line): number => b.p - a.p || b.c - a.c || a.at - b.at || (a.u < b.u ? -1 : 1);

/** Add up lines per person. `at` is the earliest save. */
export function sum(all: Iterable<Line[]>): Line[] {
  const by = new Map<string, Line>();
  for (const lines of all) for (const l of lines) {
    const x = by.get(l.u);
    if (x) { x.p += l.p; x.c += l.c; x.at = Math.min(x.at, l.at); } else by.set(l.u, { ...l });
  }
  return [...by.values()];
}
