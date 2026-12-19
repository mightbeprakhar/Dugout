'use client';
// Auction settings shared by the solo setup and the online lobby.

import type { Speed } from '../room/protocol';
import { cx } from './ui';

export function RealismSlider({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const label = value >= 0.85 ? 'Replays history closely' : value >= 0.55 ? 'Mostly like the real night' : value >= 0.25 ? 'Loosely like the real night' : 'Free market';
  return (
    <label className="grid gap-2">
      <span className="flex items-baseline justify-between gap-2">
        <span className="font-semibold">How the AI bids</span>
        <span className="text-sm text-brass">{label}</span>
      </span>
      <input type="range" min={0} max={1} step={0.05} value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))} className="h-8 w-full" />
      <span className="flex justify-between text-xs text-mute"><span>Free market</span><span>Replay history</span></span>
    </label>
  );
}

export function SpeedChoice({ value, onChange, disabled }: { value: Speed; onChange: (v: Speed) => void; disabled?: boolean }) {
  const opts: [Speed, string][] = [['normal', '5 s'], ['fast', '3 s'], ['turbo', '1.6 s']];
  return (
    <div className="grid gap-2">
      <span className="font-semibold">Hammer timer</span>
      <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Hammer timer">
        {opts.map(([s, t]) => (
          <button key={s} role="radio" aria-checked={value === s} disabled={disabled} onClick={() => onChange(s)}
            className={cx('min-h-12 rounded-xl text-sm font-semibold capitalize transition-colors disabled:opacity-50', value === s ? 'bg-brass text-hall' : 'border border-line hover:bg-hall-3')}>
            {s} <span className="block text-xs font-normal opacity-75">{t}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
