'use client';
// Two big buttons, one on. Apart from SettingsFields.tsx because the home page asks who can find a new room.

import type { Visibility } from '../room/protocol';
import { cx } from './ui';

/** Two or three big buttons, one of them picked. */
export function TwoChoice<T extends string>({ title, note, opts, value, onChange, disabled }: { title: string; note?: string; opts: [T, string, string][]; value: T; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="grid gap-2">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-base font-bold">{title}</span>
        {note && <span className="text-sm font-semibold text-muted">{note}</span>}
      </span>
      <div className={cx('grid gap-1.5', opts.length > 2 ? 'sm:grid-cols-3' : 'grid-cols-2')} role="radiogroup" aria-label={title}>
        {opts.map(([v, t, sub]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} disabled={disabled} onClick={() => onChange(v)}
            className={cx('min-h-12 border-[1.5px] px-2 py-1 text-base font-bold leading-tight transition-colors disabled:opacity-50', value === v ? 'border-blue bg-blue' : 'border-frame enabled:hover:bg-[rgb(41_182_255/0.12)]')}>
            {t} <span className={cx('block text-[13px] font-semibold', value === v ? 'text-white' : 'text-fg-2')}>{sub}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Online rooms: join by code only, or on the Live rooms list for anyone. */
export function VisibilityChoice(p: { value: Visibility; onChange: (v: Visibility) => void; disabled?: boolean }) {
  return <TwoChoice title="Who can find this room" opts={[['private', 'Private', 'Join with the code'], ['public', 'Public', 'On the Live rooms list']]} {...p} />;
}
