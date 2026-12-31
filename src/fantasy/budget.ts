// The call budget. CricketData counts calls per day; this decides when each one is made, so a day's matches
// share what there is and the limit is never passed. Pure: the feed asks what is due and reports what it spent.

import { MIN, utcDay } from './time';

export type CallKind = 'schedule' | 'squads' | 'scorecard';
export const LIMITS = [100, 2000, 10_000] as const;
export type Limit = (typeof LIMITS)[number];

export interface Plan {
  limit: Limit;
  /** What one call of each kind costs. CricketData's fantasy calls (squads, scorecard) cost 10 on the free plan and 1 on paid ones. */
  cost: Record<CallKind, number>;
  /** Kept back for retries. */
  reserve: number;
  /** Never ask for one match's scorecard more often than this. */
  minGap: number;
}

export const PLANS: Record<Limit, Plan> = {
  100: { limit: 100, cost: { schedule: 1, squads: 10, scorecard: 10 }, reserve: 10, minGap: MIN },
  2000: { limit: 2000, cost: { schedule: 1, squads: 1, scorecard: 1 }, reserve: 10, minGap: MIN / 2 },
  10000: { limit: 10_000, cost: { schedule: 1, squads: 1, scorecard: 1 }, reserve: 10, minGap: MIN / 4 },
};

/** How long a T20 takes, start to finish, with some to spare; one that runs over gets this much more at a time. */
export const MATCH_MS = 225 * MIN;
const OVERRUN = 15 * MIN;
/** The toss is half an hour before the start. Ask for the XIs soon after, and once more if they weren't out. */
const SQUAD_AT = [-25 * MIN, -5 * MIN];
const RETRY_GAP = MIN;

/** What has been spent today. */
export interface Day {
  day: string;
  used: number;
  /** Spent from the reserve. */
  retries: number;
  schedule: boolean;
  /** Squad calls made and the last scorecard call, per match. */
  squads: Record<string, number>;
  polled: Record<string, number>;
  /** A call that failed, to be made again. */
  retry?: { kind: CallKind; match?: string; at: number };
}
export const newDay = (now: number): Day => ({ day: utcDay(now), used: 0, retries: 0, schedule: false, squads: {}, polled: {} });

export interface PlanMatch { id: string; start: number; /** XIs known. */ xi: boolean; /** Result in. */ over: boolean }
export interface Call { kind: CallKind; match?: string; retry?: true }

const left = (d: Day, p: Plan) => p.limit - p.reserve - (d.used - d.retries);
/** Squad calls worth planning per match: two, unless they cost more than a scorecard poll is worth. */
const squadCalls = (p: Plan) => (p.cost.squads * 4 > p.limit / 10 ? 1 : 2);

/** Today's matches: the ones whose calls come out of today's limit. */
export const today = (matches: PlanMatch[], now: number) => matches.filter(m => utcDay(m.start) === utcDay(now));

/** The gap between two scorecard calls for one match, as things stand. Infinity when there is nothing left to spend. */
export function pollGap(d: Day, p: Plan, matches: PlanMatch[], now: number): number {
  const open = today(matches, now).filter(m => !m.over);
  const owed = (d.schedule ? 0 : p.cost.schedule) + open.filter(m => !m.xi && m.start > now).reduce((n, m) => n + Math.max(0, squadCalls(p) - (d.squads[m.id] ?? 0)) * p.cost.squads, 0);
  const polls = Math.floor((left(d, p) - owed) / p.cost.scorecard);
  if (polls <= 0) return Infinity;
  const time = open.reduce((n, m) => n + Math.max(m.start + MATCH_MS, now + OVERRUN) - Math.max(m.start, now), 0);
  return Math.max(p.minGap, Math.ceil(time / polls));
}

/** The calls due now, and when to look again. */
export function due(d: Day, p: Plan, matches: PlanMatch[], now: number): { calls: Call[]; next: number } {
  const calls: Call[] = [];
  let next = Date.parse(`${utcDay(now)}T00:00:00Z`) + 24 * 60 * MIN; // the new day's schedule call
  const soon = (at: number) => { if (at > now) next = Math.min(next, at); };

  if (d.retry) {
    // a retry comes out of the reserve, or isn't made
    if (p.cost[d.retry.kind] > Math.min(p.reserve - d.retries, p.limit - d.used)) { /* reserve spent: the next planned call will do */ }
    else if (now >= d.retry.at) calls.push({ kind: d.retry.kind, ...(d.retry.match ? { match: d.retry.match } : {}), retry: true });
    else soon(d.retry.at);
  }
  let budget = left(d, p);
  const take = (c: Call) => { if (p.cost[c.kind] > budget) return false; budget -= p.cost[c.kind]; calls.push(c); return true; };
  if (!d.schedule) take({ kind: 'schedule' });

  const mine = today(matches, now).filter(m => !m.over);
  for (const m of mine) {
    if (m.xi) continue;
    const n = d.squads[m.id] ?? 0, times = squadCalls(p) === 1 ? [-15 * MIN] : SQUAD_AT;
    if (n >= times.length || now >= m.start + 30 * MIN) continue;
    const at = m.start + times[n]!;
    if (now >= at) take({ kind: 'squads', match: m.id }); else soon(at);
  }
  const gap = pollGap(d, p, matches, now);
  for (const m of mine) {
    if (now < m.start) { soon(m.start); continue; }
    if (gap === Infinity) continue;
    const at = (d.polled[m.id] ?? -Infinity) + gap;
    if (now >= at) take({ kind: 'scorecard', match: m.id }); else soon(at);
  }
  return { calls, next: Math.max(next, now + 1000) };
}

/** Whether a call fits what is left of today, its reserve included. Checked again right before every call. */
export const affords = (d: Day, p: Plan, c: Call): boolean =>
  d.used + p.cost[c.kind] <= p.limit && (c.retry ? d.retries + p.cost[c.kind] <= p.reserve : p.cost[c.kind] <= left(d, p));

/** Count a call before it is made, so one that never returns still counts. */
export function spend(d: Day, p: Plan, c: Call, now: number): void {
  d.used += p.cost[c.kind];
  if (c.retry) { d.retries += p.cost[c.kind]; delete d.retry; }
  if (c.kind === 'schedule') d.schedule = true;
  else if (c.kind === 'squads') { if (!c.retry) d.squads[c.match!] = (d.squads[c.match!] ?? 0) + 1; } else d.polled[c.match!] = now;
}

export function failed(d: Day, c: Call, now: number): void { d.retry = { kind: c.kind, ...(c.match ? { match: c.match } : {}), at: now + RETRY_GAP }; }

/** The API says how much of today is gone. If it counts more than we do (someone else used the key), believe it. */
export function believe(d: Day, hits: number | undefined): void { if (hits !== undefined && Number.isFinite(hits) && hits > d.used) d.used = hits; }
