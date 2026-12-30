'use client';
// Auction settings shared by the solo setup and the online lobby.

import type { CantBidMode, RetentionMode, Speed, TakeoverMode, Visibility } from '../room/protocol';
import { DRAFT_DEFAULTS, DRAFT_YEARS, PURSE_STEPS, SQUAD_MAX, SQUAD_MIN, draftId, draftRules, draftYear, maxSquad, type DraftRules } from '../data/draft';
import { getSeasonMeta } from '../data/load';
import { money } from '../lib/format';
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

/** Online rooms: taking over an AI team once the auction is on. */
export function TakeoverChoice(p: { value: TakeoverMode; onChange: (v: TakeoverMode) => void; disabled?: boolean }) {
  return <TwoChoice title="Taking over an AI team mid-auction" opts={[['ask', 'Ask the host', 'The host approves each one'], ['open', 'Without asking', 'Anyone can take one']]} {...p} />;
}

/** The all-time draft's settings: which version of every player, squad size, overseas limits and purse. */
export function DraftOptions({ season, rules, onSeason, onRules, disabled }: {
  season: number;
  rules: DraftRules | undefined;
  onSeason: (season: number) => void;
  onRules: (r: Partial<DraftRules>) => void;
  disabled?: boolean;
}) {
  const meta = getSeasonMeta(season);
  const r = draftRules(rules, meta.pool, meta.teams.length);
  const year = draftYear(season);
  const most = maxSquad(meta.pool, meta.teams.length);
  const lastYear = DRAFT_YEARS[DRAFT_YEARS.length - 1]!;
  return (
    <div className="grid gap-5 sm:col-span-2 sm:grid-cols-2">
      <div className="grid gap-2 sm:col-span-2">
        <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="text-base font-bold">Players</span>
          <span className="text-sm font-semibold text-muted">{meta.pool} in the pool</span>
        </span>
        <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Which version of each player">
          {([[null, 'At their peak', 'Best three years of T20s'], [year ?? lastYear, 'As of a year', 'Everyone as they were then']] as const).map(([y, t, sub]) => {
            const on = (y === null) === (year === null);
            return (
              <button key={t} role="radio" aria-checked={on} disabled={disabled} onClick={() => onSeason(draftId(y))}
                className={cx('min-h-12 border-[1.5px] px-2 py-1 text-base font-bold leading-tight transition-colors disabled:opacity-50', on ? 'border-blue bg-blue' : 'border-frame enabled:hover:bg-[rgb(41_182_255/0.12)]')}>
                {t} <span className={cx('block text-[13px] font-semibold', on ? 'text-white' : 'text-fg-2')}>{sub}</span>
              </button>
            );
          })}
        </div>
        {year !== null && (
          <div className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]" role="radiogroup" aria-label="As of which year">
            <div className="flex min-w-max gap-1">
              {DRAFT_YEARS.map(y => (
                <button key={y} role="radio" aria-checked={y === year} aria-label={`As of ${y}`} disabled={disabled} onClick={() => onSeason(draftId(y))}
                  className={cx('h-11 min-w-11 px-2 text-base font-bold transition-colors disabled:opacity-50', y === year ? 'bg-blue text-white' : 'bg-row text-fg-2 enabled:hover:text-white')}>
                  {`'${String(y).slice(2)}`}
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="copy text-[13px] text-muted">Every player with an IPL contract from 2008 to 2026. Pre-IPL legends, who retired before the IPL began, aren’t in the pool yet.</p>
      </div>
      <Stepper label="Squad size" note={most < SQUAD_MAX ? `Up to ${most} with this pool` : `${SQUAD_MIN}–${SQUAD_MAX}`} value={r.squad} min={SQUAD_MIN} max={most} disabled={disabled} onChange={squad => onRules({ ...r, squad })} />
      <div className="grid grid-cols-2 gap-3">
        <Stepper label="Overseas" note="In a squad" value={r.overseas} min={0} max={r.squad} disabled={disabled} onChange={overseas => onRules({ ...r, overseas })} />
        <Stepper label="In an XI" note="Overseas" value={r.overseasXI} min={0} max={Math.min(11, r.overseas)} disabled={disabled} onChange={overseasXI => onRules({ ...r, overseasXI })} />
      </div>
      <div className="grid gap-2 sm:col-span-2">
        <span className="flex items-baseline justify-between gap-2">
          <span className="text-base font-bold">Purse</span>
          <span className="text-sm font-semibold text-muted">Each franchise · {money(DRAFT_DEFAULTS.purseLakh)} is tuned for {DRAFT_DEFAULTS.squad}</span>
        </span>
        <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Purse">
          {PURSE_STEPS.map(l => (
            <button key={l} role="radio" aria-checked={r.purseLakh === l} disabled={disabled} onClick={() => onRules({ ...r, purseLakh: l })}
              className={cx('min-h-12 border-[1.5px] px-1 text-base font-bold transition-colors disabled:opacity-50', r.purseLakh === l ? 'border-blue bg-blue' : 'border-frame enabled:hover:bg-[rgb(41_182_255/0.12)]')}>
              ₹{l / 100}<span className={cx('block text-[13px] font-semibold', r.purseLakh === l ? 'text-white' : 'text-fg-2')}>Cr</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function Stepper({ label, note, value, min, max, onChange, disabled }: { label: string; note: string; value: number; min: number; max: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <div className="grid gap-2">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-base font-bold">{label}</span>
        <span className="text-[13px] font-semibold text-muted">{note}</span>
      </span>
      <div className="flex items-stretch">
        <button type="button" aria-label={`Fewer: ${label}`} disabled={disabled || value <= min} onClick={() => onChange(value - 1)} className="grid min-h-12 w-12 flex-none place-items-center border-[1.5px] border-frame text-2xl font-bold enabled:hover:bg-[rgb(41_182_255/0.12)] disabled:opacity-40">−</button>
        <output aria-live="polite" aria-label={label} className="grid min-w-0 flex-1 place-items-center border-y-[1.5px] border-frame bg-slot text-2xl font-bold">{value}</output>
        <button type="button" aria-label={`More: ${label}`} disabled={disabled || value >= max} onClick={() => onChange(value + 1)} className="grid min-h-12 w-12 flex-none place-items-center border-[1.5px] border-frame text-2xl font-bold enabled:hover:bg-[rgb(41_182_255/0.12)] disabled:opacity-40">+</button>
      </div>
    </div>
  );
}
