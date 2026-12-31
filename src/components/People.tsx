'use client';
// Who's in an online room, the host's controls over them, and asking for an AI franchise mid-auction.

import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import type { RoomClient } from '../client/types';
import type { SeasonData } from '../engine/types';
import { personalityOf } from '../engine/personality';
import { getSeasonMeta } from '../data/load';
import { money } from '../lib/format';
import { summaries } from '../lib/squads';
import { teamInk } from '../lib/teamInk';
import { MAX_PLAYERS, MAX_SPECTATORS, type Member, type PublicAuction } from '../room/protocol';
import { TakeoverChoice, VisibilityChoice } from './SettingsFields';
import { Button, FramePanel, cx } from './ui';

export const headCount = (members: Member[]) => ({ players: members.filter(m => !m.role).length, watching: members.filter(m => m.role).length });

export function PeopleList({ client, className }: { client: RoomClient; className?: string }) {
  const view = client.view!;
  const { players, watching } = headCount(view.members);
  const isHost = view.hostId === client.me;
  const [open, setOpen] = useState<string | null>(null);
  const teams = getSeasonMeta(view.settings.season).teams;
  // Players first, then the people watching; each in the order they came.
  const list = [...view.members].sort((a, b) => Number(!!a.role) - Number(!!b.role));
  return (
    <section aria-label="People in the room" className={className}>
      <div className="bhead !flex justify-between gap-3" style={{ borderInline: '3px solid var(--color-amber)' }}>
        <span>Players {players}/{MAX_PLAYERS}</span>
        <span>Spectators {watching}/{MAX_SPECTATORS}</span>
      </div>
      <ul className="btable scroll-thin max-h-[300px] overflow-y-auto">
        {list.map(m => {
          const t = teams.find(x => x.id === m.team);
          const ink = t ? teamInk(t.colors.primary) : undefined;
          const mine = m.id === client.me;
          const status = m.standIn ? 'AI playing' : !m.online ? 'Away' : m.role ? 'Watching' : 'Online';
          return (
            <li key={m.id}>
              <div className="brow min-h-11 text-[15px]" style={{ gridTemplateColumns: `minmax(0,1fr) 46px 78px${isHost ? ' 44px' : ''}`, ...(mine && ink ? { boxShadow: `inset 3px 0 0 ${ink}` } : {}) }}>
                <span className="min-w-0 leading-tight">
                  <span className="block truncate font-semibold">{m.name}{mine && ' (you)'}</span>
                  {(m.id === view.hostId || m.muted) && <span className="block text-[13px] font-semibold">{m.id === view.hostId && <span className="text-cyan">Host</span>}{m.muted && <span className="text-amber">Muted</span>}</span>}
                </span>
                <span className="font-bold" style={ink ? { color: ink } : undefined}>{m.team ?? '—'}</span>
                <span className={cx('whitespace-nowrap text-right text-[13px] font-semibold', !m.online ? 'text-muted' : m.role ? 'text-fg-2' : 'text-good')}>{status}</span>
                {isHost && !mine && (
                  <button type="button" aria-expanded={open === m.id} aria-label={`Host controls for ${m.name}`} onClick={() => setOpen(open === m.id ? null : m.id)} className="grid size-11 place-items-center text-xl font-bold text-cyan hover:text-white">⋯</button>
                )}
              </div>
              {isHost && !mine && open === m.id && <HostControls client={client} m={m} done={() => setOpen(null)} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function HostControls({ client, m, done }: { client: RoomClient; m: Member; done: () => void }) {
  const [sure, setSure] = useState(false), owner = !!client.view?.settings.league && !!m.team; // a league's clubs stay with their owners
  useEffect(() => { if (!sure) return; const id = setTimeout(() => setSure(false), 4000); return () => clearTimeout(id); }, [sure]);
  const b = 'min-h-11 !px-3 text-[15px]';
  return (
    <div className="brow !flex flex-wrap gap-2 py-2">
      <Button className={b} onClick={() => client.send({ t: 'mute', id: m.id, on: !m.muted })}>{m.muted ? 'Unmute' : 'Mute'}</Button>
      {!owner && !m.role && <Button className={b} onClick={() => { client.send({ t: 'toSpectator', id: m.id }); done(); }}>Move to spectators</Button>}
      {!m.role && m.online && <Button className={b} onClick={() => { client.send({ t: 'makeHost', id: m.id }); done(); }}>Make host</Button>}
      {!owner && <Button className={cx(b, sure && '!border-amber text-amber')} onClick={() => { if (!sure) return setSure(true); client.send({ t: 'remove', id: m.id }); done(); }}>
        {sure ? 'Tap again: they can’t come back' : 'Remove'}
      </Button>}
    </div>
  );
}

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

/** For the host: people asking for an AI franchise. */
export function TakeoverRequests({ client }: { client: RoomClient }) {
  const asks = (client.view?.online?.requests ?? []).filter(r => !r.ok);
  if (!asks.length || client.view?.hostId !== client.me) return null;
  return (
    <FramePanel role="status" className="grid gap-2 px-4 py-2.5">
      {asks.map(r => (
        <div key={r.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <span className="min-w-0 flex-1 basis-[180px] text-[17px] font-semibold"><b className="font-bold">{r.name}</b> wants to run {r.team}<span className="block text-[13px] text-muted">From the next lot, with its purse and squad</span></span>
          <span className="flex gap-2">
            <Button variant="primary" onClick={() => client.send({ t: 'takeoverAnswer', id: r.id, ok: true })} aria-label={`Let ${r.name} run ${r.team}`}>Approve</Button>
            <Button onClick={() => client.send({ t: 'takeoverAnswer', id: r.id, ok: false })} aria-label={`Turn ${r.name} down`}>No</Button>
          </span>
        </div>
      ))}
    </FramePanel>
  );
}

/** For anyone without a franchise: the AI teams they could run. */
export function TakeoverPanel({ client, data, auction, startOpen }: { client: RoomClient; data: SeasonData; auction: PublicAuction; startOpen: boolean }) {
  const view = client.view!;
  const [open, setOpen] = useState(startOpen);
  const mine = view.online?.requests.find(r => r.id === client.me);
  const host = view.members.find(m => m.id === view.hostId);
  const held = new Set(view.members.filter(m => m.team).map(m => m.team!));
  const free = summaries(data, auction).filter(r => !held.has(r.id));
  const full = headCount(view.members).players >= MAX_PLAYERS && !!view.members.find(m => m.id === client.me)?.role;
  if (mine) {
    return (
      <FramePanel role="status" className="flex items-center justify-between gap-3 px-4 py-2.5">
        <span className="text-[17px] font-semibold">{mine.ok ? <><b className="font-bold">{mine.team} is yours</b> from the next lot</> : <>Asked for <b className="font-bold">{mine.team}</b>. Waiting for {host?.name ?? 'the host'} to say yes</>}</span>
        <Button className="flex-none" onClick={() => client.send({ t: 'takeover', team: null })}>Cancel</Button>
      </FramePanel>
    );
  }
  return (
    <FramePanel className="px-4 py-2">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-[17px] font-semibold">You’re watching{!free.length ? '. People run every team' : full ? '. The room has all the players it can take' : ''}</span>
        {free.length > 0 && !full && <Button variant={open ? 'secondary' : 'primary'} className="flex-none" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Just watch' : 'Take over a team'}</Button>}
      </div>
      {open && !full && free.length > 0 && (
        <div className="pb-2 pt-1">
          <p className="copy mb-2 text-sm text-fg-2">Pick an AI team to run from the next lot, with its purse and squad as they are{view.settings.takeovers === 'open' ? '' : `. ${host?.name ?? 'The host'} has to agree`}.</p>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
            {free.map(r => {
              const t = data.teams.find(x => x.id === r.id)!;
              return (
                <button key={r.id} type="button" onClick={() => client.send({ t: 'takeover', team: r.id })} title={personalityOf(r.id).blurb} aria-label={`Ask to run ${t.name}: ${money(r.purseLakh)}, ${r.slotsLeft} slots`}
                  className="min-h-12 border-[1.5px] border-frame px-3 py-1 text-left hover:bg-[rgb(41_182_255/0.12)]">
                  <span className="flex items-baseline justify-between gap-2"><b className="text-lg font-bold" style={{ color: teamInk(t.colors.primary) }}>{r.id}</b><span className="font-bold">{money(r.purseLakh)}</span></span>
                  <span className="block text-[13px] font-semibold text-muted">{r.slotsLeft} slots · {r.overseasLeft} OS</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </FramePanel>
  );
}

