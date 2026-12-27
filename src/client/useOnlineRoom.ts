'use client';
// Online rooms: a WebSocket to the room server (a PartyServer Worker, party/server.ts) that
// reconnects by itself and rejoins as the same member.

import { useCallback, useEffect, useRef, useState } from 'react';
import PartySocket from 'partysocket';
import { CHAT_KEEP, type ChatMsg, type ClientMsg, type PublicAuction, type RoomView, type ServerMsg } from '../room/protocol';
import type { FloatingReaction, RoomClient } from './types';
import { savedCantBid } from '../lib/identity';

/** The room server's host: the Worker's workers.dev host in production, wrangler dev locally. */
export const ROOM_HOST = process.env.NEXT_PUBLIC_ROOM_HOST || process.env.NEXT_PUBLIC_PARTYKIT_HOST // old name, still read
  || (typeof window !== 'undefined' ? `${window.location.hostname}:8787` : 'localhost:8787');
/** The Durable Object binding AuctionRoom, kebab-cased by routePartykitRequest: /parties/auction-room/<code>. */
export const ROOM_PARTY = 'auction-room';

/** A ping tells the room we're still here when the connection dies without closing; its answer tells us the same. */
const PING_MS = 20_000;
const SILENT_MS = 45_000;
/** How long a reaction floats over the lot card (the animation in globals.css). */
const FLOAT_MS = 2400;

export function useOnlineRoom(code: string, secret: string, name: string, watch: boolean): RoomClient {
  const [view, setView] = useState<RoomView | null>(null);
  const [auction, setAuction] = useState<PublicAuction | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [error, setError] = useState<RoomClient['error']>(null);
  const [status, setStatus] = useState<RoomClient['status']>('connecting');
  // Our id in the room, which the server derives from the secret. (Servers from before that used the secret itself.)
  const [me, setMe] = useState(secret);
  const [chat, setChat] = useState<ChatMsg[] | undefined>(undefined);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [refused, setRefused] = useState<string | null>(null);
  const sock = useRef<PartySocket | null>(null);

  useEffect(() => {
    if (!secret || !name) return;
    const ws = new PartySocket({ host: ROOM_HOST, party: ROOM_PARTY, room: code.toLowerCase() });
    sock.current = ws;
    const post = (msg: ClientMsg) => ws.send(JSON.stringify(msg));
    let heard = performance.now(), pinged = heard, key = 0;
    const floats = new Set<ReturnType<typeof setTimeout>>();
    ws.addEventListener('open', () => {
      heard = performance.now();
      setStatus('open');
      post({ t: 'hello', id: secret, name, ...(watch ? { watch: true } : {}) });
      post({ t: 'ping', at: Math.round(heard) });
      post({ t: 'cantBid', mode: savedCantBid() });
    });
    ws.addEventListener('close', () => setStatus('closed'));
    ws.addEventListener('message', e => {
      heard = performance.now();
      let msg: ServerMsg;
      try { msg = JSON.parse(e.data as string); } catch { return; }
      if (msg.t === 'view') {
        setView(msg.view);
        setReceivedAt(performance.now());
        if (msg.view.auction !== undefined) setAuction(msg.view.auction);
      } else if (msg.t === 'you') setMe(msg.id);
      else if (msg.t === 'chat') {
        if ('all' in msg) setChat(msg.all);
        else { const one = msg.one; setChat(c => [...(c ?? []).filter(m => m.id !== one.id), one].slice(-CHAT_KEEP)); }
      } else if (msg.t === 'react') {
        const r: FloatingReaction = { key: ++key, emoji: msg.emoji, name: msg.name };
        setReactions(rs => [...rs, r].slice(-14)); // a burst never floods a slow phone
        const id = setTimeout(() => { floats.delete(id); setReactions(rs => rs.filter(x => x.key !== r.key)); }, FLOAT_MS);
        floats.add(id);
      } else if (msg.t === 'refused') {
        setRefused(msg.message);
        ws.close(); // and don't come back
      } else if (msg.t === 'error') setError({ message: msg.message, at: performance.now() });
    });
    const check = () => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const now = performance.now();
      if (now - heard > SILENT_MS) { heard = now; ws.reconnect(); }
      else if (now - pinged > PING_MS) { pinged = now; post({ t: 'ping', at: Math.round(now) }); }
    };
    const id = setInterval(check, 5000);
    // Back from another app or a locked phone: find out now whether the connection survived.
    const wake = () => { if (document.visibilityState === 'visible') { pinged = 0; check(); } };
    document.addEventListener('visibilitychange', wake);
    return () => {
      clearInterval(id);
      floats.forEach(clearTimeout);
      document.removeEventListener('visibilitychange', wake);
      ws.close();
      sock.current = null;
    };
  }, [code, secret, name, watch]);

  const send = useCallback((msg: ClientMsg) => {
    const ws = sock.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    else setError({ message: 'Reconnecting… try again in a moment', at: performance.now() });
  }, []);

  return { view, auction, receivedAt, send, error, status, me, local: false, chat, reactions, refused };
}
