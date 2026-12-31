'use client';
// A link for the light pages: it downloads the page behind it only when a finger or pointer is on it, not when it
// scrolls into view (those pages are many times the home page's size), and without next/link's own 6 KB.

import { useRouter } from 'next/navigation';
import type { AnchorHTMLAttributes, MouseEvent } from 'react';

export function QuietLink({ href, onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const router = useRouter(), near = () => router.prefetch(href);
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    // a new tab, a new window, a download: the browser's business
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    router.push(href);
  };
  return <a {...rest} href={href} onClick={go} onPointerEnter={near} onTouchStart={near} onFocus={near} />;
}
