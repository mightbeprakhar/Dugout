// A stable id and display name per device, so a dropped connection rejoins as the same person.

const ID_KEY = 'dugout:id';
const NAME_KEY = 'dugout:name';

export function memberId(): string {
  let id = localStorage.getItem(ID_KEY);
  if (!id) {
    id = (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).replace(/[^\w-]/g, '');
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

export const savedName = () => localStorage.getItem(NAME_KEY) ?? '';
export const saveName = (n: string) => localStorage.setItem(NAME_KEY, n.trim().slice(0, 20));

/** An owner's seat in his fantasy league's auction: the ticket stands in for this device's id in that room. */
export interface Seat { ticket: string; name: string }
export const saveSeat = (room: string, seat: Seat): void => localStorage.setItem(`dugout:seat:${room}`, JSON.stringify(seat));
export function savedSeat(room: string): Seat | null {
  try { const x = JSON.parse(localStorage.getItem(`dugout:seat:${room}`) ?? 'null') as Seat | null; return x?.ticket ? x : null; } catch { return null; }
}

const CANT_BID_KEY = 'dugout:cant-bid';
/** "Lots I can't bid on": this device's choice, sent to every room it joins. */
export const savedCantBid = (): 'speed' | 'watch' => (localStorage.getItem(CANT_BID_KEY) === 'watch' ? 'watch' : 'speed');
export const saveCantBid = (m: 'speed' | 'watch') => localStorage.setItem(CANT_BID_KEY, m);

/** Short room codes people can read out loud: no 0/O, 1/I/L. */
export function newRoomCode(): string {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = '';
  const r = crypto.getRandomValues(new Uint32Array(5));
  for (const n of r) s += abc[n % abc.length];
  return s;
}
