// What a player's card shows: his rating, a role-aware headline of numbers and the full IPL stat sheet,
// all as of the auction date (stats.json only holds matches before the auction). The "All T20s" tab
// reads t20.json through t20Rows() below.
//
// Pure, so the lot card, the full-card sheet and the hindsight test all read the same thing.
// It never reads results.json: what really happened at the auction is not part of a player's card.

import { versionLabel } from '../data/draft';
import { estimateRating, player, recordRating } from '../engine/auction';
import { franchiseOf } from '../engine/personality';
import { squadRating } from '../engine/retention';
import type { PlayerId, PoolPlayer, Role, SeasonData, Status, TeamId } from '../engine/types';
import type { CareerLine, PlayerStats } from '../sim/model';
import { COMPS, type CompLine } from '../data/comps';

export type Stat = { label: string; value: string };
export type Section = { title: string; note?: string; rows: Stat[] };

export interface CardData {
  id: PlayerId;
  name: string;
  role: Role;
  status?: Status;
  country?: string;
  /** Age on the auction date, when his date of birth is known; none for an all-time peak, which spans years. */
  age?: number;
  overseas: boolean;
  rating: number;
  /** T20 matches (every competition) the rating is based on; null when he has none and the rating is the prior. */
  basis: number | null;
  /** Franchises (in this season's names) he played for before, most recent last. */
  ex: TeamId[];
  /** 3–4 numbers that matter for the role, or null when he has no IPL matches yet. */
  headline: Stat[] | null;
  /** Shown instead of the headline when he has no IPL record. */
  empty: string | null;
  /** The lot card's one-row record table: six columns for laptops, four for phones. */
  record: { full: Stat[]; short: Stat[] } | null;
  sections: Section[];
  /** All-time draft: which version of him this is ("Peak: 2016–2018", "As of 2013"), and the season his record runs to. */
  ver?: { label: string; to: number; note: string; upTo: string };
  /** All-time draft: why he's rated as a legend, and the rating his record alone gives. */
  legend?: { why: string; record: number };
  /** Career mode: his seasons in it, whether we made him up, what his rating rests on, and the season whose T20 file is his (none once the timeline is ours). */
  career?: { gen: boolean; note: string; seasons: CareerLine[]; t20: number | null };
}

const n = (x: number) => x.toLocaleString('en-IN');
const dec = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '–');
const overs = (balls: number) => `${Math.floor(balls / 6)}${balls % 6 ? `.${balls % 6}` : ''}`;
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((100 * a) / b)}%` : '–');
const sr = (r: number, b: number) => (b > 0 ? dec((100 * r) / b) : '–');
const econ = (r: number, b: number) => (b > 0 ? dec((6 * r) / b, 2) : '–');
const avg = (r: number, o: number) => (o > 0 ? dec(r / o) : r > 0 ? `${r}*` : '–');
const shortYear = (y: number) => `’${String(y).slice(2)}`;
const STATUS: Record<Status, string> = { capped: 'Capped', uncapped: 'Uncapped', associate: 'Associate nation' };

function headline(role: Role, st: PlayerStats): Stat[] {
  const bat: Stat[] = [
    { label: 'Runs', value: n(st.r) },
    { label: 'Avg', value: avg(st.r, st.o) },
    { label: 'SR', value: sr(st.r, st.bf) },
  ];
  const bowl: Stat[] = [
    { label: 'Wkts', value: n(st.w) },
    { label: 'Econ', value: econ(st.rc, st.bb) },
    { label: 'SR', value: st.w > 0 ? dec(st.bb / st.w) : '–' },
  ];
  const ls = st.ls;
  if (role === 'BAT' || role === 'WK') {
    return ls ? [...bat, { label: shortYear(ls.y), value: `${n(ls.r ?? 0)} r` }] : bat;
  }
  if (role === 'PACE' || role === 'SPIN') return st.bb > 0 ? bowl : bat; // a bowler who never bowled in the IPL
  // all-rounder: the two numbers that matter from each side
  return [bat[0]!, bat[2]!, bowl[0]!, bowl[1]!];
}

/** The role's key numbers for the lot card table, as of the auction. */
export function recordFor(role: Role, st: PlayerStats): { full: Stat[]; short: Stat[] } {
  const m = { label: 'Matches', value: n(st.m) };
  const best = { label: 'Best', value: st.br !== undefined ? `${st.bw ?? 0}/${st.br}` : '–' };
  const runs = { label: 'Runs', value: n(st.r) };
  const bAvg = { label: 'Average', value: avg(st.r, st.o) };
  const bSr = { label: 'Str. rate', value: sr(st.r, st.bf) };
  const wk = { label: 'Wickets', value: n(st.w) };
  const ec = { label: 'Economy', value: econ(st.rc, st.bb) };
  const wAvg = { label: 'Average', value: st.w > 0 ? dec(st.rc / st.w) : '–' };
  const wSr = { label: 'Str. rate', value: st.w > 0 ? dec(st.bb / st.w) : '–' };
  const hs = { label: 'Highest', value: st.hs ? n(st.hs) : '–' };
  const fifties = { label: '50s', value: n((st.h50 ?? 0) + (st.h100 ?? 0)) };
  const bowler = (role === 'PACE' || role === 'SPIN') && st.bb > 0;
  if (bowler) return { full: [m, wk, ec, wAvg, wSr, best], short: [m, wk, ec, best] };
  if (role === 'AR' && st.bb > 0) {
    return { full: [m, runs, { label: 'Bat SR', value: bSr.value }, wk, ec, best], short: [m, runs, wk, ec] };
  }
  return { full: [m, runs, bAvg, bSr, hs, fifties], short: [m, runs, bAvg, bSr] };
}

function sections(st: PlayerStats): Section[] {
  const out: Section[] = [];
  if ((st.i ?? 0) > 0 || st.bf > 0) {
    const bp = st.bp ?? [0, 0, 0, 0, 0, 0];
    out.push({
      title: 'Batting',
      rows: [
        { label: 'Matches', value: n(st.m) },
        { label: 'Innings', value: n(st.i ?? 0) },
        { label: 'Runs', value: n(st.r) },
        { label: 'Outs', value: n(st.o) },
        { label: 'Average', value: avg(st.r, st.o) },
        { label: 'Strike rate', value: sr(st.r, st.bf) },
        { label: 'High score', value: st.hs ? n(st.hs) : '–' },
        { label: '50s / 100s', value: `${st.h50 ?? 0} / ${st.h100 ?? 0}` },
        { label: '4s / 6s', value: `${n(st.f4 ?? 0)} / ${n(st.s6 ?? 0)}` },
        { label: 'Dot balls', value: pct(st.df ?? 0, st.bf) },
        { label: 'SR powerplay', value: sr(bp[0]!, bp[1]!) },
        { label: 'SR middle', value: sr(bp[2]!, bp[3]!) },
        { label: 'SR death', value: sr(bp[4]!, bp[5]!) },
        { label: 'Usual position', value: st.pos ? `No. ${Math.round(st.pos)}` : '–' },
      ],
    });
  }
  if (st.bb > 0) {
    const wp = st.wp ?? [0, 0, 0, 0, 0, 0];
    out.push({
      title: 'Bowling',
      rows: [
        { label: 'Overs', value: overs(st.bb) },
        { label: 'Wickets', value: n(st.w) },
        { label: 'Economy', value: econ(st.rc, st.bb) },
        { label: 'Average', value: st.w > 0 ? dec(st.rc / st.w) : '–' },
        { label: 'Strike rate', value: st.w > 0 ? dec(st.bb / st.w) : '–' },
        { label: 'Dot balls', value: pct(st.db ?? 0, st.bb) },
        { label: 'Best', value: st.br !== undefined ? `${st.bw ?? 0}/${st.br}` : '–' },
        { label: 'Econ powerplay', value: econ(wp[0]!, wp[1]!) },
        { label: 'Econ middle', value: econ(wp[2]!, wp[3]!) },
        { label: 'Econ death', value: econ(wp[4]!, wp[5]!) },
      ],
    });
  }
  if (st.ct || st.st) {
    out.push({ title: 'Fielding', rows: [{ label: 'Catches', value: n(st.ct ?? 0) }, ...(st.st ? [{ label: 'Stumpings', value: n(st.st) }] : [])] });
  }
  if (st.ls) {
    const l = st.ls;
    const rows: Stat[] = [{ label: 'Matches', value: n(l.m) }];
    if (l.bf) rows.push({ label: 'Runs', value: n(l.r ?? 0) }, { label: 'Average', value: avg(l.r ?? 0, l.o ?? 0) }, { label: 'Strike rate', value: sr(l.r ?? 0, l.bf) });
    if (l.bb) rows.push({ label: 'Wickets', value: n(l.w ?? 0) }, { label: 'Economy', value: econ(l.rc ?? 0, l.bb) });
    out.push({ title: 'Form', note: `IPL ${l.y}`, rows });
  }
  return out;
}

/** Career mode's own totals: just the numbers a simulated season has. */
function careerSections(st: PlayerStats): Section[] {
  const keep = new Set(['Matches', 'Runs', 'Outs', 'Average', 'Strike rate', 'Overs', 'Wickets', 'Economy']);
  return sections({ ...st, i: 0 }).map(s => ({ ...s, rows: s.rows.filter(r => keep.has(r.label) && r.value !== '–') }));
}

/** A career's own record has the totals but no highest score or best figures: it shows the short row everywhere. */
const shown = (r: { full: Stat[]; short: Stat[] }, st: PlayerStats) => (st.career && st.i === undefined ? { full: r.short.filter(x => x.value !== '–'), short: r.short.filter(x => x.value !== '–') } : r);

/** Everything a player's card shows, as of this auction. */
export function cardFor(data: SeasonData, stats: Record<string, PlayerStats>, id: PlayerId): CardData {
  const st = stats[id];
  const pool = data.pool.find(p => p.id === id);
  const ret = pool ? undefined : data.teams.flatMap(t => t.retained).find(r => r.id === id);
  // Last season's squads (the retention round) hold players who are in neither.
  const onBooks = pool || ret ? undefined : Object.values(data.retention?.teams ?? {}).flatMap(t => t.players).find(p => p.id === id);
  const kept = ret ?? (onBooks ? { ...onBooks, ratingEstimate: squadRating(data, onBooks) } : undefined);
  if (!pool && !kept) player(data, id); // throws: unknown player
  const role = (pool ?? kept)!.role;
  const asNow = (t: TeamId) => data.teams.find(x => franchiseOf(x.id) === franchiseOf(t))?.id ?? t;
  const ex = [...new Set((st?.teams ?? []).map(asNow).reverse())].reverse();
  const status = pool?.status ?? onBooks?.status;
  return {
    id,
    name: (pool ?? kept)!.name,
    role,
    status,
    country: (pool ?? kept)!.country,
    ...(st?.age !== undefined ? { age: st.age } : {}),
    overseas: (pool ?? kept)!.overseas,
    rating: pool ? estimateRating(data, pool) : kept!.ratingEstimate,
    basis: st?.n ?? null,
    ex,
    headline: st && st.m > 0 ? headline(role, st) : null,
    record: st && st.m > 0 ? shown(recordFor(role, st), st) : null,
    empty: st && st.m > 0 ? null : pool?.ver ? `No IPL matches ${upTo(pool.ver)}${pool.ver.asOf ? '' : ': rated on his other T20s then'}` : `No IPL matches before this auction${status ? ` · ${STATUS[status]}` : ''}`,
    sections: st ? (st.career && st.i === undefined ? careerSections(st) : sections(st)) : [],
    ...(st?.career ? { career: { gen: !!st.career.gen, note: st.career.note, seasons: st.career.seasons, t20: st.career.t20 ?? null } } : {}),
    ...(pool?.ver ? { ver: { label: versionLabel(pool.ver), to: pool.ver.to, upTo: upTo(pool.ver), note: verNote(pool.ver) } } : {}),
    ...(pool?.legend ? { legend: { why: pool.legend, record: recordRating(data, pool) } } : {}),
  };
}

/** How far a draft version's record runs: "by the end of 2016", or "before 2008" when his line is from going into that season. */
const span = (v: NonNullable<PoolPlayer['ver']>) => (v.from === v.to ? `in ${v.from}` : `${v.from}–${v.to}`);
const upTo = (v: NonNullable<PoolPlayer['ver']>) => (v.asOf ? (v.pre ? `before ${v.to}` : `by the end of ${v.to}`) : span(v));
const verNote = (v: NonNullable<PoolPlayer['ver']>) => v.asOf
  ? `As he was then: matches ${v.pre ? `before the ${v.to} season` : `to the end of the ${v.to} season`} only.`
  : `${v.whole ? 'His whole T20 career' : 'His best three years in T20 cricket, in the IPL or not'}: matches ${v.from === v.to ? `in ${v.from}` : `from ${v.from} to ${v.to}`} only.`;

/** How the rating was reached, for the small note under it. */
export function basisNote(c: Pick<CardData, 'basis' | 'legend' | 'career'>): string {
  if (c.career?.note) return c.career.note;
  if (c.legend) return `Legend: ${c.legend.why}. ${c.legend.record} on his T20 record alone`;
  if (c.basis === null) return 'No T20 record yet: from base price and status';
  return `Based on ${c.basis.toLocaleString('en-IN')} T20 match${c.basis === 1 ? '' : 'es'}`;
}

export interface T20Row { code: string; label: string; m: string; runs: string; sr: string; avg: string; wkts: string; econ: string; last: string }

/** The "All T20s" table: one row per competition, most matches first, then the total. */
export function t20Rows(lines: CompLine[] | undefined): { rows: T20Row[]; total: T20Row } | null {
  if (!lines?.length) return null;
  const row = (code: string, label: string, l: number[], last: string): T20Row => ({
    code, label, m: n(l[1]!), runs: n(l[2]!), sr: sr(l[2]!, l[3]!), avg: avg(l[2]!, l[4]!),
    wkts: l[6]! > 0 ? n(l[5]!) : '–', econ: econ(l[7]!, l[6]!), last,
  });
  const yy = (d: number) => `’${String(Math.floor(d / 10000)).padStart(2, '0')}`;
  const rows = lines.map(l => { const c = COMPS[l[0]]!; return row(c.code === 'T20IA' ? 'T20I+' : c.code, c.label, l, yy(l[9])); });
  const sum = lines.reduce<number[]>((a, l) => a.map((x, i) => x + l[i]!), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  return { rows, total: row('All', 'All T20s', sum, '') };
}
