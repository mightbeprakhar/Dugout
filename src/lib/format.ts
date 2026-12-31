// Display helpers. Money is integer lakh everywhere; format only here.

export function money(lakh: number | null | undefined): string {
  if (lakh === null || lakh === undefined) return '—';
  if (lakh >= 100) return `₹${trim(lakh / 100)} Cr`;
  return `₹${lakh} L`;
}

/** Money split for big display: number and unit separately. */
export function moneyParts(lakh: number): { num: string; unit: string } {
  return lakh >= 100 ? { num: trim(lakh / 100), unit: 'Cr' } : { num: String(lakh), unit: 'L' };
}

function trim(x: number): string {
  return x.toFixed(2).replace(/\.?0+$/, '');
}

const SET_KIND: Record<string, string> = {
  BA: 'Batters', AL: 'All-rounders', WK: 'Wicketkeepers', FA: 'Fast bowlers', SP: 'Spinners',
};

/** "UFA2" → "Uncapped fast bowlers, set 2". */
export function setLabel(code: string): string {
  const mq = /^M(\d+)$/.exec(code);
  if (mq) return `Marquee ${mq[1]}`;
  const m = /^(U?)([A-Z]{2})(\d+)$/.exec(code);
  if (!m) return code;
  const kind = SET_KIND[m[2]!] ?? m[2]!;
  return `${m[1] ? `Uncapped ${kind.toLowerCase()}` : kind} ${m[3]}`;
}

export const ROLE_LABEL = { BAT: 'Batter', WK: 'Wicketkeeper', AR: 'All-rounder', PACE: 'Fast bowler', SPIN: 'Spinner' } as const;
export const ROLE_SHORT = { BAT: 'BAT', WK: 'WK', AR: 'AR', PACE: 'PACE', SPIN: 'SPIN' } as const;

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** A chance, 0 to 1, as a whole percentage that never rounds to certain or impossible. */
export const pct = (x: number): string => (x >= 0.995 ? '99%+' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`);
/** 1st, 2nd, 3rd … (league positions, so never past 20). */
export const ordinal = (n: number): string => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
