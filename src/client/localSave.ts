// The auction saved in this browser, and what a new one needs to start: apart from useLocalRoom.ts, so the pages
// that only look don't load the engine.

import type { TeamId } from '../engine/types';
import type { Snapshot } from '../room/core';
import type { CantBidMode, RoomSettings } from '../room/protocol';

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
