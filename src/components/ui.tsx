'use client';
// The broadcast kit: frame panels, broadcast tables, buttons, the photo frame, the header bar.
// Colours and the chamfer and table CSS live in src/app/globals.css.

import { motion } from 'framer-motion';
import Link from 'next/link';
import type { ButtonHTMLAttributes, CSSProperties, ElementType, ReactNode, Ref } from 'react';
import { teamFill, teamInk } from '../lib/teamInk';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

type Colors = { primary: string; onPrimary: string };

/** A panel with the cyan frame line and two chamfered corners (18px, 14px on phones). */
export function FramePanel({ as: As = 'div', className, style, children, ...rest }: { as?: ElementType; className?: string; style?: CSSProperties; children?: ReactNode } & Record<string, unknown>) {
  return <As className={cx('frame', className)} style={style} {...rest}>{children}</As>;
}

/** A section title with an optional cyan sub-label under it. */
export function SectionTitle({ title, sub, className, as: As = 'h2', size = 'lg' }: { title: ReactNode; sub?: ReactNode; className?: string; as?: ElementType; size?: 'lg' | 'md' }) {
  return (
    <div className={className}>
      <As className={cx('font-bold leading-none', size === 'lg' ? 'text-[22px] lg:text-[26px]' : 'text-[20px] lg:text-[22px]')}>{title}</As>
      {sub && <div className="mt-1 text-[13px] font-semibold text-cyan lg:text-sm">{sub}</div>}
    </div>
  );
}

/**
 * A broadcast table: blue header row, translucent body rows and amber end brackets.
 * `cols` is a grid-template-columns value shared by the header and every row.
 */
export function BTable({ cols, head, className, children, label, role, alignLast = true }: { cols: string; head?: ReactNode[]; className?: string; children: ReactNode; label?: string; role?: string; alignLast?: boolean }) {
  return (
    <div className={cx('btable', className)} style={{ ['--cols' as string]: cols }} aria-label={label} role={role}>
      {head && (
        <div className="bhead" aria-hidden={role ? undefined : true}>
          {head.map((h, i) => <span key={i} className={cx('truncate', alignLast && i === head.length - 1 && head.length > 1 && 'text-right')}>{h}</span>)}
        </div>
      )}
      {children}
    </div>
  );
}

/**
 * A body row. `fill` paints it in a team's colour (the leader, the latest bid): the fill slides
 * from row to row when rows in one table share a `slide` id. `mine` adds the inset left edge.
 */
export function BRow({ fill, slide, mine, onClick, className, style, children, label, pressed, as }: {
  fill?: Colors | null; slide?: string; mine?: string | null; onClick?: () => void; className?: string; style?: CSSProperties;
  children: ReactNode; label?: string; pressed?: boolean; as?: 'div' | 'li';
}) {
  const f = fill ? teamFill(fill) : null;
  const s: CSSProperties = { ...(f ? { color: f.fg } : {}), ...(mine ? { boxShadow: `inset 3px 0 0 ${mine}` } : {}), ...style };
  const bg = f && (slide
    ? <motion.span layoutId={slide} aria-hidden="true" className="!absolute inset-0" style={{ background: f.bg }} transition={{ type: 'spring', stiffness: 500, damping: 40 }} />
    : <span aria-hidden="true" className="!absolute inset-0" style={{ background: f.bg }} />);
  if (onClick) {
    return (
      <button type="button" onClick={onClick} aria-label={label} aria-pressed={pressed} className={cx('brow w-full text-left transition-colors hover:bg-[rgb(36_54_130/0.8)]', className)} style={s}>
        {bg}{children}
      </button>
    );
  }
  const As = as ?? 'div';
  return <As className={cx('brow', className)} style={s} aria-label={label}>{bg}{children}</As>;
}

/** A team's short code in a colour that reads on dark rows. */
export function TeamCode({ id, colors, className }: { id: string; colors: Colors; className?: string }) {
  return <span className={cx('font-bold', className)} style={{ color: teamInk(colors.primary) }}>{id}</span>;
}

/** A small square of the team colour, for lists that are not tables. */
export function TeamDot({ color, className }: { color: string; className?: string }) {
  return <span aria-hidden="true" className={cx('inline-block size-2.5 flex-none', className)} style={{ background: color }} />;
}

type Variant = 'primary' | 'secondary' | 'quiet';

export function Button({ variant = 'secondary', className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; children: ReactNode; ref?: Ref<HTMLButtonElement> }) {
  const base = 'inline-flex min-h-11 items-center justify-center gap-2 px-4 font-bold transition-[background-color,border-color,opacity] duration-150 disabled:opacity-40';
  const v: Record<Variant, string> = {
    primary: 'chamfer bg-blue text-white enabled:hover:bg-[#2b82e8]',
    secondary: 'border-[1.5px] border-frame text-white enabled:hover:bg-[rgb(41_182_255/0.12)]',
    quiet: 'text-fg-2 enabled:hover:text-white enabled:hover:bg-[rgb(41_182_255/0.1)]',
  };
  return <button className={cx(base, v[variant], className)} {...rest}>{children}</button>;
}

/** A square icon button with a cyan frame line, 44px. */
export function IconButton({ className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button className={cx('grid size-11 flex-none place-items-center border-[1.5px] border-frame text-white transition-colors hover:bg-[rgb(41_182_255/0.12)] disabled:opacity-40', className)} {...rest}>
      {children}
    </button>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={cx('hidden border border-white/60 px-2 py-0.5 font-sans text-[13px] font-bold normal-case leading-none tracking-normal md:inline-block', className)}>{children}</kbd>;
}

/** The photo frame: 2px cyan corner brackets top-left and bottom-right, 6px outside the photo. */
export function PhotoFrame({ children, className, size = 28 }: { children: ReactNode; className?: string; size?: number }) {
  return (
    <div className={cx('relative flex-none self-start', className)}>
      {children}
      <span aria-hidden="true" className="absolute -left-1.5 -top-1.5 border-l-2 border-t-2 border-cyan" style={{ width: size, height: size }} />
      <span aria-hidden="true" className="absolute -bottom-1.5 -right-1.5 border-b-2 border-r-2 border-cyan" style={{ width: size, height: size }} />
    </div>
  );
}

/** The 2px cyan rule that fades in the middle (under the header, over the footer). */
export function FadeRule({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cx('h-0.5', className)} style={{ background: 'linear-gradient(90deg,#29b6ff,rgba(41,182,255,.15) 50%,#29b6ff)' }} />;
}

/** The wordmark. A link home, a button (to leave a game) or plain text. */
export function Wordmark({ href, onClick, label, compact }: { href?: string; onClick?: () => void; label?: string; compact?: boolean }) {
  const cls = cx('flex-none font-bold leading-none tracking-[0.14em]', compact ? 'text-[26px] lg:text-[34px]' : 'text-[30px] lg:text-[34px]');
  const tap = cx(cls, 'inline-flex min-h-11 items-center'); // a full touch target around the letters
  if (href) return <Link href={href} className={tap} aria-label={label}>Dugout</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={tap} aria-label={label}>Dugout</button>;
  return <span className={cls}>Dugout</span>;
}

/** The header bar: wordmark, a two-line cyan sub-label, a slot on the right, and the cyan rule. */
export function HeaderBar({ home, sub, children, className, sticky }: { home: ReactNode; sub?: [ReactNode, ReactNode]; children?: ReactNode; className?: string; sticky?: boolean }) {
  return (
    <header className={cx('z-30', sticky && 'sticky top-0 bg-[rgb(5_8_25/0.92)]', className)}>
      <div className="mx-auto flex h-[58px] max-w-[1440px] items-center gap-3 px-4 lg:h-[66px] lg:gap-[18px] lg:px-8">
        {home}
        {sub && (
          <div className="hidden min-w-0 flex-col text-[13px] font-semibold leading-[1.1] text-[#8fd3ff] sm:flex">
            <span className="truncate">{sub[0]}</span><span className="truncate">{sub[1]}</span>
          </div>
        )}
        <div className="ml-auto flex min-w-0 items-center gap-2 lg:gap-3">{children}</div>
      </div>
      <FadeRule className="mx-4 lg:mx-8" />
    </header>
  );
}

/** The thin cyan rule and the small wordmark at the foot of a page. */
export function Footer({ children, className }: { children?: ReactNode; className?: string }) {
  return (
    <footer className={cx('mx-auto w-full max-w-[1440px] px-4 pb-5 pt-6 lg:px-8', className)}>
      <div aria-hidden="true" className="h-[1.5px]" style={{ background: 'linear-gradient(90deg,#29b6ff,rgba(41,182,255,.1) 40%,rgba(41,182,255,.1) 60%,#29b6ff)' }} />
      <div className="mt-2.5 flex flex-wrap items-start justify-between gap-x-6 gap-y-1 text-sm font-semibold text-muted">
        <span className="tracking-[0.12em]">Dugout</span>
        {children}
      </div>
    </footer>
  );
}

/** The fixed bar at the foot of the setup and lobby screens. */
export function BottomBar({ children }: { children: ReactNode }) {
  return (
    <div className="safe-bottom fixed inset-x-0 bottom-0 z-20 border-t-[1.5px] border-frame bg-[rgb(5_8_25/0.96)] px-4 pt-3 lg:px-8">
      <div className="mx-auto flex max-w-[1440px] items-center gap-3">{children}</div>
    </div>
  );
}
