'use client';
import { useEffect, useState } from 'react';

/** True at or above a width in px. False on the server and the first render. */
export function useMinWidth(px: number) {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const q = window.matchMedia(`(min-width: ${px}px)`);
    const on = () => setWide(q.matches);
    on();
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, [px]);
  return wide;
}

/** True on laptop widths (the lg breakpoint, 1024px). */
export const useWide = () => useMinWidth(1024);
