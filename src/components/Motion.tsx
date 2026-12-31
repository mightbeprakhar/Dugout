'use client';
// framer-motion's wrapper and the one moving part the tables share. It weighs about 60 KB, so it stays out of ui.tsx and
// the root layout: only screens that move something import it.

import { MotionConfig, motion } from 'framer-motion';
import type { ReactNode } from 'react';
import { teamFill } from '../lib/teamInk';

/** Motion follows the device: under prefers-reduced-motion, framer-motion skips movement and layout slides. */
export function Motion({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

/** A row's team colour (BRow `paint`) that slides from row to row: rows in one table share an `id`. */
export function SlideFill({ id, colors }: { id: string; colors: { primary: string; onPrimary: string } }) {
  return <motion.span layoutId={id} aria-hidden="true" className="!absolute inset-0" style={{ background: teamFill(colors).bg }} transition={{ type: 'spring', stiffness: 500, damping: 40 }} />;
}
