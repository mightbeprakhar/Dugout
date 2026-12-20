'use client';
// Players this device starred in a room. Kept in localStorage and sent to the room, where auto-pass
// leaves them alone. The room never shows them to anyone else.

import { useCallback, useEffect, useState } from 'react';
import type { PlayerId } from '../engine/types';
import type { RoomClient } from './types';

export interface Stars {
  has: (id: PlayerId) => boolean;
  toggle: (id: PlayerId) => void;
}

export function useStars(client: RoomClient): Stars {
  const roomId = client.view?.id ?? '';
  const key = `dugout:stars:${roomId}`;
  const [ids, setIds] = useState<Set<PlayerId>>(new Set());

  useEffect(() => {
    if (!roomId) return;
    try { setIds(new Set(JSON.parse(localStorage.getItem(key) ?? '[]') as PlayerId[])); } catch { setIds(new Set()); }
  }, [key, roomId]);

  // (Re)send on every connection, so the room has them after a reconnect or a server restart.
  const { send, status } = client;
  useEffect(() => {
    if (status === 'open' && roomId) send({ t: 'stars', ids: [...ids] });
  }, [status, roomId, ids, send]);

  const toggle = useCallback((id: PlayerId) => {
    setIds(prev => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      try { localStorage.setItem(key, JSON.stringify([...next])); } catch { /* private mode: keep it in memory */ }
      return next;
    });
  }, [key]);

  return { has: id => ids.has(id), toggle };
}
