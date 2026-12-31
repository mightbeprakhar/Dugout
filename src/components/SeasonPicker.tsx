'use client';
// Choose which auction to replay: a strip of years to jump around the eras, and a row of season cards,
// newest first, after the all-time draft. Reads only the tiny catalog, so it never pulls a season's data
// until one is picked.

import { useEffect, useRef } from 'react';
import { getSeasonMeta, seasonMetas, type SeasonMeta } from '../data/catalog';
import { DRAFT_PEAK, isDraft } from '../data/draft';
import { money } from '../lib/format';
import { cx } from './ui';

/** `real`: only the real seasons, without the all-time draft (career mode). */
export function SeasonPicker({ value, onChange, disabled, compact, real }: { value: number; onChange: (y: number) => void; disabled?: boolean; compact?: boolean; real?: boolean }) {
  const metas = seasonMetas();
  const row = useRef<HTMLDivElement>(null);

  // keep the chosen season in view
  useEffect(() => {
    const el = row.current?.querySelector<HTMLElement>(`[data-season="${isDraft(value) ? DRAFT_PEAK : value}"]`);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [value]);

  // the draft card is first in the row; every draft variant selects it
  const order = [...(real ? [] : [DRAFT_PEAK]), ...metas.map(m => m.season)];
  const at = isDraft(value) ? DRAFT_PEAK : value;
  const onKey = (e: React.KeyboardEvent) => {
    const i = order.indexOf(at);
    const j = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -1;
    if (j < 0 || j >= order.length || disabled) return;
    e.preventDefault();
    onChange(order[j]!);
    row.current?.querySelector<HTMLElement>(`[data-season="${order[j]}"]`)?.focus();
  };

  return (
    <div>
      <YearStrip real={real} metas={metas} value={value} disabled={disabled} onPick={y => { if (!(isDraft(y) && isDraft(value))) onChange(y); }} />
    <div
      ref={row}
      role="radiogroup"
      aria-label="Which auction"
      onKeyDown={onKey}
      className="scroll-thin -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-2.5 overflow-x-auto px-4 pb-2 lg:-mx-8 lg:scroll-px-8 lg:px-8"
    >
      {!real && <DraftCard selected={isDraft(value)} disabled={disabled} compact={compact} onClick={() => { if (!isDraft(value)) onChange(DRAFT_PEAK); }} />}
      {metas.map(m => (
        <Card key={m.season} m={m} selected={m.season === value} disabled={disabled} compact={compact} onClick={() => onChange(m.season)} />
      ))}
    </div>
    </div>
  );
}

/** Every year at a glance: mega auctions carry a cyan bar, and the chosen year is filled blue. */
function YearStrip({ metas, value, disabled, onPick, real }: { real?: boolean; metas: SeasonMeta[]; value: number; disabled?: boolean; onPick: (y: number) => void }) {
  const years = metas.slice().sort((a, b) => a.season - b.season);
  return (
    <div className="-mx-4 mb-3 overflow-x-auto px-4 [scrollbar-width:none] lg:mx-0 lg:px-0" role="group" aria-label="Jump to a year">
      <div className="flex min-w-max gap-1">
        {!real && <button
          type="button"
          aria-pressed={isDraft(value)}
          aria-label="All-time draft"
          disabled={disabled && !isDraft(value)}
          onClick={() => onPick(DRAFT_PEAK)}
          className={cx(
            'relative mr-1.5 h-11 px-3 text-base font-bold transition-colors duration-150',
            isDraft(value) ? 'bg-blue text-white' : 'bg-row text-cyan enabled:hover:bg-[rgb(36_54_130/0.85)] enabled:hover:text-white',
            disabled && !isDraft(value) && 'opacity-40',
          )}
        >
          All-time
        </button>}
        {years.map(m => {
          const on = m.season === value;
          return (
            <button
              key={m.season}
              type="button"
              aria-pressed={on}
              aria-label={`IPL ${m.season}${m.type === 'mega' ? ', mega auction' : ''}`}
              disabled={disabled && !on}
              onClick={() => onPick(m.season)}
              className={cx(
                'relative h-11 min-w-11 px-2 text-base font-bold transition-colors duration-150',
                on ? 'bg-blue text-white' : 'bg-row text-fg-2 enabled:hover:bg-[rgb(36_54_130/0.85)] enabled:hover:text-white',
                disabled && !on && 'opacity-40',
              )}
            >
              {`'${String(m.season).slice(2)}`}
              {m.type === 'mega' && <span aria-hidden="true" className={cx('absolute inset-x-2.5 bottom-1 h-0.5', on ? 'bg-white' : 'bg-cyan')} />}
            </button>
          );
        })}
      </div>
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
        'frame flex flex-none snap-start flex-col p-3.5 text-left transition-[background-color] duration-150',
        compact ? 'w-[200px]' : 'w-[250px] lg:w-[270px]',
        selected ? 'bg-[rgb(31_116_214/0.32)]' : 'enabled:hover:bg-[rgb(24_36_96/0.9)]',
        disabled && !selected && 'opacity-50',
      )}
      style={selected ? { ['--color-frame' as string]: '#29b6ff', borderWidth: 2 } : undefined}
    >
      <span className="flex items-start justify-between gap-2">
        <span className={cx('font-bold leading-[0.85]', compact ? 'text-[36px]' : 'text-[44px]')}>{m.season}</span>
        <span className="flex flex-wrap justify-end gap-1.5 pr-2 pt-0.5 text-[13px] font-bold text-cyan">
          <span>{m.type}</span>
          {m.rtm && <span className="text-white">· RTM</span>}
        </span>
      </span>
      {/* the franchises of that year, as a strip of colours */}
      <span className="mt-2.5 flex h-1.5 gap-px" aria-hidden="true">
        {m.teams.map(t => <span key={t.id} className="flex-1" style={{ background: t.colors.primary }} />)}
      </span>
      <span className="mt-2 text-[13px] font-semibold text-muted">{date} · {m.venue.split(',').pop()?.trim()}</span>
      {!compact && <span className="copy mt-1.5 line-clamp-3 text-sm leading-snug text-fg-2">{m.blurb}</span>}
      <span className="mt-auto pt-2.5 text-[13px] font-semibold text-muted">
        {m.teams.length} teams · {m.soldOnly ? `${m.pool} sold` : `${m.pool} players`} · {money(m.purseLakh)}
      </span>
    </button>
  );
}

/** The all-time draft: every IPL player, bid for by today's ten franchises. */
function DraftCard({ selected, disabled, compact, onClick }: { selected: boolean; disabled?: boolean; compact?: boolean; onClick: () => void }) {
  const m = getSeasonMeta(DRAFT_PEAK);
  return (
    <button
      role="radio"
      aria-checked={selected}
      tabIndex={selected ? 0 : -1}
      data-season={DRAFT_PEAK}
      disabled={disabled && !selected}
      onClick={onClick}
      className={cx(
        'frame flex flex-none snap-start flex-col p-3.5 text-left transition-[background-color] duration-150',
        compact ? 'w-[200px]' : 'w-[250px] lg:w-[270px]',
        selected ? 'bg-[rgb(31_116_214/0.32)]' : 'bg-[rgb(41_182_255/0.08)] enabled:hover:bg-[rgb(24_36_96/0.9)]',
        disabled && !selected && 'opacity-50',
      )}
      style={selected ? { ['--color-frame' as string]: '#29b6ff', borderWidth: 2 } : undefined}
    >
      <span className="flex items-start justify-between gap-2">
        <span className={cx('font-bold leading-[0.85]', compact ? 'text-[30px]' : 'text-[36px]')}>All-time<br />draft</span>
        <span className="pr-2 pt-0.5 text-[13px] font-bold text-cyan">2008–26</span>
      </span>
      <span className="mt-2.5 flex h-1.5 gap-px" aria-hidden="true">
        {m.teams.map(t => <span key={t.id} className="flex-1" style={{ background: t.colors.primary }} />)}
      </span>
      {!compact && <span className="copy mt-2 line-clamp-3 text-sm leading-snug text-fg-2">Every IPL player at his best three years, for today’s ten franchises. Build the all-time XI.</span>}
      <span className="mt-auto pt-2.5 text-[13px] font-semibold text-muted">{m.teams.length} teams · {m.pool} players</span>
    </button>
  );
}
