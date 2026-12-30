// The photo manifest (data/photos/manifest.json): every photo with its author, licence and source. Server only: the
// credits pages read it; the game itself bundles just the dates (src/lib/photos.ts).

import manifest from '../../data/photos/manifest.json';
import config from '../../data/photos/config.json';

export interface PhotoCredit {
  year: number;
  date: string;
  /** No date anywhere: this is the day it was uploaded. */
  guess?: boolean;
  /** Non-commercial licence. */
  nc?: boolean;
  file: string;
  artist: string;
  license: string;
  licenseUrl?: string;
  /** A photo we were given may have no page of its own. */
  source?: string;
  by: string;
}
type Entry = { name: string; photos: PhotoCredit[] };

/** Players by name, with the photos the game may show. */
export const photoCredits = (): { id: string; name: string; photos: PhotoCredit[] }[] =>
  Object.entries(manifest as Record<string, Entry>)
    .map(([id, x]) => ({ id, name: x.name, photos: x.photos.filter(p => config.nonCommercial || !p.nc) }))
    .filter(x => x.photos.length)
    .sort((a, b) => a.name.localeCompare(b.name));
