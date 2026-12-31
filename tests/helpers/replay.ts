import { readFileSync } from 'node:fs';
import type { FantasyPlayer } from '../../src/fantasy/types';
import type { CricsheetMatch } from '../../src/fantasy/cricsheet';

const file = <T>(n: string): T => JSON.parse(readFileSync(new URL(`../../data/fantasy/${n}`, import.meta.url), 'utf8')) as T;
export const replayFile = file<Record<string, string>>('replay-2026.json');
export const players2026 = file<FantasyPlayer[]>('players-2026.json');
export const players2027 = file<FantasyPlayer[]>('players-2027.json');
export const match2026 = (cs: string): CricsheetMatch => JSON.parse(replayFile[cs]!) as CricsheetMatch;
