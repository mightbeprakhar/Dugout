// Readers for the raw sources behind the past-season data. See scripts/data/README.md for where each comes from.
// Everything here is read-only input; build-seasons.ts turns it into data/seasons/<year>/*.json.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// ---------- CSV ----------

export function readCsv(path: string): Record<string, string>[] {
  const text = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(x => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head!.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

// ---------- names ----------

export function norm(name: string): string {
  return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.'’`-]/g, ' ').replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();
}

export function slug(name: string): string {
  return norm(name).replace(/ /g, '-');
}

// ---------- franchises ----------

/** Franchise keys stay the same across renames, so stats and RTM follow the franchise. */
export const FRANCHISE_OF_CRICSHEET: Record<string, string> = {
  'Chennai Super Kings': 'CSK', 'Mumbai Indians': 'MI', 'Royal Challengers Bangalore': 'RCB', 'Royal Challengers Bengaluru': 'RCB',
  'Kolkata Knight Riders': 'KKR', 'Sunrisers Hyderabad': 'SRH', 'Rajasthan Royals': 'RR', 'Delhi Daredevils': 'DC', 'Delhi Capitals': 'DC',
  'Kings XI Punjab': 'PBKS', 'Punjab Kings': 'PBKS', 'Gujarat Titans': 'GT', 'Lucknow Super Giants': 'LSG', 'Deccan Chargers': 'DCH',
  'Kochi Tuskers Kerala': 'KTK', 'Pune Warriors': 'PWI', 'Rising Pune Supergiants': 'RPS', 'Rising Pune Supergiant': 'RPS', 'Gujarat Lions': 'GL',
};

export const FRANCHISE_OF_NAME: Record<string, string> = { ...FRANCHISE_OF_CRICSHEET, 'Royal Challengers Bengaluru ': 'RCB' };

/** Season team id (as the game shows it) to franchise key. */
export const franchiseOf = (id: string) => (id === 'DD' ? 'DC' : id === 'KXIP' ? 'PBKS' : id);

// ---------- Cricsheet ----------

export interface BatLine { r: number; b: number; o: number; inn: number; f4: number; s6: number }
export interface BowlLine { b: number; r: number; w: number; mid: number; pp: number; death: number }
/** The stat-sheet extras per season: batting by phase and position, bowling by phase, best figures, fielding. */
export interface Card {
  i50: number; i100: number; hs: number; dotF: number;
  /** Batting runs and balls by phase: powerplay, middle, death. */
  bR: [number, number, number]; bB: [number, number, number];
  posSum: number; posN: number;
  dotB: number;
  /** Runs conceded by phase (balls are BowlLine pp/mid/death). */
  wR: [number, number, number];
  bestW: number; bestR: number;
  ct: number; st: number;
}
export interface PlayerSeason { m: number; bat: BatLine; bowl: BowlLine; teams: Set<string>; keep: number; card: Card }
export interface CsPerson { id: string; names: Set<string>; seasons: Map<number, PlayerSeason> }
export interface VenueSeason { runs: number; balls: number; matches: number }

export interface Cricsheet {
  people: Map<string, CsPerson>;
  byName: Map<string, Set<string>>; // normalised cricsheet name -> ids
  league: Map<number, { bat: BatLine; bowl: BowlLine }>;
  venues: Map<string, Map<number, VenueSeason>>;
  /** Every match: season, the two franchises, and the playoff stage (none for league games). */
  fixtures: { year: number; teams: [string, string]; stage?: string }[];
  /** Completed first innings per season (20 overs or all out, no rain rule): total runs and count. */
  firstInnings: Map<number, { runs: number; wkts: number; n: number }>;
}

const emptyBat = (): BatLine => ({ r: 0, b: 0, o: 0, inn: 0, f4: 0, s6: 0 });
const emptyBowl = (): BowlLine => ({ b: 0, r: 0, w: 0, mid: 0, pp: 0, death: 0 });
const emptyCard = (): Card => ({ i50: 0, i100: 0, hs: 0, dotF: 0, bR: [0, 0, 0], bB: [0, 0, 0], posSum: 0, posN: 0, dotB: 0, wR: [0, 0, 0], bestW: 0, bestR: 0, ct: 0, st: 0 });
const PHASE = { pp: 0, mid: 1, death: 2 } as const;
const NOT_BOWLER = new Set(['run out', 'retired hurt', 'retired out', 'obstructing the field', 'retired not out']);

/** IPL season of a Cricsheet match ("2007/08" means the 2008 season). */
export function seasonYear(s: string | number): number {
  const t = String(s);
  if (t.includes('/')) { const a = Number(t.slice(0, 4)); return t === '2009/10' ? 2010 : t === '2020/21' ? 2020 : a + 1; }
  return Number(t);
}

interface Delivery {
  batter: string; bowler: string; non_striker?: string; runs: { batter: number; extras: number; total: number };
  extras?: { wides?: number; noballs?: number; byes?: number; legbyes?: number };
  wickets?: { kind: string; player_out: string }[];
}
interface Match {
  info: { season: string | number; venue: string; city?: string; teams: string[]; players: Record<string, string[]>; registry: { people: Record<string, string> }; event?: { stage?: string }; outcome?: { method?: string } };
  innings: { team: string; super_over?: boolean; overs: { over: number; deliveries: Delivery[] }[] }[];
}

export function readCricsheet(dir: string): Cricsheet {
  const people = new Map<string, CsPerson>();
  const byName = new Map<string, Set<string>>();
  const league = new Map<number, { bat: BatLine; bowl: BowlLine }>();
  const venues = new Map<string, Map<number, VenueSeason>>();
  const fixtures: Cricsheet['fixtures'] = [];
  const firstInnings: Cricsheet['firstInnings'] = new Map();
  const files = readdirSync(dir).filter(f => f.endsWith('.json'));
  for (const f of files) {
    const m = JSON.parse(readFileSync(join(dir, f), 'utf8')) as Match;
    const year = seasonYear(m.info.season);
    const reg = m.info.registry.people;
    const ps = (name: string): PlayerSeason => {
      const id = reg[name] ?? `name:${name}`;
      let p = people.get(id);
      if (!p) { p = { id, names: new Set(), seasons: new Map() }; people.set(id, p); }
      if (!p.names.has(name)) {
        p.names.add(name);
        const k = norm(name);
        if (!byName.has(k)) byName.set(k, new Set());
        byName.get(k)!.add(id);
      }
      let s = p.seasons.get(year);
      if (!s) { s = { m: 0, bat: emptyBat(), bowl: emptyBowl(), teams: new Set(), keep: 0, card: emptyCard() }; p.seasons.set(year, s); }
      return s;
    };
    for (const [team, list] of Object.entries(m.info.players)) {
      const fr = FRANCHISE_OF_CRICSHEET[team] ?? team;
      for (const name of list) { const s = ps(name); s.m++; s.teams.add(fr); }
    }
    const fr2 = m.info.teams.map(t => FRANCHISE_OF_CRICSHEET[t] ?? t) as [string, string];
    fixtures.push({ year, teams: fr2, ...(m.info.event?.stage ? { stage: m.info.event.stage } : {}) });
    const first = m.innings[0];
    if (first && !first.super_over && !m.info.outcome?.method) {
      let r = 0, w = 0;
      for (const o of first.overs) for (const d of o.deliveries) { r += d.runs.total; w += d.wickets?.length ?? 0; }
      if (first.overs.length >= 20 || w >= 10) {
        const fi = firstInnings.get(year) ?? { runs: 0, wkts: 0, n: 0 };
        fi.runs += r; fi.wkts += w; fi.n++;
        firstInnings.set(year, fi);
      }
    }
    let lg = league.get(year);
    if (!lg) { lg = { bat: emptyBat(), bowl: emptyBowl() }; league.set(year, lg); }
    const vKey = venueKey(m.info.venue, m.info.city);
    if (!venues.has(vKey)) venues.set(vKey, new Map());
    const vs = venues.get(vKey)!;
    if (!vs.has(year)) vs.set(year, { runs: 0, balls: 0, matches: 0 });
    const vy = vs.get(year)!;
    vy.matches++;
    const figures = new Map<string, { w: number; r: number }>(); // bowling figures in this match
    for (const inn of m.innings) {
      if (inn.super_over) continue;
      const battedThisInnings = new Set<string>();
      const inningsRuns = new Map<string, number>();
      const arrive = (name: string) => {
        if (battedThisInnings.has(name)) return;
        battedThisInnings.add(name);
        const s = ps(name);
        s.bat.inn++; lg.bat.inn++;
        s.card.posSum += battedThisInnings.size; s.card.posN++;
        inningsRuns.set(name, 0);
      };
      for (const over of inn.overs) {
        const phase = over.over < 6 ? 'pp' : over.over >= 15 ? 'death' : 'mid';
        const ph = PHASE[phase];
        for (const d of over.deliveries) {
          const wide = !!d.extras?.wides, nb = !!d.extras?.noballs;
          // the non-striker is in too, from the first ball he's at the crease
          arrive(d.batter);
          if (d.non_striker) arrive(d.non_striker);
          const bs = ps(d.batter), bw = ps(d.bowler);
          const bat = bs.bat, bowl = bw.bowl;
          if (!wide) { bat.b++; lg.bat.b++; bs.card.bB[ph]++; if (d.runs.batter === 0) bs.card.dotF++; }
          bat.r += d.runs.batter; lg.bat.r += d.runs.batter;
          bs.card.bR[ph] += d.runs.batter;
          inningsRuns.set(d.batter, (inningsRuns.get(d.batter) ?? 0) + d.runs.batter);
          if (d.runs.batter === 4) { bat.f4++; lg.bat.f4++; }
          if (d.runs.batter === 6) { bat.s6++; lg.bat.s6++; }
          const conceded = d.runs.total - (d.extras?.byes ?? 0) - (d.extras?.legbyes ?? 0);
          bowl.r += conceded; lg.bowl.r += conceded;
          bw.card.wR[ph] += conceded;
          if (!wide && !nb) { bowl.b++; lg.bowl.b++; bowl[phase]++; vy.balls++; if (conceded === 0) bw.card.dotB++; }
          vy.runs += d.runs.total;
          const fig = figures.get(d.bowler) ?? { w: 0, r: 0 };
          fig.r += conceded;
          for (const w of d.wickets ?? []) {
            if (w.kind !== 'retired hurt' && w.kind !== 'retired not out') {
              arrive(w.player_out);
              const out = ps(w.player_out).bat; out.o++; lg.bat.o++;
            }
            if (!NOT_BOWLER.has(w.kind)) { bowl.w++; lg.bowl.w++; fig.w++; }
            const fielder = fieldersOf(w)[0];
            if (w.kind === 'stumped' && fielder) { const k = ps(fielder); k.keep++; k.card.st++; }
            else if (w.kind === 'caught' && fielder) ps(fielder).card.ct++;
            else if (w.kind === 'caught and bowled') bw.card.ct++;
          }
          figures.set(d.bowler, fig);
        }
      }
      for (const [name, r] of inningsRuns) {
        const c = ps(name).card;
        if (r >= 100) c.i100++; else if (r >= 50) c.i50++;
        if (r > c.hs) c.hs = r;
      }
    }
    for (const [name, f] of figures) {
      const c = ps(name).card;
      if (f.w > c.bestW || (f.w === c.bestW && (f.r < c.bestR || (c.bestW === 0 && c.bestR === 0)))) { c.bestW = f.w; c.bestR = f.r; }
    }
  }
  people.delete(`name:`);
  return { people, byName, league, venues, fixtures, firstInnings };
}

function fieldersOf(w: { kind: string; player_out: string; fielders?: { name: string }[] }): string[] {
  return (w.fielders ?? []).map(f => f.name);
}

/** Cricsheet venue names vary by season ("Wankhede Stadium" / "Wankhede Stadium, Mumbai"). */
export function venueKey(venue: string, city?: string): string {
  const v = venue.toLowerCase();
  const rules: [RegExp, string][] = [
    [/chidambaram|chepauk/, 'chepauk'], [/wankhede/, 'wankhede'], [/brabourne/, 'brabourne'], [/dr dy patil|d\.?y\.? patil/, 'dypatil'],
    [/chinnaswamy/, 'chinnaswamy'], [/eden gardens/, 'eden'], [/rajiv gandhi|uppal/, 'uppal'], [/sawai mansingh/, 'sms'],
    [/feroz shah kotla|arun jaitley/, 'kotla'], [/punjab cricket association|is bindra|mohali/, 'pca'], [/yadavindra|mullanpur/, 'mullanpur'],
    [/narendra modi|sardar patel|motera/, 'motera'], [/ekana|vajpayee/, 'ekana'], [/maharashtra cricket|subrata roy|gahunje/, 'mca'],
    [/sheikh zayed|zayed cricket/, 'abudhabi'], [/dubai international/, 'dubai'], [/sharjah/, 'sharjah'], [/holkar/, 'holkar'],
    [/barsapara/, 'guwahati'], [/hpca|dharamsala/, 'dharamsala'], [/aca-vdca|ys rajasekhara|visakhapatnam/, 'vizag'],
  ];
  for (const [re, key] of rules) if (re.test(v)) return key;
  return (city ?? venue).toLowerCase().replace(/[^a-z]+/g, '-');
}

// ---------- Cricsheet name matching ----------

const INITIALS = /^[A-Z]{1,4}$/;
const COMMON = new Set(['singh', 'kumar', 'sharma', 'yadav', 'khan', 'patel', 'ahmed', 'ali', 'mishra', 'pandey', 'gupta', 'chahar', 'pandya', 'thakur', 'nair', 'reddy', 'chaudhary', 'rana', 'iyer', 'jadhav', 'malik', 'shah', 'raj', 'verma', 'tiwari', 'jain']);

export interface MatchContext { year: number; franchise?: string; prevFranchise?: string }

/**
 * Find the Cricsheet person for a full name ("Ruturaj Gaikwad" -> "RD Gaikwad").
 * Scores name agreement, then prefers someone who played for the franchise around that season.
 * Returns null when nobody fits well enough or two people fit equally well. `someoneElse` rules a person out
 * whose full name is known to be another (people.ts clash()).
 */
export function matchPerson(cs: Cricsheet, fullName: string, ctx: MatchContext, aliases: Record<string, string> = {}, someoneElse: (p: CsPerson) => boolean = () => false): CsPerson | null {
  const alias = aliases[norm(fullName)];
  if (alias) {
    const ids = cs.byName.get(norm(alias));
    if (ids?.size === 1) return cs.people.get([...ids][0]!)!;
  }
  const F = norm(fullName).split(' ');
  const scored: { p: CsPerson; s: number }[] = [];
  const seen = new Set<string>();
  const consider = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const p = cs.people.get(id)!;
    let best = 0;
    for (const n of p.names) best = Math.max(best, nameScore(F, n));
    if (!best || someoneElse(p)) return;
    let ctxScore = 0;
    const near = [ctx.year - 1, ctx.year, ctx.year - 2, ctx.year - 3, ctx.year + 1];
    if ([...p.seasons.keys()].some(y => y < ctx.year)) ctxScore = 1;
    for (const y of near) {
      const s = p.seasons.get(y);
      if (!s) continue;
      ctxScore = Math.max(ctxScore, 2);
      if (ctx.franchise && s.teams.has(ctx.franchise) && (y === ctx.year || y === ctx.year + 1)) ctxScore = Math.max(ctxScore, 5);
      if (ctx.prevFranchise && s.teams.has(ctx.prevFranchise) && y < ctx.year) ctxScore = Math.max(ctxScore, 5);
    }
    const anyBefore = [...p.seasons.keys()].some(y => y <= ctx.year + 1);
    if (!anyBefore) return;
    scored.push({ p, s: best + ctxScore });
  };
  const surname = F[F.length - 1]!;
  for (const [k, ids] of cs.byName) {
    if (!k.endsWith(surname) && !k.split(' ').includes(F[0]!)) continue;
    for (const id of ids) consider(id);
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.s - a.s);
  const top = scored[0]!;
  if (scored[1] && scored[1].s === top.s) return null;
  const need = COMMON.has(surname) ? 11 : 7;
  return top.s >= need ? top.p : null;
}

/** Do two words read as the same name? The same, short for it (Matt, Matthew), or a slip in the spelling (Nitish, Nithish). */
export function alike(a: string, b: string): boolean {
  if (a === b) return true;
  const n = Math.min(a.length, b.length);
  if (n < 3) return n === 1 && a[0] === b[0];
  if (a.startsWith(b) || b.startsWith(a)) return true;
  return n >= 5 && a[0] === b[0] && edits(a, b) <= (n >= 7 ? 2 : 1);
}
function edits(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length]!;
}

export function nameScore(F: string[], csName: string): number {
  const fn = F.join(' ');
  const n = norm(csName);
  if (n === fn) return 10;
  const raw = csName.trim().split(/\s+/);
  if (raw.length >= 2 && INITIALS.test(raw[0]!)) {
    const ini = raw[0]!.toLowerCase();
    const rest = norm(raw.slice(1).join(' ')).split(' ');
    const tailOk = rest.length <= F.length && rest.every((t, i) => F[F.length - rest.length + i] === t);
    if (!tailOk) return 0;
    const given = F.slice(0, F.length - rest.length);
    if (!given.length) return 4;
    if (given[0]![0] === ini[0]) return ini.length >= 2 && given[1] && given[1][0] !== ini[1] ? 5 : 6;
    // "Sai Sudharsan" vs "B Sai Sudharsan": surname-like given names
    return 0;
  }
  // full-name forms: "Mohammed Siraj" vs "Mohammad Siraj", or extra middle names
  const C = n.split(' ');
  if (C.length < 2) return 0; // one word ("Aditya", "Bracewell") says too little
  if (C[C.length - 1] === F[F.length - 1] && alike(C[0]!, F[0]!)) return 6; // the first name too: Adhitya Shetty is not Abhilash Shetty
  if (C.length < F.length && C.every(t => F.includes(t))) return 5;
  if (F.length < C.length && F.every(t => C.includes(t))) return 5;
  return 0;
}
