'use client';
// A franchise to pick before the auction: colours, purse, open slots.

import type { SeasonData, TeamSeason } from '../engine/types';
import { personalityOf } from '../engine/personality';
import { money } from '../lib/format';
import { Paddle, cx } from './ui';

export function TeamTile({ data, team, selected, takenBy, onClick, disabled, badge }: {
  data: SeasonData; team: TeamSeason; selected?: boolean; takenBy?: string | null; onClick?: () => void; disabled?: boolean; badge?: string;
}) {
  const slots = data.rules.squadMax - team.retained.length;
  const style = personalityOf(team.id);
  const os = data.rules.overseasMax - team.retained.filter(p => p.overseas).length;
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={cx(
        'group relative flex items-center gap-3 overflow-hidden rounded-2xl border p-3 text-left transition-[transform,background-color,border-color] duration-150 enabled:active:scale-[0.98] disabled:opacity-45',
        selected ? 'border-transparent bg-hall-3' : 'border-line bg-hall-2/60 enabled:hover:bg-hall-3/70',
      )}
      style={selected ? { boxShadow: `inset 0 0 0 2px ${team.colors.primary}, 0 14px 40px -18px ${team.colors.primary}` } : undefined}
    >
      <Paddle label={team.id} color={team.colors.primary} on={team.colors.onPrimary} size={46} className={cx('transition-transform duration-200', selected ? '-translate-y-1 -rotate-6' : 'group-hover:-translate-y-0.5')} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold leading-tight">{team.name}</span>
        <span className="mt-0.5 block truncate text-xs text-mute">{slots} slots · {os} overseas · {team.retained.length} retained</span>
        <span className="mt-1 block truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-spot/70" title={`As an AI rival: ${style.blurb}`}>{style.label}</span>
        {(takenBy || badge) && <span className="mt-1 block truncate text-xs font-semibold text-brass">{takenBy ?? badge}</span>}
      </span>
      <span className="font-display tabular flex-none text-2xl font-bold text-brass">{money(team.purseLakh)}</span>
    </button>
  );
}
