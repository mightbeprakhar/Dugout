// The practice season: IPL 2026 again (replay.ts), sixty times faster, the same one for everybody. It stands
// still when nobody is there, starts over some time after the final, and a hundred bots play along with teams
// that are random but keep every rule.

import { next, seedFrom } from '../engine/rng';
import { SPEED, gameNow, setPaused, type ClockState } from './clock';
import type { GameCore } from './game';
import type { ReplayMatch } from './replay';
import { BOOSTS, SEASON, elevenError, squadOf, type Boost, type Eleven, type SeasonTeam } from './season';
import { BENCH, BUDGET, GROUPS, LIMITS_XI, SIDE_MAX, XI, groupOf, matchTeamError, type Group, type MatchTeam, type Priced } from './squad';
import { DAY, MIN, istTime } from './time';

/** A day before the first match, which is already open for teams. */
export const PRACTICE_START = istTime('2026-03-27', '15:00');
/** Nobody here for this long: the clock stops until someone comes back. Real time. */
export const IDLE = 10 * MIN;
/** From the end of the final to the next season: long enough for its corrected points and a look at the awards. */
const AFTER = 2 * DAY;

export const practiceClock = (real: number): ClockState => ({ at: PRACTICE_START, real, speed: SPEED, paused: false });
/** The season's time at which everything starts over. */
export const restartAt = (matches: ReplayMatch[]): number => Math.max(...matches.map(m => m.end)) + AFTER;
/** The clock for someone last seen at `seen`: stopped, running again, or as it was. */
export function idle(c: ClockState, seen: number, real: number): ClockState {
  const stop = real - seen > IDLE;
  return stop === c.paused ? c : setPaused(c, stop, real);
}
export const isOverDue = (c: ClockState, matches: ReplayMatch[], real: number): boolean => gameNow(c, real) >= restartAt(matches);

/** Is it open? The setting is a day (it closes as that day starts in India), "off", or anything else for always. */
export function practiceOpen(setting: string | undefined, now: number): boolean {
  if (setting === 'off') return false;
  return !/^\d{4}-\d\d-\d\d$/.test(setting ?? '') || now < istTime(setting!, '00:00');
}

// ---------- random teams ----------

type RngHolder = { rngState: number };
const pick = <T>(r: RngHolder, xs: T[]): T => xs[Math.floor(next(r) * xs.length)]!;
function mixed<T>(r: RngHolder, xs: T[]): T[] {
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next(r) * (i + 1)); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
}

/** `size` players inside the budget, the side limit and the roles, in no particular order. Null if luck runs out. */
export function randomSquad(r: RngHolder, pool: Priced[], size: number, budget: number, side: number, limits: Record<Group, [number, number]>): Priced[] | null {
  const cheap = Math.min(...pool.map(p => p.credits));
  for (let turn = 0; turn < 60; turn++) {
    const out: Priced[] = [], n = { WK: 0, BAT: 0, AR: 0, BOWL: 0 }, sides = new Map<string, number>();
    let money = budget;
    for (const p of mixed(r, pool)) {
      const g = groupOf(p.role), left = size - out.length - 1;
      if (n[g] >= limits[g][1] || (sides.get(p.team) ?? 0) >= side || p.credits + left * cheap > money + 1e-9) continue;
      const owed = GROUPS.reduce((k, x) => k + Math.max(0, limits[x][0] - n[x] - (x === g ? 1 : 0)), 0);
      if (owed > left) continue;
      out.push(p); n[g]++; sides.set(p.team, (sides.get(p.team) ?? 0) + 1); money -= p.credits;
      if (out.length === size) return out;
    }
  }
  return null;
}

/** People captain good players, so bots do too: two of the four dearest. */
const armbands = (r: RngHolder, xi: Priced[]) => { const [c, v] = mixed(r, xi.slice().sort((a, b) => b.credits - a.credits).slice(0, 4)); return { c: c!.id, v: v!.id }; };

export function randomMatchTeam(r: RngHolder, pool: Map<string, Priced>): Omit<MatchTeam, 'at'> | null {
  const all = [...pool.values()], xi = randomSquad(r, all, XI, BUDGET, SIDE_MAX, LIMITS_XI);
  if (!xi) return null;
  const t = { p: xi.map(p => p.id), b: mixed(r, all.filter(p => !xi.includes(p))).slice(0, BENCH).map(p => p.id), ...armbands(r, xi) };
  return matchTeamError(t, pool) ? null : t;
}

function lineUp(r: RngHolder, squad: Priced[]): Eleven | null {
  const xi = randomSquad(r, squad, XI, Infinity, XI, LIMITS_XI);
  return xi && { p: xi.map(p => p.id), b: squad.filter(p => !xi.includes(p)).map(p => p.id), ...armbands(r, xi) };
}
export function randomSeasonTeam(r: RngHolder, pool: Map<string, Priced>): Eleven | null {
  const squad = randomSquad(r, [...pool.values()], SEASON.squad, SEASON.budget, SEASON.side, SEASON.roles);
  return squad && lineUp(r, squad);
}
/** The same squad with up to `n` players changed for others of their role, and a new eleven. */
export function randomTransfers(r: RngHolder, had: SeasonTeam, pool: Map<string, Priced>, n: number): Eleven | null {
  const squad = squadOf(had).flatMap(id => pool.get(id) ?? []);
  let bank = had.bank;
  for (let i = 0; i < n; i++) {
    const out = pick(r, squad), into = mixed(r, [...pool.values()]).find(p => groupOf(p.role) === groupOf(out.role) && !squad.includes(p) && p.credits <= bank + out.credits + 1e-9 && squad.filter(x => x !== out && x.team === p.team).length < SEASON.side);
    if (!into) continue;
    squad[squad.indexOf(out)] = into;
    bank += out.credits - into.credits;
  }
  const t = lineUp(r, squad);
  return t && !elevenError(t, pool) ? t : null;
}

// ---------- the bots ----------

export const BOTS = 100;
const NAMES = 'Yorker,Googly,Doosra,Slog Sweep,Cover Drive,Gully,Silly Point,Bouncer,Maiden,Nightwatch,Reverse Swing,Leg Glance,Square Cut,Long Hop,Full Toss,Hat Trick,Powerplay,Third Man,Mid Wicket,Tailender'.split(',');
export const botId = (i: number): string => `bot${i}`;
const botName = (i: number): string => { const n = NAMES[(i - 1) % NAMES.length]!, k = Math.floor((i - 1) / NAMES.length); return `Bot ${n}${k ? ` ${k + 1}` : ''}`; };

/** Enter whatever has opened since the last time. Saves go through the game's own checks, as anyone's do. */
export function playBots(g: GameCore, seed: string): void {
  const done = g.s.get<string[]>('bots') ?? [], was = done.length, r = (what: string): RngHolder => ({ rngState: seedFrom(`${seed}:${what}`) });
  const each = (f: (u: string, i: number) => void) => { for (let i = 1; i <= BOTS; i++) f(botId(i), i); };
  if (!done.includes('names')) { each((u, i) => g.meet({ id: u, name: botName(i) })); done.push('names'); }
  for (const f of g.fixtures) {
    if (done.includes(f.id) || g.editable(f.id)) continue;
    const pool = g.pool(f.id), rng = r(f.id);
    if (!pool) continue;
    // a few of them forget
    each(u => { if (next(rng) < 0.92) { const t = randomMatchTeam(rng, pool); if (t) g.enter(u, f.id, t); } });
    done.push(f.id);
  }
  const w = g.season.open();
  if (w && !done.includes(`w${w.n}`)) {
    const pool = g.season.pool(), rng = r(`w${w.n}`);
    each(u => {
      const had = g.season.team(u), x = next(rng);
      if (!had) { const t = x < 0.9 ? randomSeasonTeam(rng, pool) : null; if (t) g.season.enter(u, t, null); return; }
      if (x > 0.5) return; // leaves it as it is this week
      const boost: Boost | null = x < 0.06 ? BOOSTS.find(b => had.boosts[b] === undefined) ?? null : null;
      const t = randomTransfers(rng, had, pool, boost === 'wild' || boost === 'hit' ? 5 : 1 + Math.floor(next(rng) * 2));
      if (t) g.season.enter(u, t, boost); // refused if it breaks a rule: then the old team plays on
    });
    done.push(`w${w.n}`);
  }
  if (done.length !== was) g.s.set('bots', done);
}
