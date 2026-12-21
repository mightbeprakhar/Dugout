'use client';
// Auction settings shared by the solo setup and the online lobby.

import type { CantBidMode, RetentionMode, Speed } from '../room/protocol';
import { cx } from './ui';

export function RealismSlider({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  const label = value >= 0.85 ? 'Replays history closely' : value >= 0.55 ? 'Mostly like the real night' : value >= 0.25 ? 'Loosely like the real night' : 'Free market';
  return (
    <label className="grid gap-2">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-base font-bold">How the AI bids</span>
        <span className="text-sm font-semibold text-cyan">{label}</span>
      </span>
      <input type="range" min={0} max={1} step={0.05} value={value} disabled={disabled} onChange={e => onChange(Number(e.target.value))} className="h-8 w-full" />
      <span className="flex justify-between text-[13px] font-semibold text-muted"><span>Free market</span><span>Replay history</span></span>
    </label>
  );
}

export function SpeedChoice({ value, onChange, disabled }: { value: Speed; onChange: (v: Speed) => void; disabled?: boolean }) {
  const opts: [Speed, string][] = [['normal', '5 s'], ['fast', '3 s'], ['turbo', '1.6 s']];
  return (
    <div className="grid gap-2">
      <span className="text-base font-bold">Hammer timer</span>
      <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Hammer timer">
        {opts.map(([s, t]) => (
          <button key={s} role="radio" aria-checked={value === s} disabled={disabled} onClick={() => onChange(s)}
            className={cx('min-h-12 border-[1.5px] text-base font-bold transition-colors disabled:opacity-50', value === s ? 'border-blue bg-blue' : 'border-frame enabled:hover:bg-[rgb(41_182_255/0.12)]')}>
            {s} <span className={cx('block text-[13px] font-semibold', value === s ? 'text-white' : 'text-fg-2')}>{t}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Retentions: as they really happened, or a retention round where each player picks their own. */
export function RetentionChoice({ value, onChange, disabled, season }: { value: RetentionMode; onChange: (v: RetentionMode) => void; disabled?: boolean; season: number }) {
  const opts: [RetentionMode, string, string][] = [['real', 'As it really happened', 'Real squads and purses'], ['pick', 'Pick your own', 'Keep or release last season’s squad']];
  const none = season <= 2008;
  return (
    <div className="grid gap-2">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-base font-bold">Retentions</span>
        {none && <span className="text-sm font-semibold text-muted">No round in 2008: there was no last season</span>}
      </span>
      <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Retentions">
        {opts.map(([v, t, sub]) => (
          <button key={v} role="radio" aria-checked={value === v} disabled={disabled || none} onClick={() => onChange(v)}
            className={cx('min-h-12 border-[1.5px] px-2 py-1 text-base font-bold leading-tight transition-colors disabled:opacity-50', value === v && !none ? 'border-blue bg-blue' : 'border-frame enabled:hover:bg-[rgb(41_182_255/0.12)]')}>
            {t} <span className={cx('block text-[13px] font-semibold', value === v && !none ? 'text-white' : 'text-fg-2')}>{sub}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Lots your franchise can't bid on (overseas or squad full, purse too thin): speed through them or watch them. */
export function CantBidChoice({ value, onChange, note }: { value: CantBidMode; onChange: (v: CantBidMode) => void; note?: string }) {
  const opts: [CantBidMode, string, string][] = [['speed', 'Speed through', 'Show each result, then move on'], ['watch', 'Watch them', 'Run the full hammer timer']];
  return (
    <div className="grid gap-2">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-base font-bold">Lots I can’t bid on</span>
        <span className="text-sm font-semibold text-muted">{note ?? 'Overseas or squad full, purse too thin'}</span>
      </span>
      <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Lots I can’t bid on">
        {opts.map(([v, t, sub]) => (
          <button key={v} role="radio" aria-checked={value === v} onClick={() => onChange(v)}
            className={cx('min-h-12 border-[1.5px] px-2 py-1 text-base font-bold leading-tight transition-colors', value === v ? 'border-blue bg-blue' : 'border-frame hover:bg-[rgb(41_182_255/0.12)]')}>
            {t} <span className={cx('block text-[13px] font-semibold', value === v ? 'text-white' : 'text-fg-2')}>{sub}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
