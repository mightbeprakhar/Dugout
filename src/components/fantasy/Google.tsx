'use client';
// Google's own sign-in button. Its script loads only where the button is shown, and only when the site has a client id.

import { useEffect, useRef, useState } from 'react';
import { Note } from './bits';

export const CLIENT = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';
interface Gis { accounts: { id: { initialize(o: Record<string, unknown>): void; renderButton(el: HTMLElement, o: Record<string, unknown>): void } } }
const gis = () => (window as unknown as { google?: Gis }).google;

let loading: Promise<void> | null = null;
const script = () => (loading ??= new Promise((ok, no) => {
  if (gis()) return ok();
  const s = document.createElement('script');
  s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
  s.onload = () => ok(); s.onerror = () => { loading = null; s.remove(); no(new Error('blocked')); };
  document.head.append(s);
}));

export function GoogleButton({ onToken }: { onToken: (credential: string) => void }) {
  const box = useRef<HTMLDivElement>(null), then = useRef(onToken), [bad, setBad] = useState(false);
  then.current = onToken;
  useEffect(() => {
    let on = true;
    script().then(() => {
      if (!on || !box.current) return;
      gis()!.accounts.id.initialize({ client_id: CLIENT, callback: (r: { credential: string }) => then.current(r.credential), cancel_on_tap_outside: true });
      gis()!.accounts.id.renderButton(box.current, { theme: 'filled_black', size: 'large', shape: 'rectangular', text: 'continue_with', width: Math.min(320, box.current.clientWidth || 280) });
    }, () => { if (on) setBad(true); });
    return () => { on = false; };
  }, []);
  return bad ? <Note>Google sign-in didn’t load. A blocker may be stopping it.</Note> : <div ref={box} className="grid min-h-11 place-items-center" />;
}
