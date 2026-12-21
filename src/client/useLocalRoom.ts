'use client';
// Solo and shared-screen play: the room runs right here in the browser and saves itself to localStorage.

import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomCore, type Snapshot } from '../room/core';
import type { CantBidMode, ClientMsg, PublicAuction, RoomSettings, RoomView } from '../room/protocol';
import type { TeamId } from '../engine/types';
import type { RoomClient } from './types';

export const LOCAL_SAVE_KEY = 'dugout:local-save';

export interface LocalSetup {
  players: { name: string; team: TeamId }[];
  settings: RoomSettings;
  /** Lots nobody here can bid on: speed through them (default) or watch them. */
  cantBid?: CantBidMode;
}

export function hasLocalSave(): boolean {
  try {
    const s = JSON.parse(localStorage.getItem(LOCAL_SAVE_KEY) ?? 'null') as Snapshot | null;
    return !!s && s.v === 1 && s.stage !== 'lobby';
  } catch { return false; }
}

export function clearLocalSave() { localStorage.removeItem(LOCAL_SAVE_KEY); }

/** The season of the saved auction, so its data can load before the room resumes. */
export function localSaveSeason(): number | null {
  try {
    const s = JSON.parse(localStorage.getItem(LOCAL_SAVE_KEY) ?? 'null') as Snapshot | null;
    return s?.settings.season ?? null;
  } catch { return null; }
}

/** setup = start a new auction; null = resume the saved one. */
export function useLocalRoom(setup: LocalSetup | null): RoomClient {
  const [view, setView] = useState<RoomView | null>(null);
  const [auction, setAuction] = useState<PublicAuction | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [error, setError] = useState<RoomClient['error']>(null);
  const core = useRef<RoomCore | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const save = () => {
      if (saveTimer.current) return;
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        if (core.current) localStorage.setItem(LOCAL_SAVE_KEY, JSON.stringify(core.current.snapshot()));
      }, 800);
    };
    const c = new RoomCore({
      id: 'local',
      local: true,
      onChange: (room, changed) => {
        const v = room.view(changed);
        setView(v);
        setReceivedAt(performance.now());
        if (v.auction !== undefined) setAuction(v.auction);
        save();
      },
    });
    core.current = c;
    if (setup) {
      c.updateSettingsDirect(setup.settings);
      setup.players.forEach((p, i) => {
        c.connect(`p${i + 1}`, p.name);
        c.handle(`p${i + 1}`, { t: 'claim', team: p.team });
      });
      if (setup.cantBid === 'watch') c.handle('p1', { t: 'cantBid', mode: 'watch' });
      c.start();
    } else {
      try {
        const snap = JSON.parse(localStorage.getItem(LOCAL_SAVE_KEY) ?? 'null') as Snapshot | null;
        if (snap) {
          c.restore(snap);
          for (const m of snap.members) c.connect(m.id, m.name);
        }
      } catch { /* corrupt save: start screen will show */ }
    }
    const flush = () => { if (core.current) localStorage.setItem(LOCAL_SAVE_KEY, JSON.stringify(core.current.snapshot())); };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
      c.dispose();
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
    };
    // setup is read once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = useCallback((msg: ClientMsg, asMember = 'p1') => {
    const err = core.current?.handle(asMember, msg);
    if (err) setError({ message: err, at: performance.now() });
  }, []);

  return { view, auction, receivedAt, send, error, status: 'open', me: 'p1', local: true };
}
