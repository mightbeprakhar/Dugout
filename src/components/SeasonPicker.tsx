'use client';
// Choose which auction to replay: a row of season cards, newest first. Reads only the tiny catalog,
// so it never pulls a season's data until one is picked and started.

import { useEffect, useRef } from 'react';
import { seasonMetas, type SeasonMeta } from '../data/load';
import { money } from '../lib/format';
import { cx } from './ui';

export function SeasonPicker({ value, onChange, disabled, compact }: { value: number; onChange: (y: number) => void; disabled?: boolean; compact?: boolean }) {
  const metas = seasonMetas();
  const row = useRef<HTMLDivElement>(null);

  // keep the chosen season in view
  useEffect(() => {
    const el = row.current?.querySelector<HTMLElement>(`[data-season="${value}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [value]);

  const onKey = (e: React.KeyboardEvent) => {
    const i = metas.findIndex(m => m.season === value);
    const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -1;
    if (j < 0 || j >= metas.length || disabled) return;
    e.preventDefault();
    onChange(metas[j]!.season);
    row.current?.querySelector<HTMLElement>(`[data-season="${metas[j]!.season}"]`)?.focus();
  };

  return (
    <div
      ref={row}
      role="radiogroup"
      aria-label="Which auction"
      onKeyDown={onKey}
      className="-mx-5 flex snap-x snap-mandatory gap-2.5 overflow-x-auto px-5 pb-2 [scrollbar-width:thin] sm:-mx-8 sm:px-8"
    >
      {metas.map(m => (
        <Card key={m.season} m={m} selected={m.season === value} disabled={disabled} compact={compact} onClick={() => onChange(m.season)} />
      ))}
    </div>
  );
}

function Card({ m, selected, disabled, compact, onClick }: { m: SeasonMeta; selected: boolean; disabled?: boolean; compact?: boolean; onClick: () => void }) {
  const date = new Date(m.auctionDate).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  return (
    <button
      role="radio"
      aria-checked={selected}
      tabIndex={selected ? 0 : -1}
      data-season={m.season}
      disabled={disabled && !selected}
      onClick={onClick}
      className={cx(
        'relative flex flex-none snap-start flex-col overflow-hidden rounded-2xl border p-3.5 text-left transition-[background-color,border-color,transform] duration-150 enabled:active:scale-[0.98]',
        compact ? 'w-[190px]' : 'w-[240px] sm:w-[260px]',
        selected ? 'border-brass bg-hall-3 shadow-[0_14px_40px_-18px_#f2b544]' : 'border-line bg-hall-2/60 enabled:hover:bg-hall-3/70',
        disabled && !selected && 'opacity-50',
      )}
    >
      <span className="flex items-start justify-between gap-2">
        <span className={cx('font-display tabular font-black leading-[0.85]', compact ? 'text-4xl' : 'text-5xl', selected ? 'text-brass' : 'text-spot')}>{m.season}</span>
        <span className="flex flex-wrap justify-end gap-1 pt-0.5 text-[10px] font-bold uppercase tracking-wider">
          <span className={cx('rounded-full px-2 py-0.5', m.type === 'mega' ? 'bg-ball text-chalk' : 'bg-hall-3 text-chalk/80')}>{m.type}</span>
          {m.rtm && <span className="rounded-full border border-brass/60 px-2 py-0.5 text-brass">RTM</span>}
        </span>
      </span>
      {/* the franchises of that year, as a strip of colours */}
      <span className="mt-2.5 flex h-1.5 overflow-hidden rounded-full" aria-hidden="true">
        {m.teams.map(t => <span key={t.id} className="flex-1" style={{ background: t.colors.primary }} />)}
      </span>
      <span className="mt-2 text-xs text-mute">{date} · {m.venue.split(',').pop()?.trim()}</span>
      {!compact && <span className="mt-1.5 line-clamp-3 text-sm leading-snug text-chalk/85">{m.blurb}</span>}
      <span className="mt-auto pt-2.5 text-xs text-mute">
        {m.teams.length} teams · {m.soldOnly ? `${m.pool} sold players` : `${m.pool} players`} · {money(m.spendLakh)} spent
      </span>
    </button>
  );
}
