// The Live rooms list: public rooms, as each one last reported itself. No I/O; party/server.ts wraps it
// in the RoomDirectory Durable Object.

import type { RoomListing } from './protocol';

/** A room that hasn't reported for this long is gone. */
export const LISTING_TTL_MS = 120_000;
/** A room reports at least this often while it's on the list. */
export const REPORT_EVERY_MS = 30_000;
/** What a visitor gets: enough to choose from. */
export const LIST_MAX = 50;

export interface StoredListing { listing: RoomListing; at: number }

export class Directory {
  private rooms = new Map<string, StoredListing>();

  constructor(stored: Iterable<StoredListing> = []) {
    for (const s of stored) this.rooms.set(s.listing.code, s);
  }

  /** A room's latest state; null takes it off the list (closed, private, finished, or full and under way). */
  report(code: string, listing: RoomListing | null, now: number): void {
    if (listing) this.rooms.set(code, { listing: { ...listing, code }, at: now });
    else this.rooms.delete(code);
  }

  /** Drop the rooms that stopped reporting. Returns their codes. */
  expire(now: number): string[] {
    const gone = [...this.rooms].filter(([, s]) => now - s.at >= LISTING_TTL_MS).map(([code]) => code);
    for (const code of gone) this.rooms.delete(code);
    return gone;
  }

  /** Rooms still in the lobby first, then the ones under way; the busiest first, then those with the most open teams. */
  list(now: number): RoomListing[] {
    this.expire(now);
    const open = (l: RoomListing) => l.teams - l.taken;
    return [...this.rooms.values()]
      .sort((a, b) => Number(a.listing.stage !== 'lobby') - Number(b.listing.stage !== 'lobby') || b.listing.players - a.listing.players || open(b.listing) - open(a.listing) || b.at - a.at)
      .slice(0, LIST_MAX)
      .map(s => s.listing);
  }
}
