'use client';
// A career's auction: the same room as solo play, run in this tab on the career's own season (src/career/season.ts),
// and saved with the career's slot. The season has to be registered before this mounts.

import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomCore, type Snapshot } from '../room/core';
import type { CantBidMode, ClientMsg, PublicAuction, RoomSettings, RoomView, Speed } from '../room/protocol';
import type { AuctionState, TeamId } from '../engine/types';
import type { RoomClient } from './types';

export interface CareerRoom {
  season: number;
  team: TeamId;
  name: string;
  seed: string;
  realism: number;
  speed: Speed;
  cantBid: CantBidMode;
  /** The auction to carry on with. */
  saved: Snapshot | null;
  onSave: (s: Snapshot) => void;
  onSpeed: (s: Speed) => void;
}

const ME = 'p1';

export function useCareerRoom(o: CareerRoom): RoomClient & { finished: AuctionState | null } {
  const [view, setView] = useState<RoomView | null>(null);
  const [auction, setAuction] = useState<PublicAuction | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [error, setError] = useState<RoomClient['error']>(null);
  const [finished, setFinished] = useState<AuctionState | null>(null);
  const core = useRef<RoomCore | null>(null);
  const opts = useRef(o);
  opts.current = o;

  useEffect(() => {
    const { season, team, name, seed, realism, speed, cantBid, saved } = opts.current;
    let timer: ReturnType<typeof setTimeout> | null = null, done = false;
    const save = () => { if (core.current && !done) opts.current.onSave(core.current.snapshot()); };
    const c = new RoomCore({
      id: 'career', local: true, seed,
      onChange: (room, changed) => {
        const v = room.view(changed);
        setView(v);
        setReceivedAt(performance.now());
        if (v.auction !== undefined) setAuction(v.auction);
        if (v.settings.speed !== opts.current.speed) opts.current.onSpeed(v.settings.speed);
        if (v.stage === 'results') { const s = room.snapshot().state; if (s && !done) { done = true; setFinished(s); } return; }
        if (!timer) timer = setTimeout(() => { timer = null; save(); }, 800);
      },
    });
    core.current = c;
    const settings: RoomSettings = { season, realism, speed, retentions: 'real' };
    const own = saved?.state && saved.settings.season === season && saved.members.some(m => m.id === ME && m.team === team);
    if (own) c.restore({ ...saved, settings });
    // the lobby only offers real seasons, so the room starts from one already set to this season
    else c.restore({ v: 1, id: 'career', hostId: null, settings, members: [], stage: 'lobby', state: null, passed: [], votes: {}, remainingMs: 0, auctionRev: 0, seq: 0 });
    c.connect(ME, name);
    if (!own) {
      c.handle(ME, { t: 'claim', team });
      if (cantBid === 'watch') c.handle(ME, { t: 'cantBid', mode: 'watch' });
      const err = c.start();
      if (err) setError({ message: err, at: performance.now() });
    }
    const hide = () => save();
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      if (timer) clearTimeout(timer);
      save();
      c.dispose();
      core.current = null;
    };
  }, []);

  const send = useCallback((msg: ClientMsg) => {
    const err = core.current?.handle(ME, msg);
    if (err) setError({ message: err, at: performance.now() });
  }, []);

  return { view, auction, receivedAt, send, error, status: 'open', me: ME, local: true, finished };
}
