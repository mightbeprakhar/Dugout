// What a shared squad says: the franchise, whose it is, the XI and bench with prices, the money and how the model
// ranks it. One plain object for every mode (careers: src/career/card.ts); drawCard.ts turns it into the picture and cardText() into the message.

import { isDraft, seasonTitle } from '../data/draft';
import { getSeasonMeta } from '../data/load';
import { checkRetention, realKeep, squadOf as lastSquad } from '../engine/retention';
import type { PlayerId, Retentions, Role, SeasonData, SquadEntry, TeamId } from '../engine/types';
import type { SampleSeason, TeamOdds } from '../sim/season';
import { money, ordinal, pct } from './format';
import { keptWord } from './kept';
import { teamMeta } from './squads';

export const SITE = 'dugout-eleven.vercel.app';

export interface CardPlayer {
  name: string;
  role: Role;
  overseas: boolean;
  /** What he cost: at the auction, or to keep. Null when our sources don't say what a kept player is paid. */
  priceLakh: number | null;
  kept: boolean;
}

export interface SquadCardModel {
  team: { id: TeamId; name: string; colors: { primary: string; onPrimary: string } };
  /** "IPL 2027 mini · Goa", "All-time draft", "Career · 2031". */
  title: string;
  /** Null: no name was given (they play as "You"). */
  owner: string | null;
  /** In batting order. */
  xi: CardPlayer[];
  /** The rest, best first. */
  bench: CardPlayer[];
  /** The figures under the header, ranking first. */
  stats: { label: string; value: string }[];
  /** What the kept players are called: "Signed" in a franchise's first season. */
  keptWord: string;
  /** How the season went, if one was played. */
  result: string | null;
}

/** "You" is how the game speaks to a player who gave no name; on a card someone else reads, it says nothing. */
export const cardOwner = (name: string | null | undefined): string | null => (name?.trim() && name.trim() !== 'You' ? name.trim() : null);

/** "R Ashwin", "J Fraser-McGurk": how a scorecard shortens a name. */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length < 2 ? name : `${parts.slice(0, -1).map(p => p[0]).join(' ')} ${parts[parts.length - 1]}`;
}

const byRating = (a: SquadEntry, b: SquadEntry) => b.rating - a.rating;
/** The XI as given and the rest of the squad, best first. */
export const splitSquad = (squad: SquadEntry[], xi: SquadEntry[], show: (p: SquadEntry) => CardPlayer) => {
  const first = new Set(xi.map(p => p.playerId));
  return { xi: xi.map(show), bench: squad.filter(p => !first.has(p.playerId)).sort(byRating).map(show) };
};

/** What each kept player cost the franchise's purse, where our sources have his contract. */
export function keptCosts(base: SeasonData, team: TeamId, chosen: PlayerId[] | undefined): Map<PlayerId, number> {
  const squad = base.retention && lastSquad(base, team);
  if (!squad) return new Map();
  const { keep, costs } = checkRetention(base, team, chosen ?? realKeep(base, team));
  const known = new Set(squad.players.filter(p => !p.est && !p.free).map(p => p.id));
  return new Map(keep.map((id, i) => [id, costs[i]!] as const).filter(([id, cost]) => cost > 0 && known.has(id)));
}

/** How far a franchise went in the sample season on the results screen. */
export function sampleResult(s: SampleSeason, team: TeamId): string {
  if (s.champion === team) return 'Champions';
  const played = (line: string) => line.split(/[^A-Za-z]+/).includes(team);
  const last = s.playoffs[s.playoffs.length - 1];
  if (last && played(last.line)) return 'Runners-up';
  const pos = `${ordinal(s.table.findIndex(r => r.id === team) + 1)} in the league`;
  return s.playoffs.some(m => played(m.line)) ? `${pos}, out in the playoffs` : pos;
}

/** A squad on the results screen: any auction or all-time draft, solo or in a room. */
export function auctionCard(o: {
  data: SeasonData;
  /** The season before any retention round, for what kept players cost. */
  base: SeasonData;
  team: TeamId;
  squad: SquadEntry[];
  /** The XI on screen, in batting order. */
  xi: SquadEntry[];
  spentLakh: number;
  leftLakh: number;
  rank: number;
  owner: string | null;
  odds: TeamOdds | null;
  sample: SampleSeason | null;
  retentions?: Retentions;
}): SquadCardModel {
  const { data } = o, t = teamMeta(data, o.team), kept = keptCosts(o.base, o.team, o.retentions?.[o.team]);
  return {
    team: { id: t.id, name: t.name, colors: t.colors },
    title: isDraft(data.season) ? seasonTitle(data.season) : `${seasonTitle(data.season)} ${data.type} · ${getSeasonMeta(data.season).venue.split(',').pop()!.trim()}`,
    owner: cardOwner(o.owner),
    ...splitSquad(o.squad, o.xi, p => ({ name: p.name, role: p.role, overseas: p.overseas, priceLakh: p.priceLakh ?? kept.get(p.playerId) ?? null, kept: p.priceLakh === null })),
    stats: [
      { label: 'Ranked', value: `${ordinal(o.rank)} of ${data.teams.length}` },
      ...(o.odds ? [{ label: 'Title odds', value: pct(o.odds.title) }] : []),
      { label: 'Spent', value: o.spentLakh ? money(o.spentLakh) : '₹0' },
      { label: 'Purse left', value: o.leftLakh ? money(o.leftLakh) : '₹0' },
    ],
    keptWord: keptWord(data.season, o.team),
    result: o.sample ? `In one simulated season: ${sampleResult(o.sample, o.team)}` : null,
  };
}

/** The longest message: short enough to read in a chat without "Read more". */
export const TEXT_MAX = 600;

/** The squad as a message: WhatsApp shows the starred line in bold. */
export function cardText(m: SquadCardModel): string {
  const write = (name: (s: string) => string) => {
    const [rank, ...rest] = m.stats;
    const odds = rest.find(s => s.label === 'Title odds'), sums = rest.filter(s => s !== odds);
    return [
      `*${m.team.name}* · ${m.title}`,
      `${m.owner ? `${m.owner} · ` : ''}${rank!.label} ${rank!.value}${odds ? ` · title odds ${odds.value}` : ''}`,
      ...(m.result ? [m.result] : []),
      '',
      ...m.xi.map((p, i) => `${i + 1}. ${name(p.name)} ${p.priceLakh === null ? m.keptWord.toLowerCase() : money(p.priceLakh)}`),
      '',
      sums.map(s => `${s.label} ${s.value}`).join(' · '),
      SITE,
    ].join('\n');
  };
  const full = write(s => s);
  return full.length <= TEXT_MAX ? full : write(shortName);
}
