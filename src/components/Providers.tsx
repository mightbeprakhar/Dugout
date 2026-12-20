'use client';
// Motion follows the device: under prefers-reduced-motion, framer-motion skips movement and layout slides.

import { MotionConfig } from 'framer-motion';
import type { ReactNode } from 'react';

export function Providers({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
