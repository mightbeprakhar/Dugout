'use client';
// Online rooms: a WebSocket to the room server (a PartyServer Worker, party/server.ts) that
// reconnects by itself and rejoins as the same member.

import { useCallback, useEffect, useRef, useState } from 'react';
import PartySocket from 'partysocket';
import type { ClientMsg, PublicAuction, RoomView, ServerMsg } from '../room/protocol';
import type { RoomClient } from './types';
import { savedCantBid } from '../lib/identity';

/** The room server's host: the Worker's workers.dev host in production, wrangler dev locally. */
export const ROOM_HOST = process.env.NEXT_PUBLIC_ROOM_HOST || process.env.NEXT_PUBLIC_PARTYKIT_HOST // old name, still read
  || (typeof window !== 'undefined' ? `${window.location.hostname}:8787` : 'localhost:8787');
/** The Durable Object binding AuctionRoom, kebab-cased by routePartykitRequest: /parties/auction-room/<code>. */
export const ROOM_PARTY = 'auction-room';

export function useOnlineRoom(code: string, me: string, name: string): RoomClient {
  const [view, setView] = useState<RoomView | null>(null);
  const [auction, setAuction] = useState<PublicAuction | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [error, setError] = useState<RoomClient['error']>(null);
  const [status, setStatus] = useState<RoomClient['status']>('connecting');
  const sock = useRef<PartySocket | null>(null);

  useEffect(() => {
    if (!me || !name) return;
    const ws = new PartySocket({ host: ROOM_HOST, party: ROOM_PARTY, room: code.toLowerCase() });
    sock.current = ws;
    ws.addEventListener('open', () => {
      setStatus('open');
      ws.send(JSON.stringify({ t: 'hello', id: me, name } satisfies ClientMsg));
      ws.send(JSON.stringify({ t: 'cantBid', mode: savedCantBid() } satisfies ClientMsg));
    });
    ws.addEventListener('close', () => setStatus('closed'));
    ws.addEventListener('message', e => {
      let msg: ServerMsg;
      try { msg = JSON.parse(e.data as string); } catch { return; }
      if (msg.t === 'view') {
        setView(msg.view);
        setReceivedAt(performance.now());
        if (msg.view.auction !== undefined) setAuction(msg.view.auction);
      } else if (msg.t === 'error') {
        setError({ message: msg.message, at: performance.now() });
      }
    });
    return () => { ws.close(); sock.current = null; };
  }, [code, me, name]);

  const send = useCallback((msg: ClientMsg) => {
    const ws = sock.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
    else setError({ message: 'Reconnecting… try again in a moment', at: performance.now() });
  }, []);

  return { view, auction, receivedAt, send, error, status, me, local: false };
}
