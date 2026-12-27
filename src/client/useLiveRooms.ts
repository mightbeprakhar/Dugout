'use client';
// The public rooms to join or watch, from the room server's GET /rooms, looked up again every few seconds.

import { useEffect, useState } from 'react';
import type { RoomListing } from '../room/protocol';
import { ROOM_HOST } from './useOnlineRoom';

const EVERY_MS = 5000;

/** http for a server on this machine or network (as partysocket does for ws), https for the real one. */
const isLocalHost = (h: string) => /^(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);

/** null = still looking; 'down' = no answer from the room server. */
export function useLiveRooms(): RoomListing[] | null | 'down' {
  const [rooms, setRooms] = useState<RoomListing[] | null | 'down'>(null);
  useEffect(() => {
    let stop = false, misses = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      clearTimeout(timer);
      if (document.visibilityState === 'visible') {
        try {
          const r = await fetch(`${isLocalHost(ROOM_HOST) ? 'http' : 'https'}://${ROOM_HOST}/rooms`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
          if (!r.ok) throw new Error(String(r.status));
          const { rooms: list } = await r.json() as { rooms: RoomListing[] };
          if (stop) return;
          misses = 0;
          setRooms(list);
        } catch {
          if (stop) return;
          if (++misses > 1) setRooms('down'); // one slow answer doesn't clear the list
        }
      }
      timer = setTimeout(look, misses > 3 ? EVERY_MS * 6 : EVERY_MS);
    };
    const wake = () => { if (document.visibilityState === 'visible') void look(); };
    void look();
    document.addEventListener('visibilitychange', wake);
    return () => { stop = true; clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
  }, []);
  return rooms;
}
