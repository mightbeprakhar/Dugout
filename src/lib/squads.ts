// Rebuild squads on the client from season data plus the public auction log.

import { estimateRating, player } from '../engine/auction';
import type { SeasonData, SquadEntry, TeamId, TeamSeason, TeamState } from '../engine/types';
import type { PublicAuction } from '../room/protocol';

export function teamMeta(data: SeasonData, id: TeamId): TeamSeason {
  const t = data.teams.find(x => x.id === id);
  if (!t) throw new Error(`Unknown team ${id}`);
  return t;
}

export function squadOf(data: SeasonData, a: PublicAuction | null, id: TeamId): SquadEntry[] {
  const t = teamMeta(data, id);
  const squad: SquadEntry[] = t.retained.map(r => ({ playerId: r.id, name: r.name, role: r.role, overseas: r.overseas, rating: r.ratingEstimate, priceLakh: null }));
  if (a) for (const e of a.log) {
    if (e.kind !== 'sold' || e.team !== id) continue;
    const p = player(data, e.playerId);
    squad.push({ playerId: p.id, name: p.name, role: p.role, overseas: p.overseas, rating: estimateRating(data, p), priceLakh: e.priceLakh });
  }
  return squad;
}

export function teamState(data: SeasonData, a: PublicAuction, id: TeamId): TeamState {
  const t = a.teams[id]!;
  return { ...t, squad: squadOf(data, a, id) };
}

export interface TeamSummary {
  id: TeamId;
  purseLakh: number;
  squad: number;
  slotsLeft: number;
  overseasLeft: number;
}

export function summaries(data: SeasonData, a: PublicAuction | null): TeamSummary[] {
  return data.teams.map(t => {
    const squad = squadOf(data, a, t.id);
    return {
      id: t.id,
      purseLakh: a?.teams[t.id]?.purseLakh ?? t.purseLakh,
      squad: squad.length,
      slotsLeft: data.rules.squadMax - squad.length,
      overseasLeft: data.rules.overseasMax - squad.filter(p => p.overseas).length,
    };
  });
}

const CITY: Record<string, string> = {
  CSK: 'Chennai', MI: 'Mumbai', KKR: 'Kolkata', SRH: 'Hyderabad', DCH: 'Hyderabad', DC: 'Delhi', DD: 'Delhi',
  PBKS: 'Punjab', KXIP: 'Punjab', RR: 'Rajasthan', GT: 'Gujarat', GL: 'Gujarat', LSG: 'Lucknow', KTK: 'Kochi',
  PWI: 'Pune', RPS: 'Pune',
};

/** The short place name a broadcast puts beside the team code. */
export function teamCity(t: { id: string; name: string }): string {
  if (t.id === 'RCB') return t.name.includes('Bengaluru') ? 'Bengaluru' : 'Bangalore';
  return CITY[t.id] ?? t.name.split(' ')[0]!;
}
