// Fits the ball model in src/sim/match.ts to real IPL balls, and writes how real innings spread by era to
// data/innings.json, which scripts/data/calibrate.ts and tests/wickets.test.ts check the simulator against.
//
//   npm run fit:balls -- <cricsheet dir>     an unzipped cricsheet.org/downloads/ipl_male_json.zip
//
// A multinomial logit: each ball is a wicket, a dot, 2 or 3, 4, or 6, against a single. It is fitted to the skills
// the simulator plays with (stats.json: each player's record from before that season), so the slopes are what those
// skills are worth, not what perfect knowledge of a player would be. Super overs and shortened innings are left out.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlayerStats } from '../src/sim/model';

const dir = process.argv[2];
if (!dir) throw new Error('Which folder has the Cricsheet IPL files? npm run fit:balls -- <dir>');
const ROOT = join(import.meta.dirname, '..'), json = <T>(...p: string[]): T => JSON.parse(readFileSync(join(...p), 'utf8')) as T;

interface Delivery { batter: string; bowler: string; runs: { batter: number; total: number }; extras?: Record<string, number>; wickets?: { kind: string }[] }
interface Innings { team: string; overs: { over: number; deliveries: Delivery[] }[]; super_over?: boolean; target?: { runs?: number; overs?: number } }
interface Match { info: { dates: string[]; outcome: { method?: string; result?: string }; registry: { people: Record<string, string> } }; innings?: Innings[] }

const SEASONS = readdirSync(join(ROOT, 'data/seasons')).map(Number).filter(y => y >= 2008 && y <= 2026).sort();
export const ERAS: [number, number][] = [[2008, 2012], [2013, 2017], [2018, 2022], [2023, 2026]];
const people = new Map(Object.entries(json<Record<string, string>>(ROOT, 'data/players/cricsheet.json')).map(([id, cs]) => [cs, id]));
const stats = new Map(SEASONS.map(y => [y, json<Record<string, PlayerStats>>(ROOT, 'data/seasons', String(y), 'stats.json')]));

const NAMES = ['bat', 'bowl', 'powerplay', 'death', 'last two', 'fresh', 'tail', 'last pair', 'down', 'chasing', 'need'];
const P = SEASONS.length + NAMES.length, K = 5;
const X: Float64Array[] = [], Y: number[] = [];
type Row = { runs: number; wkts: number; balls: number };
const real = ERAS.map(() => [[] as Row[], [] as Row[]]);
let missed = 0;

for (const f of readdirSync(dir).filter(x => x.endsWith('.json'))) {
  const m = json<Match>(dir, f), y = Number(m.info.dates[0]!.slice(0, 4)), st = stats.get(y);
  if (!st) continue;
  const cut = m.info.outcome.method === 'D/L' || m.info.outcome.result === 'no result', who = (n: string) => st[people.get(m.info.registry.people[n] ?? '') ?? ''];
  (m.innings ?? []).filter(i => !i.super_over).slice(0, 2).forEach((inn, k) => {
    if ((inn.target?.overs ?? 20) !== 20) return;
    const target = k ? inn.target?.runs ?? null : null, faced = new Map<string, number>();
    let runs = 0, wkts = 0, balls = 0;
    for (const o of inn.overs) for (const d of o.deliveries) {
      const legal = !d.extras?.wides && !d.extras?.noballs, out = (d.wickets ?? []).filter(w => !/retired (hurt|not out)/.test(w.kind)).length;
      if (legal) {
        const ph = o.over < 6 ? 0 : o.over >= 15 ? 2 : 1, bat = who(d.batter), bowl = who(d.bowler);
        if (bat && bowl) {
          const x = new Float64Array(P), r = d.runs.batter;
          x[SEASONS.indexOf(y)] = 1;
          x.set([
            bat.bat + (bat.ph?.[ph] ?? 0), bowl.bowl + (bowl.ph?.[3 + ph] ?? 0), Number(ph === 0), Number(ph === 2), Number(o.over >= 18), Number((faced.get(d.batter) ?? 0) < 6), Number(wkts >= 7), Number(wkts === 9),
            wkts - 6 * (balls / 120) ** 1.25, k, target === null ? 0 : Math.max(-1, Math.min(1.5, ((target - runs) / (120 - balls) * 6 - 9) / 6)),
          ], SEASONS.length);
          X.push(x); Y.push(out ? 0 : r === 0 ? 1 : r === 1 ? -1 : r <= 3 ? 2 : r <= 5 ? 3 : 4);
        } else missed++;
      }
      runs += d.runs.total; wkts += out; if (legal) balls++;
      if (!d.extras?.wides) faced.set(d.batter, (faced.get(d.batter) ?? 0) + 1);
    }
    if (!cut) real[ERAS.findIndex(([a, b]) => y >= a && y <= b)]![k]!.push({ runs, wkts, balls });
  });
}

/** Solve A·x = b, A symmetric and positive. */
function solve(A: Float64Array[], b: Float64Array): Float64Array {
  const n = b.length;
  for (let i = 0; i < n; i++) for (let r = i + 1; r < n; r++) {
    const f = A[r]![i]! / A[i]![i]!;
    if (f) { for (let c = i; c < n; c++) A[r]![c]! -= f * A[i]![c]!; b[r]! -= f * b[i]!; }
  }
  for (let i = n - 1; i >= 0; i--) { for (let c = i + 1; c < n; c++) b[i]! -= A[i]![c]! * b[c]!; b[i]! /= A[i]![i]!; }
  return b;
}

// Newton's method. T[k * P + p]: the weight of outcome k's feature p.
const T = new Float64Array(P * K), e = new Float64Array(K);
for (let step = 0; step < 12; step++) {
  const G = new Float64Array(P * K), H = Array.from({ length: P * K }, () => new Float64Array(P * K));
  for (let n = 0; n < X.length; n++) {
    const x = X[n]!, on: number[] = [];
    for (let p = 0; p < P; p++) if (x[p]) on.push(p);
    let sum = 1;
    for (let k = 0; k < K; k++) { let z = 0; for (const p of on) z += T[k * P + p]! * x[p]!; sum += e[k] = Math.exp(z); }
    for (let k = 0; k < K; k++) {
      const pk = e[k]! / sum, g = Number(Y[n] === k) - pk;
      for (const p of on) G[k * P + p]! += g * x[p]!;
      for (let l = k; l < K; l++) { const v = pk * (Number(k === l) - e[l]! / sum); for (const p of on) { const row = H[k * P + p]!, vx = v * x[p]!; for (const q of on) row[l * P + q]! += vx * x[q]!; } }
    }
  }
  for (let i = 0; i < P * K; i++) { for (let j = 0; j < i; j++) if (Math.floor(j / P) < Math.floor(i / P)) H[i]![j] = H[j]![i]!; H[i]![i]! += 1e-6; }
  const d = solve(H, G);
  for (let i = 0; i < d.length; i++) T[i]! += d[i]!;
  if (Math.max(...d.map(Math.abs)) < 1e-5) break;
}

const line = (name: string, f: (k: number) => number) => console.log(name.padEnd(10), Array.from({ length: K }, (_, k) => f(k).toFixed(3).padStart(8)).join(''));
console.log(`${X.length} balls (${missed} without a record for batter or bowler)\n${''.padEnd(10)}${['wicket', 'dot', '2', '4', '6'].map(x => x.padStart(8)).join('')}`);
const mean = (k: number) => SEASONS.reduce((a, _, i) => a + T[k * P + i]!, 0) / SEASONS.length;
line('start', mean);
NAMES.forEach((n, i) => line(n, k => T[k * P + SEASONS.length + i]!));
// the one direction seasons differ in most, by power iteration, in units of its effect on sixes
let v = [0, 0, 0, 0, 1];
const M = SEASONS.map((_, i) => Array.from({ length: K }, (_, k) => T[k * P + i]! - mean(k)));
for (let i = 0; i < 200; i++) { const s = M.map(r => r.reduce((a, x, k) => a + x * v[k]!, 0)); v = v.map((_, k) => M.reduce((a, r, j) => a + r[k]! * s[j]!, 0)); const n = Math.hypot(...v); v = v.map(x => x / n); }
line('era', k => v[k]! / v[4]!);

const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
const shape = (rows: Row[]) => {
  const n = rows.length, avg = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0) / n, runs = avg(r => r.runs);
  return {
    innings: n, runs: round(runs, 1), runsSd: round(Math.sqrt(avg(r => (r.runs - runs) ** 2)), 1), wkts: round(avg(r => r.wkts)),
    allOut: round(avg(r => Number(r.wkts >= 10)), 3), few: round(avg(r => Number(r.wkts <= 2 && r.balls >= 100)), 3), spread: Array.from({ length: 11 }, (_, w) => round(avg(r => Number(r.wkts === w)), 3)),
  };
};
writeFileSync(join(ROOT, 'data/innings.json'), JSON.stringify({
  note: 'Real IPL innings of a full 20 overs (Cricsheet, ODC-BY). few: at most 2 wickets down after 100 balls or more. Written by npm run fit:balls.',
  eras: ERAS.map(([from, to], i) => ({ from, to, first: shape(real[i]![0]!), second: shape(real[i]![1]!) })),
}, null, 1).replace(/\[\s+([\d.,\s]+?)\s+\]/g, (_, x: string) => `[${x.replace(/\s+/g, ' ')}]`) + '\n');
