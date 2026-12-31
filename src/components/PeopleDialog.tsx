'use client';

import { useEffect } from 'react';
import { motion } from 'framer-motion';
import type { RoomClient } from '../client/types';
import { PeopleList } from './People';
import { TakeoverChoice } from './SettingsFields';
import { VisibilityChoice } from './TwoChoice';
import { Button, FramePanel } from './ui';

/** Mid-auction: the people list and the room's settings, in a dialog. */
export function PeopleDialog({ client, onClose }: { client: RoomClient; onClose: () => void }) {
  const view = client.view!;
  const isHost = view.hostId === client.me;
  useEffect(() => {
    // Capture phase, so the game's own shortcuts (Space bids, Esc pauses) don't fire underneath.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
      else if (e.key === ' ' || e.key.length === 1) e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-end p-3 sm:place-items-center" role="presentation">
      <motion.div aria-hidden="true" className="absolute inset-0 bg-[rgb(2_3_9/0.7)]" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} />
      <motion.div role="dialog" aria-modal="true" aria-label="People in the room" className="relative w-full max-w-lg"
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.15 } }} transition={{ duration: 0.18 }}>
        <FramePanel className="scroll-thin grid max-h-[86dvh] gap-4 overflow-y-auto bg-[#0a1238] p-4 lg:p-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[26px] font-bold leading-none">People</h2>
            <Button autoFocus onClick={onClose}>Close</Button>
          </div>
          <PeopleList client={client} />
          {isHost && !view.settings.league && <TakeoverChoice value={view.settings.takeovers ?? 'ask'} onChange={takeovers => client.send({ t: 'settings', settings: { takeovers } })} />}
          {isHost && !view.settings.league && <VisibilityChoice value={view.settings.visibility ?? 'private'} onChange={visibility => client.send({ t: 'settings', settings: { visibility } })} />}
        </FramePanel>
      </motion.div>
    </div>
  );
}
