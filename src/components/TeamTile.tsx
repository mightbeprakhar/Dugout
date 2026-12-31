'use client';
// A franchise to pick before the auction: colours, purse, open slots.

import type { SeasonData, TeamSeason } from '../engine/types';
import { personalityOf } from '../engine/personality';
import { money } from '../lib/format';
import { firstSeason, keptPhrase } from '../lib/kept';
import { teamFill, teamInk } from '../lib/teamInk';
import { cx } from './ui';

export function TeamTile({ data, team, selected, takenBy, onClick, disabled, badge }: {
  data: SeasonData; team: TeamSeason; selected?: boolean; takenBy?: string | null; onClick?: () => void; disabled?: boolean; badge?: string;
}) {
  const slots = data.rules.squadMax - team.retained.length;
  const style = personalityOf(team.id);
  const os = data.rules.overseasMax - team.retained.filter(p => p.overseas).length;
  const f = teamFill(team.colors);
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={cx(
        'frame flex w-full min-w-0 items-stretch gap-0 !p-0 text-left transition-[background-color] duration-150 disabled:opacity-45',
        selected ? 'bg-[rgb(31_116_214/0.32)]' : 'enabled:hover:bg-[rgb(24_36_96/0.9)]',
      )}
      style={selected ? { ['--color-frame' as string]: '#29b6ff', borderWidth: 2 } : undefined}
    >
      <span className="grid w-16 flex-none place-items-center text-xl font-bold" style={{ background: f.bg, color: f.fg }}>{team.id}</span>
      <span className="min-w-0 flex-1 px-3 py-2.5">
        <span className="line-clamp-2 block text-base font-bold leading-tight">{team.name}</span>
        <span className={cx('mt-0.5 block text-[13px] font-semibold text-muted', !firstSeason(data.season, team.id) && 'truncate')}>{slots} slots · {os} OS{data.draft ? '' : ` · ${team.retained.length} ${keptPhrase(data.season, team.id)}`}</span>
        <span className="mt-0.5 block truncate text-[13px] font-semibold text-cyan" title={`As an AI rival: ${style.blurb}`}>AI · {style.label}</span>
        {(takenBy || badge) && <span className="mt-0.5 block truncate text-[13px] font-bold" style={{ color: teamInk(team.colors.primary) }}>{takenBy ?? badge}</span>}
      </span>
      <span className="flex-none self-center whitespace-nowrap pr-3 text-lg font-bold lg:pr-4 lg:text-xl">{money(team.purseLakh)}</span>
    </button>
  );
}
