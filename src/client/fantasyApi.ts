'use client';
// Talking to the fantasy Worker. The browser asks nobody else: scores come from our own server only.

import type { Mode } from '../fantasy/types';
import { ROOM_HOST } from './useOnlineRoom';

/** http and ws for a server on this machine or network, https and wss for the real one. */
const LOCAL = /^(localhost|127\.0\.0\.1|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ROOM_HOST);
export const fantasyUrl = (mode: Mode, path: string) => `${LOCAL ? 'http' : 'https'}://${ROOM_HOST}/fantasy/${mode}/${path}`;
export const fantasySocket = (mode: Mode) => `${LOCAL ? 'ws' : 'wss'}://${ROOM_HOST}/fantasy/${mode}/live`;

/** What the server answered, or an error in words. */
export async function ask<T>(url: string, init: RequestInit = {}): Promise<T | { error: string }> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(12_000), ...init });
    const body = await r.json().catch(() => null) as T | { error: string } | null;
    return body ?? { error: `The server said ${r.status}` };
  } catch { return { error: 'Can’t reach the server. Check your connection and try again' }; }
}
export const failed = <T,>(x: T | { error: string }): x is { error: string } => !!x && typeof x === 'object' && 'error' in x && typeof x.error === 'string';
