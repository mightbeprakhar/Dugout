// Which photo of a player to show: he has several, each with the date it was taken, and an auction shows him
// as he looked then. The dates come from data/photos/index.json (npm run data:photos): { id: [200901, 2015, -201803] },
// year and month or just the year, minus for a photo under a non-commercial licence.

import index from '../../data/photos/index.json';
import config from '../../data/photos/config.json';
import { isDraft, draftYear } from '../data/draft';
import { getSeasonMeta } from '../data/load';
import type { PlayerId, SeasonData } from '../engine/types';

/** An auction (the year and month it was held, as 201801), or the years a peak covers. */
export type When = number | { from: number; to: number };

const year = (d: number) => Math.floor(d / 100);
/** The photos of a player we may show, oldest first, as year and month. Only a year: December, so it never counts as "before" too early. */
const DATES = new Map<string, number[]>(Object.entries(index as Record<string, number[]>).flatMap(([id, ds]) => {
  const ok = ds.filter(d => config.nonCommercial || d > 0).map(Math.abs).map(d => (d < 10000 ? d * 100 + 12 : d));
  return ok.length ? [[id, ok] as const] : [];
}));

/**
 * The best photo for a moment, by the year it was taken. An auction: the last one taken before it, or if
 * there's none, the first after. A peak: one from those years, nearest the middle, or else the nearest to them.
 */
export function pickPhoto(dates: readonly number[], when: When): number | null {
  if (!dates.length) return null;
  if (typeof when === 'number') return year(dates.filter(d => d <= when).at(-1) ?? dates[0]!);
  const { from, to } = when, mid = (from + to) / 2;
  const away = (d: number) => { const y = year(d); return y < from ? from - y + 100 : y > to ? y - to + 100 : Math.abs(y - mid); };
  return year(dates.reduce((a, b) => (away(b) < away(a) ? b : a)));
}

/** When this season's players are seen: at the auction, or in the all-time draft at the version of him on offer. */
export function whenOf(data: SeasonData, id: PlayerId): When {
  if (!isDraft(data.season)) return Number(getSeasonMeta(data.season).auctionDate.slice(0, 7).replace('-', ''));
  const ver = data.pool.find(p => p.id === id)?.ver;
  if (ver && !ver.asOf) return { from: ver.from, to: ver.to };
  return (ver?.to ?? draftYear(data.season) ?? 2026) * 100 + (ver?.pre ? 3 : 12);
}

/** His photo's address for this auction, or null: then he gets the illustrated card. */
export function photoUrl(data: SeasonData, id: PlayerId): string | null {
  const dates = DATES.get(id);
  const y = dates && pickPhoto(dates, whenOf(data, id));
  return y ? `/players/${id}/${y}.webp` : null;
}

const asked = new Set<string>();
/** Fetches photos the hall is about to need (the next lots), once each. */
export function preloadPhotos(data: SeasonData, ids: readonly PlayerId[]): void {
  for (const id of ids) {
    const url = photoUrl(data, id);
    if (!url || asked.has(url)) continue;
    asked.add(url);
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
  }
}
