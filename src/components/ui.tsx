// Small shared pieces: the bidding paddle (the game's signature shape), buttons, team swatches.

import type { ButtonHTMLAttributes, CSSProperties, ReactNode, Ref } from 'react';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

/** An auction paddle: a round head carrying the franchise's short name, on a short handle. */
export function Paddle({ label, color, on, size = 44, className }: { label: string; color: string; on: string; size?: number; className?: string }) {
  return (
    <span className={cx('relative inline-flex flex-none flex-col items-center', className)} style={{ width: size, height: size * 1.32 }} aria-hidden="true">
      <span
        className="font-display grid place-items-center rounded-full font-extrabold leading-none shadow-[inset_0_-3px_0_rgb(0_0_0/0.22),0_6px_18px_-6px_rgb(0_0_0/0.6)]"
        style={{ width: size, height: size, background: color, color: on, fontSize: size * (label.length > 3 ? 0.3 : 0.36), letterSpacing: '0.02em' }}
      >
        {label}
      </span>
      <span className="-mt-[2px] rounded-b-md" style={{ width: size * 0.2, height: size * 0.34, background: `linear-gradient(${color}, color-mix(in oklab, ${color} 55%, black))` }} />
    </span>
  );
}

export function TeamDot({ color, className }: { color: string; className?: string }) {
  return <span aria-hidden="true" className={cx('inline-block size-2.5 flex-none rounded-full', className)} style={{ background: color }} />;
}

type Variant = 'brass' | 'ghost' | 'quiet' | 'team';

export function Button({ variant = 'ghost', className, style, teamColor, teamOn, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; teamColor?: string; teamOn?: string; children: ReactNode; ref?: Ref<HTMLButtonElement> }) {
  const base = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 font-semibold transition-[transform,background-color,opacity] duration-150 active:scale-[0.97] disabled:opacity-40 disabled:active:scale-100';
  const v: Record<Variant, string> = {
    brass: 'bg-brass text-hall hover:bg-[#ffc65c]',
    ghost: 'border border-line bg-hall-2/70 text-chalk hover:bg-hall-3',
    quiet: 'text-mute hover:text-chalk hover:bg-hall-2/60',
    team: 'hover:brightness-110',
  };
  const s: CSSProperties = variant === 'team' ? { background: teamColor, color: teamOn, ...style } : style ?? {};
  return <button className={cx(base, v[variant], className)} style={s} {...rest}>{children}</button>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="hidden rounded-md bg-black/25 px-1.5 py-0.5 font-sans text-[11px] font-semibold leading-none md:inline-block">{children}</kbd>;
}
