// The practice season: IPL 2026 played again from Cricsheet's ball-by-ball, on whatever clock it is given.
// It stands in for both sources, so the feed can't tell: a made-up CricketData that answers in the API's own
// shape with what had happened by now, and a made-up Cricsheet that publishes each match some hours later.

import { next, seedFrom } from '../engine/rng';
import type { CallKind } from './budget';
import type { LiveSource } from './cricketdata';
import { deliveries, resultLine, type CricsheetMatch, type Delivery } from './cricsheet';
import type { FinalSource } from './finals';
import { TEAM_OF } from './teams';
import { DAY, HOUR, MIN, istTime } from './time';
import type { FantasyPlayer } from './types';

/** data/fantasy/replay-2026.json: Cricsheet id → the match, as a string so it is parsed only when it's needed. */
export type ReplayFile = Record<string, string>;

export interface ReplayMatch { cs: string; no: number; label: string; start: number; end: number; m: CricsheetMatch; balls: number; first: number }

const ORDINAL = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const STAGES: Record<string, number> = { 'Qualifier 1': 71, Eliminator: 72, 'Qualifier 2': 73, Final: 74 };
const BALL = 45_000, BREAK = 15 * MIN;

export class Replay {
  readonly matches: ReplayMatch[];
  constructor(file: ReplayFile, readonly players: FantasyPlayer[], readonly now: () => number, readonly seed = 'practice') {
    const all = Object.entries(file).map(([cs, t]) => ({ cs, m: JSON.parse(t) as CricsheetMatch }));
    this.matches = all.map(({ cs, m }) => {
      const stage = m.info.event.stage, no = m.info.event.match_number ?? STAGES[stage ?? ''] ?? 0;
      // two on one day: the lower number is the afternoon game. Cricsheet doesn't give start times.
      const early = all.some(o => o.m !== m && o.m.info.dates[0] === m.info.dates[0] && (o.m.info.event.match_number ?? 99) > (m.info.event.match_number ?? 99));
      const start = istTime(m.info.dates[0]!, early ? '15:30' : '19:30'), balls = deliveries(m).length;
      const first = m.innings?.[0]?.overs.reduce((n, o) => n + o.deliveries.length, 0) ?? 0;
      return { cs, no, label: stage ?? `Match ${no}`, start, end: start + balls * BALL + (balls > first ? BREAK : 0) + 5 * MIN, m, balls, first };
    }).sort((a, b) => a.start - b.start);
  }

  /** Deliveries bowled by now. */
  bowled(x: ReplayMatch, now = this.now()): number {
    let t = now - x.start;
    if (t >= x.first * BALL + BREAK) t -= BREAK; else t = Math.min(t, x.first * BALL);
    return Math.max(0, Math.min(x.balls, Math.floor(t / BALL)));
  }
  private roll(what: string): number { return next({ rngState: seedFrom(`${this.seed}:${what}`) }); }
  /** When the XIs show up in the feed: within ten minutes of the toss, now and then only just before the start. */
  xiAt(x: ReplayMatch): number { return x.start - 30 * MIN + (this.roll(`xi:${x.cs}`) < 0.75 ? 4 : 22) * MIN; }
  /** When Cricsheet has the match: some hours after it ends. */
  finalAt(x: ReplayMatch): number { return x.end + (4 + 10 * this.roll(`final:${x.cs}`)) * HOUR; }

  // ---------- the live API ----------

  live(): LiveSource {
    return {
      call: async (kind: CallKind, id: string) => {
        const now = this.now(), ok = (data: unknown) => ({ apikey: 'practice', data, status: 'success', info: { hitsLimit: 100, server: 1, queryTime: 12 } });
        // one call in sixty fails, as calls do
        if (this.roll(`fail:${kind}:${id}:${Math.floor(now / MIN)}`) < 1 / 60) throw new Error('HTTP 502');
        if (kind === 'schedule') return ok({ info: { id, name: 'Indian Premier League 2026' }, matchList: this.matches.map(x => this.listed(x, now)) });
        const x = this.matches.find(y => `cd-${y.cs}` === id);
        if (!x) return { status: 'failure', reason: 'ERR: Match not found' };
        return ok(kind === 'squads' ? this.squads(x, now) : this.scorecard(x, now));
      },
    };
  }

  private listed(x: ReplayMatch, now: number) {
    const ended = (label: string) => { const y = this.matches.find(o => o.label === label); return !!y && now >= y.end; };
    const known = x.no <= 70 ? true : x.no <= 72 ? this.matches.filter(y => y.no <= 70).every(y => now >= y.end) : x.no === 73 ? ended('Eliminator') : ended('Qualifier 2');
    const teams = known ? x.m.info.teams : ['Tbc', 'Tbc'];
    return {
      id: `cd-${x.cs}`, name: `${teams.join(' vs ')}, ${x.no <= 70 ? `${ORDINAL(x.no)} Match` : x.label}, Indian Premier League 2026`, matchType: 't20', status: 'Match not started', venue: x.m.info.venue,
      date: new Date(x.start).toISOString().slice(0, 10), dateTimeGMT: new Date(x.start).toISOString().slice(0, 19), teams, fantasyEnabled: true, hasSquad: true, matchStarted: now >= x.start, matchEnded: now >= x.end,
    };
  }

  /** The API writes names in full and has ids of its own. */
  private person(x: ReplayMatch, name: string) {
    const cs = x.m.info.registry.people[name] ?? name;
    return { id: `cd-${cs}`, name: this.players.find(p => p.cs === cs)?.name ?? name };
  }

  private squads(x: ReplayMatch, now: number) {
    const subs = new Set(deliveries(x.m).flatMap(d => (d.replacements?.match ?? []).map(r => r.in)));
    return x.m.info.teams.map(t => ({
      teamName: t, shortname: TEAM_OF[t],
      players: now >= this.xiAt(x) ? x.m.info.players[t]!.filter(n => !subs.has(n)).map(n => this.person(x, n)) : this.players.filter(p => p.team === TEAM_OF[t]).map(p => ({ id: `cd-${p.cs ?? p.id}`, name: p.name })),
    }));
  }

  private scorecard(x: ReplayMatch, now: number) {
    const m = x.m, bowled = this.bowled(x, now), ended = now >= x.end;
    let left = bowled;
    const score: unknown[] = [], scorecard: unknown[] = [];
    // in a quarter of matches one catch goes to the wrong man until Cricsheet puts it right
    let slip = this.roll(`slip:${x.cs}`) < 0.25 ? 1 + Math.floor(this.roll(`slip2:${x.cs}`) * 4) : -1;
    for (const inn of m.innings ?? []) {
      if (left <= 0) break;
      const other = m.info.teams.find(t => t !== inn.team)!, label = `${inn.team} Inning 1`;
      if (inn.super_over) { if (ended) { score.push({ r: 10, w: 1, o: 1, inning: `${inn.team} Super Over` }); scorecard.push({ inning: `${inn.team} Super Over`, batting: [{ batsman: this.person(x, inn.overs[0]!.deliveries[0]!.batter), dismissal: 'not out', 'dismissal-text': 'not out', r: 10, b: 6, '4s': 1, '6s': 1 }], bowling: [], catching: [] }); } continue; }
      const bat = new Map<string, { r: number; b: number; f: number; s: number; how: Record<string, unknown> }>(), bowl = new Map<string, { b: number; r: number; w: number; m: number }>(), hands = new Map<string, { catch: number; cb: number; stumped: number; runout: number }>();
      const at = (n: string) => { let v = bat.get(n); if (!v) bat.set(n, (v = { r: 0, b: 0, f: 0, s: 0, how: { dismissal: 'not out', 'dismissal-text': 'not out' } })); return v; };
      const hand = (n: string) => { let v = hands.get(n); if (!v) hands.set(n, (v = { catch: 0, cb: 0, stumped: 0, runout: 0 })); return v; };
      let r = 0, w = 0, legal = 0;
      for (const over of inn.overs) {
        let given = 0, balls = 0;
        for (const d of over.deliveries) {
          if (left-- <= 0) break;
          const wide = d.extras?.wides ?? 0, no = d.extras?.noballs ?? 0, off = d.runs.batter + wide + no, b = at(d.batter);
          at(d.non_striker);
          r += d.runs.total; given += off;
          b.r += d.runs.batter; if (!wide) b.b++;
          if (!d.runs.non_boundary) { if (d.runs.batter === 4) b.f++; if (d.runs.batter === 6) b.s++; }
          let o = bowl.get(d.bowler); if (!o) bowl.set(d.bowler, (o = { b: 0, r: 0, w: 0, m: 0 }));
          o.r += off;
          if (!wide && !no) { legal++; balls++; o.b++; }
          for (const k of d.wickets ?? []) {
            const hurt = k.kind.startsWith('retired hurt') || k.kind === 'retired not out';
            if (!hurt) w++;
            if (['bowled', 'lbw', 'caught', 'caught and bowled', 'stumped', 'hit wicket'].includes(k.kind)) o.w++;
            const f = [...new Set((k.fielders ?? []).flatMap(y => (y.name ? [y.name] : [])))];
            let catcher = f[0];
            if (k.kind === 'caught' && catcher && --slip === 0) catcher = m.info.players[other]!.find(n => n !== catcher && n !== d.bowler) ?? catcher;
            if (k.kind === 'caught' && catcher) hand(catcher).catch++;
            if (k.kind === 'caught and bowled') hand(d.bowler).cb++;
            if (k.kind === 'stumped' && catcher) hand(catcher).stumped++;
            if (k.kind === 'run out') for (const n of f) hand(n).runout++;
            at(k.player_out).how = this.dismissal(x, k, d, catcher);
          }
        }
        const done = over.deliveries.filter(d => !d.extras?.wides && !d.extras?.noballs).length;
        if (balls >= 6 && balls === done && given === 0 && new Set(over.deliveries.map(d => d.bowler)).size === 1) bowl.get(over.deliveries[0]!.bowler)!.m++;
      }
      const overs = (n: number) => Math.floor(n / 6) + (n % 6) / 10;
      score.push({ r, w, o: overs(legal), inning: label });
      scorecard.push({
        inning: label,
        batting: [...bat].map(([n, v]) => ({ batsman: this.person(x, n), ...v.how, r: v.r, b: v.b, '4s': v.f, '6s': v.s, sr: v.b ? Math.round((v.r / v.b) * 10000) / 100 : 0 })),
        bowling: [...bowl].map(([n, v]) => ({ bowler: this.person(x, n), o: overs(v.b), m: v.m, r: v.r, w: v.w, eco: v.b ? Math.round((v.r / v.b) * 600) / 100 : 0 })),
        catching: [...hands].map(([n, v]) => ({ catcher: this.person(x, n), stumped: v.stumped, runout: v.runout, catch: v.catch, cb: v.cb, lbw: 0, bowled: 0 })),
      });
    }
    return {
      id: `cd-${x.cs}`, name: m.info.teams.join(' vs '), matchType: 't20', status: ended ? resultLine(m) : bowled ? 'Match in progress' : 'Match not started', venue: m.info.venue, dateTimeGMT: new Date(x.start).toISOString().slice(0, 19),
      teams: m.info.teams, score, ...(m.info.toss ? { tossWinner: m.info.toss.winner.toLowerCase(), tossChoice: m.info.toss.decision } : {}), matchStarted: now >= x.start, matchEnded: ended, scorecard,
    };
  }

  private dismissal(x: ReplayMatch, k: NonNullable<Delivery['wickets']>[number], d: Delivery, catcher?: string): Record<string, unknown> {
    const by = this.person(x, d.bowler), f = (k.fielders ?? []).filter(y => y.name), c = catcher ? this.person(x, catcher) : undefined;
    const name = (y: { name?: string; substitute?: boolean }) => { const n = this.person(x, y.name!).name; return y.substitute ? `sub (${n})` : n; };
    switch (k.kind) {
      case 'caught': return { dismissal: 'catch', 'dismissal-text': `c ${c?.name ?? 'sub'} b ${by.name}`, bowler: by, catcher: c };
      case 'caught and bowled': return { dismissal: 'cb', 'dismissal-text': `c & b ${by.name}`, bowler: by, catcher: by };
      case 'bowled': return { dismissal: 'bowled', 'dismissal-text': `b ${by.name}`, bowler: by };
      case 'lbw': return { dismissal: 'lbw', 'dismissal-text': `lbw b ${by.name}`, bowler: by };
      case 'stumped': return { dismissal: 'stumped', 'dismissal-text': `st ${c?.name} b ${by.name}`, bowler: by, catcher: c };
      case 'hit wicket': return { dismissal: 'hitwicket', 'dismissal-text': `hit wicket b ${by.name}`, bowler: by };
      case 'run out': return { dismissal: 'runout', 'dismissal-text': `run out (${f.map(name).join('/')})` };
      default: return { dismissal: k.kind, 'dismissal-text': k.kind };
    }
  }

  // ---------- Cricsheet ----------

  final(): FinalSource {
    return {
      recent: async since => {
        const now = this.now(), out = this.matches.filter(x => { const at = this.finalAt(x); return at <= now && at > now - 7 * DAY; });
        const stamp = String(Math.max(0, ...out.map(x => this.finalAt(x))));
        return stamp === since ? null : { stamp, matches: out.map(x => [x.cs, x.m]) };
      },
    };
  }
}
