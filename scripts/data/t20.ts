// Every player's T20 record across competitions, as of an auction date, for the ratings and the sim.
//
// Reads Cricsheet ball-by-ball JSON for the IPL, men's T20 internationals, the Syed Mushtaq Ali Trophy
// and the big franchise leagues (see COMPS). For each auction it uses only matches played before the
// auction date, and for each ball it measures what the batter and bowler added against an average
// player in the same competition, season and phase (powerplay, middle, death):
//
//   batting impact  = runs − env runs + W[phase] × (env dismissals − dismissals)     per ball faced
//   bowling impact  = env runs − runs conceded + W[phase] × (wickets − env wickets)  per legal ball
//
// divided by that environment's runs per ball, so a run in a 150-a-side league counts the same as a run
// in a 200-a-side one. W is the run value of a wicket in each phase.
//
// League strength: a player who is IPL-average looks better than average in a weaker competition. For
// each competition we measure that gap (δ, in the same per-ball units) from players who played both, in
// overlapping seasons: his IPL season Y against his matches in the competition in the 12 months from
// 1 March of Y (from the start of that IPL season on, so the form that earned the IPL contract is not
// counted). Each pair is weighted by the harmonic balls, 1 / (1/IPL balls + 1/other balls). Every auction
// gets its own δ from pairs entirely before its date, shrunk towards a prior (PRIOR) so the early
// seasons, with little or no overlap, stay sensible. The factor shown is 1 − δ: what an average ball in
// that competition is worth in IPL terms. scripts/data/build-seasons.ts writes every season's factors to
// data/league-factors.json.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { COMPS as SHARED, type CompCode } from '../../src/data/comps';

/** Competition codes in display order (src/data/comps.ts), with the Cricsheet download folder each comes from. */
const DIRS: Record<CompCode, string> = {
  IPL: 'ipl', T20I: 't20s', T20IA: 't20s', SMAT: 'sma', BBL: 'bbl', PSL: 'psl', CPL: 'cpl', SA20: 'sat', ILT20: 'ilt', MLC: 'mlc', BLAST: 'ntb', LPL: 'lpl', BPL: 'bpl',
};
export const COMPS = SHARED.map(c => ({ ...c, dir: DIRS[c.code] }));
export type Comp = CompCode;
export const COMP_INDEX = Object.fromEntries(COMPS.map((c, i) => [c.code, i])) as Record<Comp, number>;
const IPL = 0;

/** T20Is between two of these count as full internationals; anything else is an associate T20I. */
export const FULL_MEMBERS = new Set(['India', 'Australia', 'England', 'South Africa', 'New Zealand', 'Pakistan', 'Sri Lanka', 'West Indies', 'Bangladesh', 'Zimbabwe', 'Afghanistan', 'Ireland']);

/** Run value of a wicket in the powerplay, middle and death overs. */
export const W = [7.5, 6, 3] as const;
/**
 * The same, for ratings: what a wicket is worth when judging a player rather than simulating a ball. The
 * sim's W is the runs a wicket costs the rest of that innings, which falls to 3 by the death; a rating also
 * credits the batter who doesn't get out (he faces more balls, which is the volume ratings count) and the
 * bowler who takes wickets, so it weighs a wicket the same in every phase. Tuned with scripts/fit-ratings.ts.
 */
export const W_RATE = (process.env.W_RATE ?? '10,10,10').split(',').map(Number) as [number, number, number];
/**
 * For ratings, a batter is measured against what an average one does at the same point: in that phase, having
 * faced that many balls. A new batter in the death overs scores about 1.3 a ball, a set one 1.85, so a flat
 * phase average marks down finishers, who start cold there every time, and flatters openers who are set by
 * then. SET_FROM: the balls faced at which each band starts. The rates per band come from every competition's
 * matches before the date in question (settledAt), shrunk towards the phase average by SET_PRIOR balls.
 */
export const SET_FROM = [0, 5, 10, 20, 30] as const;
const BANDS = SET_FROM.length;
const SET_PRIOR = 500;
const RATE_SETTLED = process.env.RATE_SETTLED !== '0', RATE_FLAT_RUNS = process.env.RATE_FLAT_RUNS !== '0';
/** How much a match outside the IPL counts in a rating's value per match (the IPL is what's being judged). */
export const RATE_OUTSIDE = Number(process.env.RATE_OUTSIDE ?? 0.5);

/**
 * Prior gap to the IPL (δ, per ball) before any overlap: full internationals about level, the big
 * overseas leagues a little below, domestic and associate cricket further. It only steers early seasons;
 * by 2015 every competition with IPL players in it has thousands of overlapping balls.
 */
export const PRIOR: Record<Comp, number> = {
  IPL: 0, T20I: 0.02, T20IA: 0.35, SMAT: 0.12, BBL: 0.06, PSL: 0.06, CPL: 0.08, SA20: 0.05, ILT20: 0.07, MLC: 0.07, BLAST: 0.08, LPL: 0.12, BPL: 0.12,
};
/** How many effective overlapping balls the prior is worth. */
export const PRIOR_BALLS = 2500;
/** Pairs need this many balls on both sides. */
export const PAIR_MIN = 60;

// ---------- reading ----------

interface Delivery {
  batter: string; bowler: string; non_striker?: string; runs: { batter: number; extras: number; total: number };
  extras?: { wides?: number; noballs?: number; byes?: number; legbyes?: number };
  wickets?: { kind: string; player_out: string; fielders?: { name: string }[] }[];
}
export interface CsMatch {
  info: {
    dates: string[]; season: string | number; teams: string[]; players: Record<string, string[]>;
    registry: { people: Record<string, string> }; balls_per_over?: number; overs?: number; gender?: string; event?: { name?: string };
  };
  innings: { team: string; super_over?: boolean; overs: { over: number; deliveries: Delivery[] }[] }[];
}

/** One player's one match: raw counts by phase, in [pp, middle, death] order. */
export interface PM {
  /** Match date as YYYY-MM-DD. */
  date: string;
  c: number;
  /** Environment key (competition + season). */
  env: string;
  team: string;
  /** Batting: runs, balls faced, dismissals by phase; fours, sixes; innings; best score. */
  br: number[]; bb: number[]; bo: number[]; inn: number; hs: number;
  /** Balls faced by phase and band of balls already faced (SET_FROM): phase × bands. */
  bs: number[];
  /** Bowling: runs conceded, legal balls, wickets by phase. */
  wr: number[]; wb: number[]; ww: number[];
  st: number;
  /** A T20 World Cup match (the finals tournament, not the qualifiers). */
  wc?: true;
}

export interface Env {
  rpb: number[]; opb: number[]; epb: number[]; wpb: number[];
  /** Runs per ball over the whole innings, off the bat and conceded. */
  all: { rpb: number; epb: number };
}

/** Scoring and dismissal rates by phase × band of balls faced, relative to the phase's average. */
export interface Settled { runs: number[]; outs: number[] }

/** One match's totals for its environment: [batting runs, balls, outs, bowling runs, legal balls, wickets] × 3 phases. */
interface EnvMatch { date: string; v: number[] }

/** One match's batting by phase × band: [balls, runs, outs] each. */
interface SetMatch { date: string; v: number[] }

export interface T20 {
  /** Cricsheet registry id -> that player's matches, oldest first. */
  people: Map<string, PM[]>;
  /** Every name a registry id appears under. */
  names: Map<string, Set<string>>;
  /** Environment key -> its matches' totals, oldest first (see envAt). */
  env: Map<string, EnvMatch[]>;
  envCache: Map<string, Env>;
  /** Every match's batting by phase and balls faced, oldest first (see settledAt). */
  set: SetMatch[];
  setCache: Map<string, Settled>;
  /** Matches read per competition. */
  matches: number[];
}

const NOT_BOWLER = new Set(['run out', 'retired hurt', 'retired out', 'obstructing the field', 'retired not out']);
const NOT_OUT = new Set(['retired hurt', 'retired not out']);
const z3 = () => [0, 0, 0];

/** Competition of a match from its folder (T20Is split into full members and associates). */
export function compOf(dir: string, m: CsMatch): number {
  if (dir === 't20s') return m.info.teams.every(t => FULL_MEMBERS.has(t)) ? COMP_INDEX.T20I : COMP_INDEX.T20IA;
  const i = COMPS.findIndex(c => c.dir === dir);
  if (i < 0) throw new Error(`unknown competition folder ${dir}`);
  return i;
}

/** The T20 World Cup under its three names; qualifiers have longer ones. */
const WORLD_CUP = /^(ICC Men['’]s T20 World Cup|ICC World Twenty20|World T20)$/;

/** Folds matches into per-player match lines and per-environment totals. Pure: tests feed it made-up matches. */
export function buildT20(matches: { dir: string; m: CsMatch }[]): T20 {
  const people = new Map<string, PM[]>();
  const names = new Map<string, Set<string>>();
  const env = new Map<string, EnvMatch[]>();
  const set: SetMatch[] = [];
  const matchCount = COMPS.map(() => 0);
  const sorted = matches.slice().sort((a, b) => (a.m.info.dates[0]! < b.m.info.dates[0]! ? -1 : a.m.info.dates[0]! > b.m.info.dates[0]! ? 1 : 0));
  for (const { dir, m } of sorted) {
    if (m.info.gender && m.info.gender !== 'male') continue;
    if ((m.info.balls_per_over ?? 6) !== 6 || (m.info.overs ?? 20) > 20) continue;
    const c = compOf(dir, m);
    matchCount[c]!++;
    const key = `${COMPS[c]!.code}|${m.info.season}`;
    const T = { br: z3(), bb: z3(), bo: z3(), wr: z3(), wb: z3(), ww: z3() };
    const S = new Array(9 * BANDS).fill(0) as number[];
    const reg = m.info.registry.people, wc = WORLD_CUP.test(m.info.event?.name ?? '');
    const lines = new Map<string, PM>();
    const line = (name: string, team = ''): PM => {
      const id = reg[name] ?? `name:${name}`;
      let l = lines.get(id);
      if (!l) {
        l = { date: m.info.dates[0]!, c, env: key, team, br: z3(), bb: z3(), bo: z3(), bs: new Array(3 * BANDS).fill(0) as number[], inn: 0, hs: 0, wr: z3(), wb: z3(), ww: z3(), st: 0, ...(wc ? { wc: true as const } : {}) };
        lines.set(id, l);
        let s = names.get(id);
        if (!s) names.set(id, (s = new Set()));
        s.add(name);
      }
      if (team && !l.team) l.team = team;
      return l;
    };
    for (const [team, list] of Object.entries(m.info.players)) for (const n of list) line(n, team);
    for (const inn of m.innings) {
      if (inn.super_over) continue;
      const runs = new Map<string, number>(), faced = new Map<string, number>();
      const band = (n: string, ph: number) => { const k = faced.get(n) ?? 0; let b = BANDS - 1; while (SET_FROM[b]! > k) b--; return ph * BANDS + b; };
      const arrive = (n: string) => { if (!runs.has(n)) { runs.set(n, 0); line(n).inn++; } };
      for (const over of inn.overs) {
        const ph = over.over < 6 ? 0 : over.over >= 15 ? 2 : 1;
        for (const d of over.deliveries) {
          arrive(d.batter);
          if (d.non_striker) arrive(d.non_striker);
          const wide = !!d.extras?.wides, nb = !!d.extras?.noballs;
          const bt = line(d.batter), bw = line(d.bowler);
          bt.br[ph]! += d.runs.batter; T.br[ph]! += d.runs.batter;
          runs.set(d.batter, runs.get(d.batter)! + d.runs.batter);
          const at = band(d.batter, ph);
          S[3 * at + 1]! += d.runs.batter;
          if (!wide) { bt.bb[ph]!++; T.bb[ph]!++; bt.bs[at]!++; S[3 * at]!++; }
          const conceded = d.runs.total - (d.extras?.byes ?? 0) - (d.extras?.legbyes ?? 0);
          bw.wr[ph]! += conceded; T.wr[ph]! += conceded;
          if (!wide && !nb) { bw.wb[ph]!++; T.wb[ph]!++; }
          for (const w of d.wickets ?? []) {
            if (!NOT_OUT.has(w.kind)) { arrive(w.player_out); line(w.player_out).bo[ph]!++; T.bo[ph]!++; S[3 * band(w.player_out, ph) + 2]!++; }
            if (!NOT_BOWLER.has(w.kind)) { bw.ww[ph]!++; T.ww[ph]!++; }
            if (w.kind === 'stumped' && w.fielders?.[0]) line(w.fielders[0].name).st++;
          }
          if (!wide) faced.set(d.batter, (faced.get(d.batter) ?? 0) + 1);
        }
      }
      for (const [n, r] of runs) { const l = line(n); if (r > l.hs) l.hs = r; }
    }
    for (const [id, l] of lines) {
      let list = people.get(id);
      if (!list) people.set(id, (list = []));
      list.push(l);
    }
    let em = env.get(key);
    if (!em) env.set(key, (em = []));
    em.push({ date: m.info.dates[0]!, v: [...T.br, ...T.bb, ...T.bo, ...T.wr, ...T.wb, ...T.ww] });
    set.push({ date: m.info.dates[0]!, v: S });
  }
  return { people, names, env, envCache: new Map(), set, setCache: new Map(), matches: matchCount };
}

/**
 * A competition-season's run environment as known before `before`: its matches up to that date only, so
 * a season in progress at the auction (the Mushtaq Ali Trophy in November, the Big Bash in December)
 * is measured from the games already played.
 */
export function envAt(t: T20, key: string, before: string): Env {
  const ck = `${key}<${before}`;
  const hit = t.envCache.get(ck);
  if (hit) return hit;
  const v = new Array(18).fill(0) as number[];
  for (const m of t.env.get(key) ?? []) { if (m.date >= before) break; for (let i = 0; i < 18; i++) v[i]! += m.v[i]!; }
  const [br, bb, bo, wr, wb, ww] = [0, 3, 6, 9, 12, 15].map(i => v.slice(i, i + 3));
  const e: Env = {
    rpb: br!.map((r, i) => r / Math.max(1, bb![i]!)),
    opb: bo!.map((o, i) => o / Math.max(1, bb![i]!)),
    epb: wr!.map((r, i) => r / Math.max(1, wb![i]!)),
    wpb: ww!.map((w, i) => w / Math.max(1, wb![i]!)),
    all: { rpb: sum(br!) / Math.max(1, sum(bb!)), epb: sum(wr!) / Math.max(1, sum(wb!)) },
  };
  t.envCache.set(ck, e);
  return e;
}

/** How batters score and get out by phase and balls already faced, from every match before `before`. */
export function settledAt(t: T20, before: string): Settled {
  const hit = t.setCache.get(before);
  if (hit) return hit;
  const v = new Array(9 * BANDS).fill(0) as number[];
  for (const m of t.set) { if (m.date >= before) break; for (let i = 0; i < v.length; i++) v[i]! += m.v[i]!; }
  const out: Settled = { runs: [], outs: [] };
  for (let p = 0; p < 3; p++) {
    let B = 0, R = 0, O = 0;
    for (let b = 0; b < BANDS; b++) { const i = 3 * (p * BANDS + b); B += v[i]!; R += v[i + 1]!; O += v[i + 2]!; }
    for (let b = 0; b < BANDS; b++) {
      const i = 3 * (p * BANDS + b), n = v[i]!;
      const rel = (x: number, total: number) => (B > 0 && total > 0 ? (x / (total / B) + SET_PRIOR) / (n + SET_PRIOR) : 1);
      out.runs.push(rel(v[i + 1]!, R)); out.outs.push(rel(v[i + 2]!, O));
    }
  }
  t.setCache.set(before, out);
  return out;
}

/** Reads every competition folder under `root` (one folder per COMPS dir, Cricsheet JSON inside). */
export function readT20(root: string): T20 {
  const out: { dir: string; m: CsMatch }[] = [];
  for (const dir of new Set(COMPS.map(c => c.dir))) {
    const p = join(root, dir);
    if (!existsSync(p)) throw new Error(`missing Cricsheet folder ${p}`);
    for (const f of readdirSync(p)) if (f.endsWith('.json')) out.push({ dir, m: JSON.parse(readFileSync(join(p, f), 'utf8')) as CsMatch });
  }
  return buildT20(out);
}

// ---------- impact ----------

/** Batting and bowling impact of one match line, per phase, in "average balls" (see the header). */
export function impact(l: PM, e: Env): { bat: number[]; bowl: number[] } {
  const bat = [0, 1, 2].map(p => (e.rpb[p]! > 0 ? (l.br[p]! - e.rpb[p]! * l.bb[p]! + W[p]! * (e.opb[p]! * l.bb[p]! - l.bo[p]!)) / e.rpb[p]! : 0));
  const bowl = [0, 1, 2].map(p => (e.epb[p]! > 0 ? (e.epb[p]! * l.wb[p]! - l.wr[p]! + W[p]! * (l.ww[p]! - e.wpb[p]! * l.wb[p]!)) / e.epb[p]! : 0));
  return { bat, bowl };
}

/**
 * The same for ratings: against an average batter in that phase with as many balls behind him (Settled), a
 * wicket at W_RATE, and in balls of the whole innings' scoring rate, so a run counts the same in every phase
 * (dividing by the phase's own rate made a death-overs run worth a quarter less than a powerplay one).
 */
export function ratingImpact(l: PM, e: Env, s: Settled): { bat: number; bowl: number } {
  let bat = 0, bowl = 0;
  for (let p = 0; p < 3; p++) {
    let runs = 0, outs = 0;
    for (let b = 0; b < BANDS; b++) {
      const i = p * BANDS + b, n = l.bs[i]!;
      runs += n * (RATE_SETTLED ? s.runs[i]! : 1); outs += n * (RATE_SETTLED ? s.outs[i]! : 1);
    }
    const rb = RATE_FLAT_RUNS ? e.all.rpb : e.rpb[p]!, rw = RATE_FLAT_RUNS ? e.all.epb : e.epb[p]!;
    if (rb > 0) bat += (l.br[p]! - e.rpb[p]! * runs + W_RATE[p]! * (e.opb[p]! * outs - l.bo[p]!)) / rb;
    if (rw > 0) bowl += (e.epb[p]! * l.wb[p]! - l.wr[p]! + W_RATE[p]! * (l.ww[p]! - e.wpb[p]! * l.wb[p]!)) / rw;
  }
  return { bat, bowl };
}

// ---------- league strength ----------

export interface Factor { code: Comp; bat: number; bowl: number; pairs: { bat: number; bowl: number }; players: number; balls: { bat: number; bowl: number }; raw: { bat: number | null; bowl: number | null } }

/** IPL season of an IPL match date (all IPL seasons are played between March and November). */
const iplYear = (date: string) => Number(date.slice(0, 4));

/**
 * League gaps (δ) as of `before`, from players who played the IPL and the competition in overlapping
 * seasons, using matches before that date only.
 */
export function leagueFactors(t: T20, before: string): Factor[] {
  const acc = COMPS.map(() => ({ bat: { s: 0, h: 0, n: 0, balls: 0 }, bowl: { s: 0, h: 0, n: 0, balls: 0 }, players: new Set<string>() }));
  for (const [id, list] of t.people) {
    // per IPL season: impact and balls; per competition and IPL-season window: the same
    const ipl = new Map<number, { bi: number; bb: number; wi: number; wb: number }>();
    const other = new Map<string, { bi: number; bb: number; wi: number; wb: number }>();
    let hasIpl = false;
    for (const l of list) if (l.c === IPL && l.date < before) { hasIpl = true; break; }
    if (!hasIpl) continue;
    for (const l of list) {
      if (l.date >= before) break;
      const im = impact(l, envAt(t, l.env, before));
      const add = (o: { bi: number; bb: number; wi: number; wb: number }) => {
        o.bi += im.bat[0]! + im.bat[1]! + im.bat[2]!; o.bb += l.bb[0]! + l.bb[1]! + l.bb[2]!;
        o.wi += im.bowl[0]! + im.bowl[1]! + im.bowl[2]!; o.wb += l.wb[0]! + l.wb[1]! + l.wb[2]!;
      };
      if (l.c === IPL) {
        const y = iplYear(l.date);
        if (!ipl.has(y)) ipl.set(y, { bi: 0, bb: 0, wi: 0, wb: 0 });
        add(ipl.get(y)!);
      } else {
        // the window of IPL season Y runs from 1 March of Y to the end of February of Y+1
        const y = Number(l.date.slice(0, 4)) - (l.date.slice(5, 7) < '03' ? 1 : 0);
        const k = `${l.c}|${y}`;
        if (!other.has(k)) other.set(k, { bi: 0, bb: 0, wi: 0, wb: 0 });
        add(other.get(k)!);
      }
    }
    for (const [k, o] of other) {
      const [c, y] = k.split('|').map(Number) as [number, number];
      const i = ipl.get(y);
      if (!i) continue;
      const a = acc[c]!;
      if (i.bb >= PAIR_MIN && o.bb >= PAIR_MIN) {
        const h = 1 / (1 / i.bb + 1 / o.bb);
        a.bat.s += h * (o.bi / o.bb - i.bi / i.bb); a.bat.h += h; a.bat.n++; a.bat.balls += o.bb; a.players.add(id);
      }
      if (i.wb >= PAIR_MIN && o.wb >= PAIR_MIN) {
        const h = 1 / (1 / i.wb + 1 / o.wb);
        a.bowl.s += h * (o.wi / o.wb - i.wi / i.wb); a.bowl.h += h; a.bowl.n++; a.bowl.balls += o.wb; a.players.add(id);
      }
    }
  }
  return COMPS.map((comp, c) => {
    const a = acc[c]!;
    if (c === IPL) return { code: comp.code, bat: 0, bowl: 0, pairs: { bat: 0, bowl: 0 }, players: 0, balls: { bat: 0, bowl: 0 }, raw: { bat: 0, bowl: 0 } };
    const p = PRIOR[comp.code];
    const shrink = (x: { s: number; h: number }) => (x.s + PRIOR_BALLS * p) / (x.h + PRIOR_BALLS);
    return {
      code: comp.code,
      bat: round4(shrink(a.bat)), bowl: round4(shrink(a.bowl)),
      pairs: { bat: a.bat.n, bowl: a.bowl.n }, players: a.players.size,
      balls: { bat: Math.round(a.bat.h), bowl: Math.round(a.bowl.h) },
      raw: { bat: a.bat.h ? round4(a.bat.s / a.bat.h) : null, bowl: a.bowl.h ? round4(a.bowl.s / a.bowl.h) : null },
    };
  });
}

/**
 * The same gaps for ratings, from everyone who moved between any two competitions, not only those with an IPL
 * season: a man who plays the Blast and T20Is ties those two together, and T20Is are tied to the IPL. Each
 * player's year (1 March to the end of February) has one level, each competition one gap, and the gaps are the
 * least-squares fit of impact per ball = level + gap, weighted by balls, in ratingImpact's units. That is ten
 * times the pairs for leagues few IPL players visit, and it doesn't rest on the few the IPL picked from them.
 * Shrunk towards PRIOR by PRIOR_BALLS like leagueFactors(), which the sim's skills keep using.
 */
export function rateFactors(t: T20, before: string): { bat: number; bowl: number; movers: number }[] {
  const settled = settledAt(t, before), n = COMPS.length;
  const side = () => ({ A: COMPS.map(() => new Array<number>(n).fill(0)), b: new Array<number>(n).fill(0) });
  const eq = { bat: side(), bowl: side() }, movers = COMPS.map(() => new Set<string>());
  for (const [id, list] of t.people) {
    if (!list.length || list[0]!.date >= before || list.every(l => l.c === list[0]!.c)) continue;
    const years = new Map<number, Map<number, { bat: number; bb: number; bowl: number; wb: number }>>();
    for (const l of list) {
      if (l.date >= before) break;
      const y = Number(l.date.slice(0, 4)) - (l.date.slice(5, 7) < '03' ? 1 : 0);
      let m = years.get(y);
      if (!m) years.set(y, (m = new Map()));
      let q = m.get(l.c);
      if (!q) m.set(l.c, (q = { bat: 0, bb: 0, bowl: 0, wb: 0 }));
      const im = ratingImpact(l, envAt(t, l.env, before), settled);
      q.bat += im.bat; q.bb += sum(l.bb); q.bowl += im.bowl; q.wb += sum(l.wb);
    }
    for (const m of years.values()) {
      if (m.size < 2) continue;
      for (const [k, v, w] of [['bat', 'bat', 'bb'], ['bowl', 'bowl', 'wb']] as const) {
        const xs = [...m].filter(([, q]) => q[w] >= MOVER_MIN).map(([c, q]) => ({ c, v: q[v] / q[w], w: q[w] }));
        if (xs.length < 2) continue;
        const total = xs.reduce((a, x) => a + x.w, 0), mean = xs.reduce((a, x) => a + x.w * x.v, 0) / total;
        for (const x of xs) {
          movers[x.c]!.add(id);
          eq[k].A[x.c]![x.c]! += x.w; eq[k].b[x.c]! += x.w * (x.v - mean);
          for (const z of xs) eq[k].A[x.c]![z.c]! -= (x.w * z.w) / total;
        }
      }
    }
  }
  const solve = ({ A, b }: ReturnType<typeof side>) => {
    // the IPL's gap is 0; the prior counts as PRIOR_BALLS balls for each of the others
    const M = A.slice(1).map((row, i) => [...row.slice(1).map((v, j) => v + (i === j ? PRIOR_BALLS : 0)), b[i + 1]! + PRIOR_BALLS * PRIOR[COMPS[i + 1]!.code]]);
    for (let i = 0; i < M.length; i++) for (let k = 0; k < M.length; k++) if (k !== i) {
      const f = M[k]![i]! / M[i]![i]!;
      for (let j = i; j <= M.length; j++) M[k]![j]! -= f * M[i]![j]!;
    }
    return [0, ...M.map((row, i) => round4(row[M.length]! / row[i]!))];
  };
  const bat = solve(eq.bat), bowl = solve(eq.bowl);
  return COMPS.map((_, c) => ({ bat: bat[c]!, bowl: bowl[c]!, movers: movers[c]!.size }));
}
/** A competition counts for a player's year with this many balls in it. */
const MOVER_MIN = 30;

// ---------- one player as of an auction ----------

const WEIGHTS = [1, 0.75, 0.55, 0.4, 0.3, 0.22, 0.16];
const DAY = 86_400_000;
/** Recency weight of a match `days` before the auction: full weight for the last year, then less each year. */
export const recency = (days: number) => WEIGHTS[Math.min(Math.floor(days / 365.25), WEIGHTS.length - 1)]!;
/** Balls outside the IPL count for this much towards the sample size (the league adjustment is an estimate). */
export const OUTSIDE_IPL = 0.8;

export interface T20Record {
  /** T20 matches before the auction, all competitions. */
  n: number;
  /** The same matches, recency-weighted: what balls faced and bowled per match are measured against. */
  wm: number;
  /** Recency-weighted, league-adjusted impact per ball by phase; the recency-weighted balls behind each; and the
   *  effective balls for shrinkage (balls outside the IPL count OUTSIDE_IPL each). */
  bat: number[]; batBalls: number[]; batEff: number[];
  bowl: number[]; bowlBalls: number[]; bowlEff: number[];
  /** Share of his bowling done in the middle overs (for pace or spin when his style is unknown). */
  midShare: number; bowled: number;
  stumpings: number;
  /** Per competition, as shown on the player card: [comp index, matches, runs, balls, outs, wickets, balls bowled, runs conceded, best score, last match YYMMDD]. */
  comps: number[][];
}

/**
 * A player's T20 record as of `before` (YYYY-MM-DD), with matches on or after that date ignored.
 * `from` drops matches before it (a peak window); `flat` weights every match the same instead of by recency.
 */
export function recordAt(t: T20, id: string, before: string, factors: Factor[], opts: { from?: string; flat?: boolean } = {}): T20Record | null {
  const list = t.people.get(id);
  if (!list) return null;
  const end = Date.parse(before);
  const bat = z3(), batEff = z3(), bowl = z3(), bowlEff = z3(), batBalls = z3(), bowlBalls = z3();
  const comps = new Map<number, number[]>();
  let n = 0, wm = 0, mid = 0, bowled = 0, st = 0;
  for (const l of list) {
    if (l.date >= before) break;
    if (opts.from && l.date < opts.from) continue;
    n++;
    const k = opts.flat ? 1 : recency((end - Date.parse(l.date)) / DAY);
    wm += k;
    const env = envAt(t, l.env, before);
    const im = impact(l, env);
    const f = factors[l.c]!;
    const q = l.c === IPL ? 1 : OUTSIDE_IPL;
    for (let p = 0; p < 3; p++) {
      bat[p]! += k * (im.bat[p]! - f.bat * l.bb[p]!); batEff[p]! += k * q * l.bb[p]!; batBalls[p]! += k * l.bb[p]!;
      bowl[p]! += k * (im.bowl[p]! - f.bowl * l.wb[p]!); bowlEff[p]! += k * q * l.wb[p]!; bowlBalls[p]! += k * l.wb[p]!;
    }
    const wb = l.wb[0]! + l.wb[1]! + l.wb[2]!;
    bowled += wb; mid += l.wb[1]!;
    st += l.st;
    let c = comps.get(l.c);
    if (!c) comps.set(l.c, (c = [l.c, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    c[1]!++; c[2]! += sum(l.br); c[3]! += sum(l.bb); c[4]! += sum(l.bo); c[5]! += sum(l.ww); c[6]! += wb; c[7]! += sum(l.wr);
    c[8] = Math.max(c[8]!, l.hs);
    c[9] = Number(l.date.slice(2, 4) + l.date.slice(5, 7) + l.date.slice(8, 10));
  }
  if (!n) return null;
  // impact per recency-weighted ball; the effective balls (with the outside-IPL discount) are for shrinkage only
  const per = (s: number[], raw: number[]) => s.map((x, p) => (raw[p]! > 0 ? x / raw[p]! : 0));
  return {
    n, wm,
    bat: per(bat, batBalls), batBalls, batEff,
    bowl: per(bowl, bowlBalls), bowlBalls, bowlEff,
    midShare: bowled ? mid / bowled : 0, bowled, stumpings: st,
    comps: [...comps.values()].sort((a, b) => b[1]! - a[1]! || a[0]! - b[0]!),
  };
}

const sum = (a: number[]) => a[0]! + a[1]! + a[2]!;
const round4 = (x: number) => Math.round(x * 10000) / 10000;

// ---------- finding a player with no IPL record ----------

/** Teams a player turned out for before a date (T20I sides are countries). */
export function teamsBefore(t: T20, id: string, before: string): Set<string> {
  const s = new Set<string>();
  for (const l of t.people.get(id) ?? []) { if (l.date >= before) break; s.add(`${COMPS[l.c]!.code}:${l.team}`); }
  return s;
}
