// CricketData.org's API (v1) → fixtures, XIs and Cards.
//
// SWITCHED OFF. Their terms don't allow this use without written permission (docs/fantasy-feed.md), so nothing
// here has been run against the real service. The response shapes come from their published samples and docs,
// and the tests and the practice season feed it made-up responses of that shape (replay.ts). Check them
// against one real response of each kind before switching it on.

import type { CallKind } from './budget';
import type { Register } from './names';
import { byName } from './names';
import { teamId } from './teams';
import type { Card, CardPlayer, Fixture, InningsLine } from './types';

/** Anything that answers like the API: the API itself, or the practice season's stand-in. */
export interface LiveSource { call(kind: CallKind, id: string): Promise<unknown> }

const PATH: Record<CallKind, string> = { schedule: 'series_info', squads: 'match_squad', scorecard: 'match_scorecard' };

/** The real thing. Only the Worker makes one, and only with both the key and the switch (party/fantasy.ts). */
export const cricketData = (key: string, get: typeof fetch = fetch): LiveSource => ({
  async call(kind, id) {
    const r = await get(`https://api.cricapi.com/v1/${PATH[kind]}?${new URLSearchParams({ apikey: key, id })}`, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  },
});

type Obj = Record<string, unknown>;
const obj = (x: unknown): Obj => (x && typeof x === 'object' && !Array.isArray(x) ? x as Obj : {});
const arr = (x: unknown): Obj[] => (Array.isArray(x) ? x.map(obj) : []);
const str = (x: unknown): string => (typeof x === 'string' ? x : '');
const num = (x: unknown): number => { const n = Number(x); return Number.isFinite(n) && n >= 0 ? n : 0; };
/** "3.4" overs → 22 balls. */
export const oversToBalls = (o: unknown): number => { const n = num(o), whole = Math.floor(n + 1e-9); return whole * 6 + Math.round((n - whole) * 10); };

/** The answer's `data`, or an error saying why there is none. */
export function dataOf(answer: unknown): { data: unknown; hits?: number } {
  const a = obj(answer), hits = Number(obj(a.info).hitsToday);
  if (a.status !== 'success') throw new Error(`CricketData: ${str(a.reason) || str(a.status) || 'no answer'}`.slice(0, 200));
  return { data: a.data, ...(Number.isFinite(hits) ? { hits } : {}) };
}

// ---------- the schedule ----------

export type Scheduled = Pick<Fixture, 'label' | 'start' | 'home' | 'away' | 'venue' | 'cd'> & { no?: number };

/** "Chennai Super Kings vs Mumbai Indians, 12th Match, Indian Premier League 2027" → "Match 12". */
export function labelOf(name: string): { label: string; no?: number } {
  const n = /\b(\d{1,2})(?:st|nd|rd|th) match\b/i.exec(name) ?? /\bmatch (\d{1,2})\b/i.exec(name);
  if (n) return { label: `Match ${Number(n[1])}`, no: Number(n[1]) };
  const q = /\bqualifier (\d)/i.exec(name);
  if (q) return { label: `Qualifier ${q[1]}`, no: q[1] === '1' ? 71 : 73 };
  if (/\beliminator\b/i.test(name)) return { label: 'Eliminator', no: 72 };
  if (/\bfinal\b/i.test(name)) return { label: 'Final', no: 74 };
  return { label: 'Match' };
}

export function parseSchedule(data: unknown): Scheduled[] {
  const out: Scheduled[] = [];
  for (const m of arr(obj(data).matchList)) {
    const gmt = str(m.dateTimeGMT), start = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(gmt) ? gmt : `${gmt}Z`);
    if (!str(m.id) || !Number.isFinite(start)) continue;
    const [a, b] = Array.isArray(m.teams) ? (m.teams as unknown[]).map(t => teamId(str(t))) : [];
    out.push({ ...labelOf(str(m.name)), start, home: a ?? null, away: b ?? null, venue: str(m.venue).slice(0, 80), cd: str(m.id) });
  }
  return out.sort((x, y) => x.start - y.start);
}

// ---------- squads and XIs ----------

/** Who is in each XI, once both are out; null while the answer is still the full squads. */
export function parseXI(data: unknown, fx: Fixture, reg: Register, now: number): CardPlayer[] | null {
  const out: CardPlayer[] = [];
  for (const t of arr(data)) {
    const team = teamId(str(t.teamName) || str(t.shortname));
    if (!team || (team !== fx.home && team !== fx.away)) continue;
    const list = arr(t.players);
    if (list.length !== 11) return null;
    for (const p of list) { const id = reg.match('cricketdata', str(p.id), str(p.name), team, now, fx.id); if (id) out.push({ id, team, xi: true }); }
  }
  return new Set(out.map(p => p.team)).size === 2 ? out : null;
}

// ---------- the scorecard ----------

/** A name inside a dismissal, often only a surname: "run out (Jadeja/Dhoni)". */
function fielder(reg: Register, raw: string, team: string): string | null {
  const name = raw.replace(/[†*]/g, '').trim();
  const full = byName(reg.players, name, team);
  if (full) return full.id;
  const w = name.toLowerCase().split(/\s+/).at(-1);
  const hits = reg.players.filter(p => p.team === team && p.name.toLowerCase().split(/\s+/).includes(w!));
  return hits.length === 1 ? hits[0]!.id : null;
}

export function parseScorecard(data: unknown, fx: Fixture, reg: Register, now: number, xi?: CardPlayer[]): Card {
  const d = obj(data), sides = [fx.home, fx.away] as string[];
  const players = new Map<string, CardPlayer>((xi ?? []).map(p => [p.id, { id: p.id, team: p.team, ...(p.xi ? { xi: true } : {}), ...(p.sub ? { sub: p.sub } : {}) } as CardPlayer]));
  const known = !!xi?.length;
  // someone on the card who wasn't in the XI came in as the Impact Player
  const at = (id: string, team: string): CardPlayer => { let p = players.get(id); if (!p) players.set(id, (p = { id, team, ...(known ? { sub: 'impact' as const } : { xi: true as const }) })); return p; };
  const who = (x: unknown, team: string): CardPlayer | null => { const o = obj(x), id = reg.match('cricketdata', str(o.id), str(o.name), team, now, fx.id); return id ? at(id, team) : null; };
  /** A fielder scores only if he is in the match: a sub fielder isn't, unless he is in the XI or came in. */
  const inMatch = (id: string | null) => (id ? players.get(id) ?? null : null);
  const field = (p: CardPlayer) => (p.field ??= { catches: 0, stumpings: 0, direct: 0, shared: 0 });

  const innings: InningsLine[] = [];
  const isSuper = (name: string) => /super over/i.test(name);
  for (const s of arr(d.score)) {
    const team = teamId(str(s.inning));
    if (team && !isSuper(str(s.inning)) && innings.length < 2) innings.push({ team, runs: num(s.r), wickets: num(s.w), balls: oversToBalls(s.o) });
  }
  const cards = arr(d.scorecard).filter(i => !isSuper(str(i.inning))).slice(0, 2);
  // everyone who batted or bowled first, so a fielder's surname can find an Impact Player too
  for (const inn of cards) {
    const team = teamId(str(inn.inning)), other = sides.find(s => s !== team)!;
    if (!team) continue;
    for (const b of arr(inn.batting)) {
      const p = who(b.batsman, team);
      if (!p) continue;
      const how = `${str(b.dismissal)} ${str(b['dismissal-text'])}`.toLowerCase();
      const out = !/not out|retired hurt|batting/.test(how) && how.trim() !== '';
      p.bat = { runs: num(b.r), balls: num(b.b), fours: num(b['4s']), sixes: num(b['6s']), out };
    }
    for (const b of arr(inn.bowling)) {
      const p = who(b.bowler, other);
      if (p) p.bowl = { balls: oversToBalls(b.o), runs: num(b.r), wickets: num(b.w), blbw: 0, maidens: num(b.m) };
    }
  }
  for (const inn of cards) {
    const team = teamId(str(inn.inning)), other = sides.find(s => s !== team)!;
    if (!team) continue;
    for (const b of arr(inn.batting)) {
      const kind = str(b.dismissal).toLowerCase(), text = str(b['dismissal-text']);
      if (/^(bowled|lbw)$/.test(kind) || (!kind && /^(lbw )?b /i.test(text))) {
        const o = obj(b.bowler), id = reg.match('cricketdata', str(o.id), str(o.name), other, now, fx.id), p = inMatch(id);
        if (p?.bowl) p.bowl.blbw++;
      }
      const ro = /run ?out\s*\(([^)]*(?:\([^)]*\))?[^)]*)\)/i.exec(text);
      if (ro) {
        const names = ro[1]!.split('/').map(n => n.trim()).filter(Boolean);
        for (const n of names) {
          const p = inMatch(fielder(reg, n.replace(/^\[?sub\]?(?=[\s(])\s*\(?|\)$/gi, ''), other));
          if (p) { if (names.length === 1) field(p).direct++; else field(p).shared++; }
        }
      }
    }
    for (const c of arr(inn.catching)) {
      const o = obj(c.catcher), id = reg.match('cricketdata', str(o.id), str(o.name), other, now, fx.id), p = inMatch(id);
      if (!p || !(num(c.catch) + num(c.cb) + num(c.stumped))) continue;
      const f = field(p);
      f.catches += num(c.catch) + num(c.cb);
      f.stumpings += num(c.stumped);
    }
  }

  const status = str(d.status), over = d.matchEnded === true, played = innings.some(i => i.balls > 0 || i.runs > 0);
  const toss = teamId(str(d.tossWinner));
  return {
    match: fx.id, source: 'live', at: now, innings, players: [...players.values()], ...(known ? { xi: true } : {}),
    status: over ? (played ? 'done' : 'void') : played || d.matchStarted === true ? 'live' : known ? 'toss' : 'upcoming',
    ...(over && status ? { result: status.slice(0, 120) } : {}),
    ...(toss ? { toss: `${toss} won the toss and chose to ${/bat/i.test(str(d.tossChoice)) ? 'bat' : 'field'}` } : {}),
  };
}
