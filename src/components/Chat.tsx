'use client';
// Room chat and quick reactions (online rooms). The room strips links and limits how fast anyone can post.

import { useEffect, useRef, useState } from 'react';
import type { FloatingReaction, RoomClient } from '../client/types';
import { CHAT_GAP_MS, CHAT_MAX, REACTIONS, type ChatMsg } from '../room/protocol';
import { teamInk } from '../lib/teamInk';
import { getSeasonMeta } from '../data/load';
import { Button, FramePanel, cx } from './ui';

/** Messages from other people after the last one seen. */
export function unreadAfter(chat: ChatMsg[] | undefined, seen: number, me: string): number {
  return (chat ?? []).filter(m => m.id > seen && m.from && m.from !== me).length;
}
export const lastId = (chat: ChatMsg[] | undefined) => chat?.[chat.length - 1]?.id ?? 0;

/** The messages and the box to write in. `className` sets the height of the list. */
export function Chat({ client, className }: { client: RoomClient; className?: string }) {
  const { chat = [], me, send, view } = client;
  const [text, setText] = useState('');
  const [wait, setWait] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const muted = !!view?.members.find(m => m.id === me)?.muted;
  const last = lastId(chat);
  // Follow new messages, unless someone has scrolled up to read.
  useEffect(() => { const el = list.current; if (el && stick.current) el.scrollTop = el.scrollHeight; }, [last]);
  useEffect(() => { if (!wait) return; const id = setTimeout(() => setWait(false), CHAT_GAP_MS + 50); return () => clearTimeout(id); }, [wait]);

  const teams = view ? getSeasonMeta(view.settings.season).teams : [];
  const colour = (m: ChatMsg) => {
    const t = teams.find(x => x.id === view?.members.find(p => p.id === m.from)?.team);
    return t ? { color: teamInk(t.colors.primary) } : undefined;
  };
  const post = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || wait || muted) return;
    send({ t: 'chat', text });
    stick.current = true;
    setText('');
    setWait(true);
  };

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div ref={list} role="log" aria-label="Chat messages" tabIndex={0}
        onScroll={e => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
        className={cx('scroll-thin overflow-y-auto overscroll-contain', className)}>
        {!chat.length && <p className="copy py-2 text-sm text-muted">Nobody has said anything yet.</p>}
        {chat.map(m => (
          <p key={m.id} className={cx('copy break-words py-0.5 text-[15px] leading-snug', !m.from && 'text-sm text-muted')}>
            {m.from && <b className="mr-1.5 font-bold" style={colour(m)}>{m.name}</b>}{m.text}
          </p>
        ))}
      </div>
      <form onSubmit={post} className="flex gap-2">
        <input value={text} onChange={e => setText(e.target.value)} maxLength={CHAT_MAX} disabled={muted} enterKeyHint="send" autoComplete="off"
          onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.blur(); }}
          placeholder={muted ? 'The host has muted you' : 'Say something'} aria-label="Chat message"
          className="min-h-11 min-w-0 flex-1 border-[1.5px] border-frame bg-slot px-3 text-base font-semibold disabled:opacity-60" />
        <Button type="submit" variant="secondary" className="flex-none !px-3" disabled={!text.trim() || wait || muted}>Send</Button>
      </form>
    </div>
  );
}

/** Phones, the lobby, retentions and results: a panel that opens and closes, with a count of what you missed. */
export function ChatPanel({ client, className, open: startOpen = false, listClass = 'h-48' }: { client: RoomClient; className?: string; open?: boolean; listClass?: string }) {
  const [open, setOpen] = useState(startOpen);
  const latest = lastId(client.chat);
  const [seen, setSeen] = useState(latest);
  useEffect(() => { if (open) setSeen(latest); }, [open, latest]);
  if (!client.chat) return null;
  const unread = unreadAfter(client.chat, seen, client.me);
  const said = client.chat.filter(m => m.from);
  const preview = !open && said[said.length - 1];
  return (
    <FramePanel className={cx('px-3 py-1', className)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-2 text-left">
        <span className="text-[19px] font-bold">Chat</span>
        {unread > 0 && <span className="bg-blue px-1.5 text-[13px] font-bold" aria-label={`${unread} new`}>{unread}</span>}
        <span className="copy min-w-0 flex-1 truncate text-sm text-muted">{preview && `${preview.name}: ${preview.text}`}</span>
        <span aria-hidden="true" className="text-cyan">{open ? '▴' : '▾'}</span>
      </button>
      {open && <div className="pb-2"><Chat client={client} className={listClass} /></div>}
    </FramePanel>
  );
}

/** A row of quick reactions that float over the lot card for everyone. */
export function ReactionBar({ client, className }: { client: RoomClient; className?: string }) {
  if (!client.chat) return null;
  return (
    <div className={cx('grid grid-cols-7 gap-1', className)} role="group" aria-label="Quick reactions">
      {REACTIONS.map(e => (
        <button key={e} type="button" onClick={() => client.send({ t: 'react', emoji: e })} aria-label={`React ${e}`}
          className="grid min-h-11 place-items-center border-[1.5px] border-frame/60 bg-slot text-[22px] leading-none transition-transform hover:bg-[rgb(41_182_255/0.12)] active:scale-90">
          {e}
        </button>
      ))}
    </div>
  );
}

/** Reactions rising over the lot card. Only transform and opacity move, so it stays smooth on phones. */
export function Reactions({ list }: { list: FloatingReaction[] }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      {list.map(r => (
        <span key={r.key} className="float-up absolute bottom-3 flex flex-col items-center" style={{ left: `${8 + ((r.key * 37) % 80)}%` }}>
          <span className="text-[40px] leading-none lg:text-[52px]">{r.emoji}</span>
          <span className="max-w-[88px] truncate bg-[rgb(5_8_25/0.8)] px-1.5 text-xs font-bold">{r.name}</span>
        </span>
      ))}
    </div>
  );
}
