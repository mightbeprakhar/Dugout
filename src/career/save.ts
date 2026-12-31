// Saves: three slots in this browser, and the same thing as a .json file. A career that's in the middle of an
// auction has a second part, the room (src/room/core.ts Snapshot), written every bid or so and dropped after it.

import type { Snapshot } from '../room/core';
import { LAST_REAL } from './rules';
import type { Career } from './types';

export const SLOTS = [1, 2, 3] as const;
export type Slot = (typeof SLOTS)[number];
export interface Save { career: Career; room?: Snapshot }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const slotKey = (n: Slot): string => `dugout:career:${n}`;
export const roomKey = (n: Slot): string => `dugout:career:${n}:room`;
export const slotOf = (x: string | null): Slot | null => SLOTS.find(n => String(n) === x) ?? null;

const STAGES = ['retention', 'reveal', 'auction', 'done', 'season', 'review'];
const MAX_BYTES = 8_000_000;
type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown, max = 80): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;
const num = (x: unknown, a: number, b: number): x is number => typeof x === 'number' && Number.isFinite(x) && x >= a && x <= b;

/** Whether something read from a file or storage is a career we can carry on. A save file is just text someone hands us: check it. */
export function isCareerSave(x: unknown): x is Career {
  if (!isObj(x) || x.v !== 1) return false;
  if (!str(x.id) || !str(x.seed) || !str(x.owner) || !str(x.club, 8)) return false;
  if (!num(x.start, 2008, LAST_REAL) || !num(x.year, x.start, 2200) || !Number.isInteger(x.start) || !Number.isInteger(x.year)) return false;
  if (!STAGES.includes(x.stage as string) || !['real', 'own'].includes(x.form as string) || !['real', 'mini', 'mega'].includes(x.cycle as string) || !['mini', 'mega'].includes(x.type as string)) return false;
  if (!num(x.realism, 0, 1) || !num(x.shift, -1, 1)) return false;
  if (!Array.isArray(x.teams) || x.teams.length < 4 || x.teams.length > 12) return false;
  const colour = (c: unknown) => typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c);
  if (!x.teams.every(t => isObj(t) && str(t.club, 8) && str(t.id, 8) && str(t.name) && isObj(t.colors) && colour(t.colors.primary) && colour(t.colors.onPrimary))) return false;
  const clubs = new Set(x.teams.map(t => (t as Obj).club));
  if (!clubs.has(x.club)) return false;
  if (!isObj(x.players) || !Array.isArray(x.gone) || !Array.isArray(x.history) || !isObj(x.heroes) || !Array.isArray(x.buys)) return false;
  const ps = Object.entries(x.players);
  if (ps.length < 80 || ps.length > 5000) return false;
  if (!ps.every(([id, p]) => isObj(p) && p.id === id && str(p.name) && num(p.rating, 0, 100) && num(p.bat, 0, 2) && num(p.bowl, 0, 2) && num(p.pay, 0, 1e6) && num(p.idle, 0, 99)
    && ['BAT', 'WK', 'AR', 'PACE', 'SPIN'].includes(p.role as string) && ['capped', 'uncapped', 'associate'].includes(p.status as string) && typeof p.overseas === 'boolean' && typeof p.country === 'string'
    && (p.club === null || clubs.has(p.club)) && Array.isArray(p.rec) && p.rec.length === 7 && p.rec.every(n => num(n, 0, 1e6)) && Array.isArray(p.seasons) && Array.isArray(p.ex))) return false;
  if (!x.history.every(h => isObj(h) && num(h.year, 2008, 2200) && str(h.team, 8) && str(h.champion, 8) && str(h.verdict, 300) && isObj(h.orange) && isObj(h.purple)
    && ['trophies', 'best', 'worst', 'top', 'retired', 'moves'].every(k => Array.isArray(h[k])))) return false;
  if ((x.stage === 'season' || x.stage === 'review') && !(isObj(x.season) && Array.isArray(x.season.table) && Array.isArray(x.season.playoffs) && Array.isArray(x.season.matches) && isObj(x.season.figures))) return false;
  return x.stage !== 'review' || x.history.length > 0;
}

/** A career saved before the second ball model has its scoring level on the first one's scale: the line through all 20 seasons' levels on both. */
const current = (c: Career): Career => (c.scale === 2 ? c : { ...c, shift: Math.max(-1, Math.min(1, Math.round((0.205 + 3.64 * c.shift) * 1000) / 1000)), scale: 2 });

const isRoom = (x: unknown): x is Snapshot => isObj(x) && x.v === 1 && isObj(x.state) && Array.isArray(x.members) && isObj(x.settings);

export function readSlot(store: Store, n: Slot): Save | null {
  try {
    const career: unknown = JSON.parse(store.getItem(slotKey(n)) ?? 'null');
    if (!isCareerSave(career)) return null;
    const room = readRoom(store, n);
    return { career: current(career), ...(career.stage === 'auction' && room ? { room } : {}) };
  } catch { return null; }
}

export function readRoom(store: Store, n: Slot): Snapshot | null {
  try { const r: unknown = JSON.parse(store.getItem(roomKey(n)) ?? 'null'); return isRoom(r) ? r : null; } catch { return null; }
}

/** False when the browser won't store it (private window, storage full): the career plays on, and the screen says to export it. */
export function writeSlot(store: Store, n: Slot, s: Save): boolean {
  try {
    store.setItem(slotKey(n), JSON.stringify(s.career));
    if (s.room) store.setItem(roomKey(n), JSON.stringify(s.room));
    else store.removeItem(roomKey(n));
    return true;
  } catch { return false; }
}
export function writeRoom(store: Store, n: Slot, room: Snapshot): boolean {
  try { store.setItem(roomKey(n), JSON.stringify(room)); return true; } catch { return false; }
}
export function clearSlot(store: Store, n: Slot): void {
  try { store.removeItem(slotKey(n)); store.removeItem(roomKey(n)); } catch { /* nothing stored */ }
}

/** The .json file a career travels in. */
export const exportSave = (s: Save): string => JSON.stringify({ app: 'dugout', kind: 'career', v: 1, ...s });
export const exportName = (c: Career): string => `dugout-career-${c.club.toLowerCase()}-${c.start}-${c.year}.json`;

export function importSave(text: string): Save | string {
  if (text.length > MAX_BYTES) return 'That file is too big to be a career save';
  let x: unknown;
  try { x = JSON.parse(text); } catch { return 'That isn’t a Dugout career file'; }
  if (!isObj(x) || x.app !== 'dugout' || x.kind !== 'career') return 'That isn’t a Dugout career file';
  if (!isCareerSave(x.career)) return 'That career file is damaged or from a newer version';
  return { career: current(x.career), ...(x.career.stage === 'auction' && isRoom(x.room) ? { room: x.room } : {}) };
}
