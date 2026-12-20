'use client';
import { useEffect, useState } from 'react';

/** True on laptop widths (the lg breakpoint, 1024px). False on the server and the first render. */
export function useWide() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const q = window.matchMedia('(min-width: 1024px)');
    const on = () => setWide(q.matches);
    on();
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return wide;
}
