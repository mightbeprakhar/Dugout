import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ids from '../data/photos/ids.json';
import credits from '../data/photos/credits.json';

const DIR = join(__dirname, '..', 'public', 'players');
const FREE = /^(cc0|cc[ -]by(-sa)?([ -][0-9.]+.*)?|public domain|pd\b.*|attribution(-sharealike)?\b.*|godl[- ]india)$/i;

describe('player photos', () => {
  const c = credits as Record<string, { name: string; artist: string; license: string; source: string }>;
  it('every photo is credited, freely licensed and from Commons', () => {
    expect(Object.keys(c)).toEqual(ids);
    for (const [id, x] of Object.entries(c)) {
      expect(existsSync(join(DIR, `${id}.webp`)), id).toBe(true);
      expect(x.license, id).toMatch(FREE);
      expect(x.source, id).toMatch(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
      expect(x.artist, id).toBeTruthy();
    }
  });
  it('no photo file without a credit', () => {
    const files = existsSync(DIR) ? readdirSync(DIR).filter(f => f.endsWith('.webp')).map(f => f.slice(0, -5)) : [];
    for (const f of files) expect(c[f], f).toBeDefined();
  });
});
