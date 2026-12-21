// T20 competitions behind the ratings, in the order data/seasons/<year>/t20.json indexes them.
// scripts/data/t20.ts reads each from Cricsheet; keep the order in step with it.

export const COMPS = [
  { code: 'IPL', label: 'IPL' },
  { code: 'T20I', label: 'T20 internationals' },
  { code: 'T20IA', label: 'T20Is, associate sides' },
  { code: 'SMAT', label: 'Syed Mushtaq Ali Trophy' },
  { code: 'BBL', label: 'Big Bash League' },
  { code: 'PSL', label: 'Pakistan Super League' },
  { code: 'CPL', label: 'Caribbean Premier League' },
  { code: 'SA20', label: 'SA20' },
  { code: 'ILT20', label: 'International League T20' },
  { code: 'MLC', label: 'Major League Cricket' },
  { code: 'BLAST', label: 'T20 Blast' },
  { code: 'LPL', label: 'Lanka Premier League' },
  { code: 'BPL', label: 'Bangladesh Premier League' },
] as const;

export type CompCode = (typeof COMPS)[number]['code'];

/**
 * One competition in a player's record before the auction (a t20.json row):
 * [competition index, matches, runs, balls faced, dismissals, wickets, balls bowled, runs conceded, best score, last match as YYMMDD].
 */
export type CompLine = [number, number, number, number, number, number, number, number, number, number];
/** data/seasons/<year>/t20.json: player id -> his competitions, most matches first. */
export type T20File = Record<string, CompLine[]>;
