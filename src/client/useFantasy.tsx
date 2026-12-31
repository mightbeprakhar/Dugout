'use client';
// Everything the fantasy pages share: the season's players and fixtures, live scores over one socket, the
// server's clock, and who this device is.

import { useSearchParams } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Me } from '../fantasy/accounts';
import { REAL, gameNow } from '../fantasy/clock';
import type { PointsChange } from '../fantasy/feed';
import type { Card, FantasyPlayer, Mode } from '../fantasy/types';
import type { FeedMsg, FeedState, MatchLine } from '../fantasy/wire';
import { ask, failed, fantasySocket, fantasyUrl } from './fantasyApi';

const KEY = 'dugout:fantasy';
interface Saved { token: string; me: Me }
const readSaved = (): Saved | null => { try { const x = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null; return x?.token && x.me?.id ? x : null; } catch { return null; } };

export interface CardInfo { card: Card; line?: MatchLine; changes?: PointsChange[] }
/** What the account dialog is for: a first save, or managing the account. */
export type Ask = { why: string; then?: () => void } | null;

export interface Fan {
  mode: Mode;
  /** Null until the server has answered and the season's players are here: whoever a team names can then be looked up. */
  state: FeedState | null;
  offline: boolean;
  players: Map<string, FantasyPlayer>;
  cards: Record<string, CardInfo>;
  /** Fetch a match's card if the socket hasn't brought it. */
  needCard: (match: string) => void;
  /** The season's time, by the server's clock. */
  now: () => number;
  me: Me | null;
  /** Something a signed-in person does. */
  api: <T>(body: Record<string, unknown>) => Promise<T | { error: string }>;
  read: <T>(q: string) => Promise<T | { error: string }>;
  signIn: (s: Saved | null) => void;
  asking: Ask;
  ask: (a: Ask) => void;
  /** A fantasy link that stays in this season (live or practice). */
  href: (path?: string, q?: Record<string, string>) => string;
}

const Ctx = createContext<Fan | null>(null);
export function useFantasy(): Fan { const x = useContext(Ctx); if (!x) throw new Error('outside FantasyProvider'); return x; }

export function FantasyProvider({ children }: { children: ReactNode }) {
  const mode: Mode = useSearchParams().get('mode') === 'practice' ? 'practice' : 'live';
  return <Season key={mode} mode={mode}>{children}</Season>;
}

function Season({ mode, children }: { mode: Mode; children: ReactNode }) {
  const [state, setState] = useState<FeedState | null>(null), [cards, setCards] = useState<Record<string, CardInfo>>({}), [offline, setOffline] = useState(false);
  const [base, setBase] = useState<FantasyPlayer[] | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null), [asking, setAsking] = useState<Ask>(null);
  const clock = useRef(REAL), skew = useRef(0), asked = useRef(new Map<string, number>());

  useEffect(() => { setSaved(readSaved()); }, []);
  useEffect(() => {
    let on = true;
    void (mode === 'practice' ? import('../../data/fantasy/players-2026.json') : import('../../data/fantasy/players-2027.json')).then(m => { if (on) setBase(m.default as FantasyPlayer[]); });
    return () => { on = false; };
  }, [mode]);

  const round = useRef<number | undefined>(undefined);
  const take = useCallback((s: FeedState) => {
    // the practice season has started over: nothing on this page is true any more
    if (round.current !== undefined && s.round !== round.current) { window.location.reload(); return; }
    round.current = s.round;
    clock.current = s.clock; skew.current = s.sent - Date.now(); setState(s); setOffline(false);
  }, []);
  useEffect(() => {
    let ws: WebSocket | null = null, over = false, tries = 0, timer: ReturnType<typeof setTimeout> | undefined, heard = 0;
    const got = (m: FeedMsg) => {
      if (m.t === 'state') { take(m.state); setCards(c => ({ ...c, ...Object.fromEntries(m.cards.map(x => [x.match, { ...c[x.match], card: x }])) })); }
      else if (m.t === 'match') { setState(s => s && { ...s, matches: { ...s.matches, [m.id]: m.line } }); setCards(c => ({ ...c, [m.id]: { card: m.card, line: m.line, changes: m.changes } })); }
      else {
        clock.current = m.clock; setState(s => s && { ...s, clock: m.clock });
        // it stopped for want of company, but somebody is here: coming back in starts it again
        if (m.clock.paused && document.visibilityState === 'visible') ws?.close();
      }
    };
    const open = () => {
      if (over) return;
      clearTimeout(timer);
      ws = new WebSocket(fantasySocket(mode));
      ws.onopen = () => { tries = 0; heard = Date.now(); };
      ws.onmessage = e => { heard = Date.now(); if (e.data !== 'pong') try { got(JSON.parse(e.data as string) as FeedMsg); } catch { /* not ours */ } };
      ws.onclose = () => {
        if (over) return;
        tries++;
        // a network that blocks sockets still gets the scores, only less often
        if (tries > 1) void ask<FeedState>(fantasyUrl(mode, 'state')).then(s => { if (over) return; if (failed(s)) setOffline(true); else take(s); });
        timer = setTimeout(open, Math.min(60_000, 1500 * 2 ** Math.min(tries, 6)) * (0.7 + Math.random() * 0.6));
      };
    };
    open();
    const beat = setInterval(() => {
      if (ws?.readyState !== WebSocket.OPEN || document.visibilityState !== 'visible') return;
      if (Date.now() - heard > 100_000) ws.close(); else ws.send('ping');
    }, 40_000);
    const back = () => {
      if (document.visibilityState === 'visible' && clock.current.paused && ws?.readyState === WebSocket.OPEN) { ws.close(); return; }
      if (document.visibilityState === 'visible' && ws?.readyState !== WebSocket.OPEN && ws?.readyState !== WebSocket.CONNECTING) { tries = 0; open(); }
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', back);
    return () => { over = true; clearTimeout(timer); clearInterval(beat); ws?.close(); document.removeEventListener('visibilitychange', back); window.removeEventListener('online', back); };
  }, [mode, take]);

  const players = useMemo(() => new Map([...(base ?? []), ...(state?.players ?? [])].map(p => [p.id, p])), [base, state?.players]);
  const now = useCallback(() => gameNow(clock.current, Date.now() + skew.current), []);
  const read = useCallback(<T,>(q: string) => ask<T>(fantasyUrl(mode, `read?${q}`)), [mode]);
  const needCard = useCallback((id: string) => {
    if ((asked.current.get(id) ?? 0) > Date.now() - 15_000) return;
    asked.current.set(id, Date.now());
    void ask<CardInfo>(fantasyUrl(mode, `card?m=${id}`)).then(r => { if (r && !failed(r) && r.card) setCards(c => ((c[id]?.card.at ?? 0) > r.card.at ? c : { ...c, [id]: r })); });
  }, [mode]);

  const signIn = useCallback((s: Saved | null) => {
    try { if (s) localStorage.setItem(KEY, JSON.stringify(s)); else localStorage.removeItem(KEY); } catch { /* private window: this visit only */ }
    setSaved(s);
  }, []);
  const token = saved?.token ?? '';
  const api = useCallback(async <T,>(body: Record<string, unknown>) => {
    // accounts are the same in both seasons, and live with the real one
    const home = ['create', 'restore', 'code', 'rename', 'signOut', 'google', 'account', 'unlink', 'report'].includes(String(body.op)) ? 'live' : mode;
    const r = await ask<T>(fantasyUrl(home, 'api'), { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    if (token && failed(r) && (r as { signIn?: true }).signIn) signIn(null); // the server no longer knows this device
    return r;
  }, [mode, token, signIn]);

  const href = useCallback((path = '', q: Record<string, string> = {}) => {
    const s = new URLSearchParams({ ...q, ...(mode === 'practice' ? { mode } : {}) }).toString();
    return `/fantasy${path && `/${path}`}${s && `?${s}`}`;
  }, [mode]);

  const value = useMemo<Fan>(() => ({ mode, state: base && state, offline, players, cards, needCard, now, me: saved?.me ?? null, api, read, signIn, asking, ask: setAsking, href }), [mode, base, state, offline, players, cards, needCard, now, saved, api, read, signIn, asking, href]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The season's time, refreshed every `ms` while the page is open. */
export function useNow(ms = 1000): number {
  const { now, state } = useFantasy(), [t, setT] = useState(0);
  useEffect(() => { setT(now()); const id = setInterval(() => setT(now()), ms); return () => clearInterval(id); }, [now, ms, state]);
  return t;
}
