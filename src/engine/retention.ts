// The retention round: before the auction, each franchise chooses who to keep from last season's squad.
//
// Mini auctions: a kept player stays on his contract salary, which comes off the team's cap.
// Mega auctions: picks are charged by the season's slabs, in pick order, within its limits; unused
// retentions become Right to Match cards in the eras that had them.
//
// Each team's working cap (TeamSquad.capLakh) is its real purse plus what its real retentions cost
// under these rules, so keeping exactly the real players gives exactly the real purse.
//
// applyRetentions turns the base season plus everyone's choices into the SeasonData the auction runs
// on: released players join the pool, kept ones leave it, purses and RTM cards follow the choices.

import type { PlayerId, PoolPlayer, Retentions, RetainedPlayer, Role, SeasonData, SquadPlayer, TeamId, TeamSeason, TeamSquad } from './types';
import { freeMarketValue, marketScale, preAuctionRating, ratingFromSkills } from './rating';

export const choosable = (p: SquadPlayer) => p.real !== 'traded' && p.real !== 'left';

export const squadOf = (data: SeasonData, team: TeamId): TeamSquad | undefined => data.retention?.teams[team];

/** Whether this season has a retention round at all (2008 doesn't: there was no last season). */
export const hasRetentionRound = (data: SeasonData): boolean => !!data.retention && Object.keys(data.retention.teams).length > 0;

/** The players a team really kept, in their real pick order. */
export function realKeep(data: SeasonData, team: TeamId): PlayerId[] {
  const sq = squadOf(data, team);
  if (!sq) return data.teams.find(t => t.id === team)?.retained.map(r => r.id) ?? [];
  return sq.players.filter(p => p.real === 'kept').sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).map(p => p.id);
}

export function realRetentions(data: SeasonData): Retentions {
  const out: Retentions = {};
  for (const id of Object.keys(data.retention?.teams ?? {})) out[id] = realKeep(data, id);
  return out;
}

// ---------- ratings ----------

const ratings = new WeakMap<SeasonData, Map<PlayerId, number>>();

/** A squad player's rating as of the auction: his T20 record before it, else his retention or pool rating, else his salary. */
export function squadRating(data: SeasonData, p: SquadPlayer): number {
  if (p.rating !== undefined) return p.rating; // career mode
  let m = ratings.get(data);
  if (!m) {
    m = new Map();
    for (const t of data.teams) for (const r of t.retained) m.set(r.id, r.ratingEstimate);
    for (const q of data.pool) m.set(q.id, preAuctionRating(q, data.rules.minPlayerPriceLakh, q.skill));
    ratings.set(data, m);
  }
  if (p.skill) return ratingFromSkills(p.role, p.skill); // no base price: he isn't in the register
  return m.get(p.id) ?? preAuctionRating({ basePriceLakh: Math.min(200, Math.max(data.rules.minPlayerPriceLakh, p.salaryLakh)), status: p.status, role: p.role, set: '' }, data.rules.minPlayerPriceLakh);
}

// ---------- costs and limits ----------

/** What each kept player costs against the cap, in the order given. */
export function pickCosts(data: SeasonData, team: TeamId, keep: PlayerId[]): number[] {
  const r = data.retention!.rules;
  const sq = squadOf(data, team)!;
  const find = (id: PlayerId) => sq.players.find(p => p.id === id)!;
  if (r.kind === 'mini') return keep.map(id => find(id).salaryLakh);
  const realIds = realKeep(data, team);
  const asReal = keep.length === realIds.length && keep.every(id => realIds.includes(id));
  const charged = keep.map(find).filter(p => !(asReal && p.free));
  const n = r.slabsBy === 'capped' ? charged.filter(p => p.status === 'capped').length : charged.length;
  const slabs = r.slabs ?? {};
  const sched = slabs[String(n)] ?? slabs.any ?? slabs[String(Math.max(...Object.keys(slabs).map(Number).filter(Number.isFinite)))] ?? [];
  let k = 0;
  return keep.map(id => {
    const p = find(id);
    if (asReal && p.free) return 0;
    const real = p.real === 'kept' ? p.retainLakh : undefined;
    // Past the last slab (only real lists can get there, where our data has more than the rules allow) costs nothing.
    const slab = p.status !== 'capped' && r.uncappedLakh != null ? r.uncappedLakh : (sched[k++] ?? 0);
    if (r.cost === 'agreed' && real != null) return real;
    if (r.cost === 'max' && real != null) return Math.max(slab, real);
    return slab;
  });
}

export interface RetentionCheck {
  keep: PlayerId[];
  costs: number[];
  spentLakh: number;
  purseLakh: number;
  squad: number;
  overseas: number;
  slotsLeft: number;
  overseasLeft: number;
  rtmCards: number;
  rtmUncappedOnly: boolean;
  /** Exactly the real choices (which are always allowed, even where our data breaks a rule). */
  real: boolean;
  errors: string[];
}

const cr = (lakh: number) => `₹${(lakh / 100).toFixed(lakh % 100 === 0 ? 0 : 2).replace(/0$/, '')} Cr`;

export function checkRetention(data: SeasonData, team: TeamId, keep: PlayerId[]): RetentionCheck {
  const ret = data.retention!;
  const r = ret.rules;
  const sq = squadOf(data, team)!;
  const rules = data.rules;
  const errors: string[] = [];
  const seen = new Set<PlayerId>();
  const players: SquadPlayer[] = [];
  for (const id of keep) {
    const p = sq.players.find(x => x.id === id);
    if (!p) { errors.push('That player is not in your squad'); continue; }
    if (!choosable(p)) { errors.push(`${p.name} is not yours to keep`); continue; }
    if (seen.has(id)) continue;
    seen.add(id);
    players.push(p);
  }
  const ids = players.map(p => p.id);
  const realIds = realKeep(data, team);
  const real = ids.length === realIds.length && (r.kind === 'mini' ? ids.every(id => realIds.includes(id)) : ids.every((id, i) => realIds[i] === id));
  const costs = pickCosts(data, team, ids);
  const spentLakh = costs.reduce((a, b) => a + b, 0);
  const purseLakh = sq.capLakh - spentLakh;
  const overseas = players.filter(p => p.overseas).length;
  const capped = players.filter(p => p.status === 'capped');
  const realTeam = data.teams.find(t => t.id === team);
  let rtmCards = 0, rtmUncappedOnly = false;
  if (rules.rtm && r.rtmByRetained) {
    if (real) { rtmCards = realTeam?.rtmCards ?? 0; rtmUncappedOnly = !!realTeam?.rtmUncappedOnly; }
    else {
      rtmCards = r.rtmByRetained[Math.min(ids.length, r.rtmByRetained.length - 1)] ?? 0;
      rtmUncappedOnly = rtmCards > 0 && r.rtmUncappedOnlyAtCapped != null && capped.length >= r.rtmUncappedOnlyAtCapped;
    }
  }
  if (!real) {
    if (r.kind === 'mega') {
      if (r.maxRetain != null && ids.length > r.maxRetain) errors.push(`Retain at most ${r.maxRetain}`);
      if (r.maxCapped != null && capped.length > r.maxCapped) errors.push(`At most ${r.maxCapped} capped players`);
      if (r.maxCappedIndian != null && capped.filter(p => !p.overseas).length > r.maxCappedIndian) errors.push(`At most ${r.maxCappedIndian} capped Indians`);
      if (r.maxIndian != null && players.filter(p => !p.overseas).length > r.maxIndian) errors.push(`At most ${r.maxIndian} Indians`);
      if (r.maxOverseas != null && overseas > r.maxOverseas) errors.push(`At most ${r.maxOverseas} overseas`);
      if (r.maxUncapped != null && players.filter(p => p.status !== 'capped').length > r.maxUncapped) errors.push(`At most ${r.maxUncapped} uncapped`);
    }
    if (ids.length > rules.squadMax) errors.push(`Squad is over ${rules.squadMax}`);
    if (overseas > rules.overseasMax) errors.push(`More than ${rules.overseasMax} overseas`);
    if (purseLakh < 0) errors.push(`Over the cap by ${cr(-purseLakh)}`);
    else if (purseLakh < Math.max(0, rules.squadMin - ids.length) * rules.minPlayerPriceLakh) errors.push(`Leave ${cr(Math.max(0, rules.squadMin - ids.length) * rules.minPlayerPriceLakh)} to reach ${rules.squadMin} players`);
  }
  return {
    keep: ids, costs, spentLakh, purseLakh, squad: ids.length, overseas,
    slotsLeft: rules.squadMax - ids.length, overseasLeft: rules.overseasMax - overseas,
    rtmCards, rtmUncappedOnly, real, errors,
  };
}

// ---------- AI ----------

const IDEAL: Record<Role, number> = { WK: 2, BAT: 6, AR: 6, PACE: 6, SPIN: 3 };

/**
 * An AI franchise's retentions. From realism 0.5 up it keeps its real players. Below that it chooses
 * on value: rating, role need and salary (or slab) against what the player would fetch at auction.
 * Age counts through the rating (rating.ts OLD).
 */
export function aiRetention(data: SeasonData, team: TeamId, realism: number, rnd: () => number): PlayerId[] {
  if (realism >= 0.5) return realKeep(data, team);
  const sq = squadOf(data, team);
  if (!sq) return [];
  const mega = data.retention!.rules.kind === 'mega';
  const rated = data.pool.map(p => ({ rating: preAuctionRating(p, data.rules.minPlayerPriceLakh, p.skill), basePriceLakh: p.basePriceLakh, overseas: p.overseas }));
  const purse = Object.values(data.retention!.teams).reduce((a, t) => a + t.capLakh, 0);
  const scale = marketScale(rated, purse * (mega ? 0.85 : 0.35), data.teams.length * (mega ? data.rules.squadMax - 3 : 8), data.teams.length * (mega ? data.rules.overseasMax - 1 : 3), data.teams.length);
  const cands = sq.players.filter(choosable).map(p => {
    const rating = squadRating(data, p);
    const worth = freeMarketValue(rating, data.rules.minPlayerPriceLakh, scale) * (0.85 + 0.3 * rnd());
    return { p, rating, worth };
  });
  const keep: PlayerId[] = [];
  const roles: Record<Role, number> = { WK: 0, BAT: 0, AR: 0, PACE: 0, SPIN: 0 };
  if (mega) {
    cands.sort((a, b) => b.rating - a.rating || b.worth - a.worth);
    for (const c of cands) {
      if (c.rating < 72) break;
      const trial = [...keep, c.p.id];
      const chk = checkRetention(data, team, trial);
      if (chk.errors.length) continue;
      const cost = chk.costs[chk.costs.length - 1]!;
      if (c.worth < cost * 0.85) continue;
      keep.push(c.p.id);
    }
  } else {
    cands.sort((a, b) => (b.worth - b.p.salaryLakh) - (a.worth - a.p.salaryLakh));
    for (const c of cands) {
      if (c.rating < 58 || c.worth < c.p.salaryLakh * 0.9) continue;
      if (roles[c.p.role] >= IDEAL[c.p.role] + 1) continue;
      const trial = [...keep, c.p.id];
      if (checkRetention(data, team, trial).errors.length) continue;
      if (trial.length > data.rules.squadMax - 4) break;
      keep.push(c.p.id);
      roles[c.p.role]++;
    }
  }
  return keep;
}

// ---------- the season after retentions ----------

const applied = new WeakMap<SeasonData, Map<string, SeasonData>>();

const keyOf = (r: Retentions) => JSON.stringify(Object.keys(r).sort().map(k => [k, r[k]]));

/**
 * The season as it stands after everyone's retentions. Teams with no entry, or with exactly their
 * real choices, are as they really were. Memoised: the same choices give the same object.
 */
export function applyRetentions(data: SeasonData, choices: Retentions): SeasonData {
  const ret = data.retention;
  if (!ret) return data;
  let byKey = applied.get(data);
  if (!byKey) { byKey = new Map(); applied.set(data, byKey); }
  const key = keyOf(choices);
  const hit = byKey.get(key);
  if (hit) return hit;

  // Who ends up kept, by whom.
  const keptBy = new Map<PlayerId, TeamId>();
  const final = new Map<TeamId, PlayerId[]>();
  for (const t of data.teams) {
    const sq = ret.teams[t.id];
    const keep = sq && choices[t.id] ? checkRetention(data, t.id, choices[t.id]!).keep : t.retained.map(r => r.id);
    final.set(t.id, keep);
    for (const id of keep) keptBy.set(id, t.id);
  }

  const teams: TeamSeason[] = data.teams.map(t => {
    const sq = ret.teams[t.id];
    if (!sq || !choices[t.id]) return t;
    const chk = checkRetention(data, t.id, choices[t.id]!);
    if (chk.real) return t;
    const retained: RetainedPlayer[] = chk.keep.map(id => {
      const p = sq.players.find(x => x.id === id)!;
      const was = data.teams.flatMap(x => x.retained).find(r => r.id === id);
      return { id, name: p.name, ...(p.country ? { country: p.country } : {}), role: p.role, overseas: p.overseas, ratingEstimate: was?.ratingEstimate ?? squadRating(data, p) };
    });
    const out: TeamSeason = { ...t, purseLakh: chk.purseLakh, retained };
    delete out.rtmCards; delete out.rtmUncappedOnly;
    if (data.rules.rtm) { out.rtmCards = chk.rtmCards; if (chk.rtmUncappedOnly) out.rtmUncappedOnly = true; }
    return out;
  });

  // Released players who were really kept come into the pool; kept players who were really in it leave.
  const inPool = new Set(data.pool.map(p => p.id));
  const fresh: { p: SquadPlayer; team: TeamId }[] = [];
  const added = new Set<PlayerId>();
  for (const [team, sq] of Object.entries(ret.teams)) {
    for (const p of sq.players) {
      if (!choosable(p) || keptBy.has(p.id) || inPool.has(p.id) || added.has(p.id)) continue;
      added.add(p.id);
      fresh.push({ p, team });
    }
  }
  const basePool = data.pool.filter(p => !keptBy.has(p.id));
  const rate = (q: PoolPlayer) => preAuctionRating(q, data.rules.minPlayerPriceLakh, q.skill);
  const rated = basePool.map(q => ({ q, r: rate(q) }));
  const newcomers: (PoolPlayer & { at: number })[] = fresh.map(({ p, team }, i) => {
    const rating = squadRating(data, p);
    const base = basePriceFor(rated, p, rating, data.rules.minPlayerPriceLakh);
    const like = rated.filter(x => x.q.role === p.role && x.q.status === p.status && x.q.overseas === p.overseas);
    const near = (like.length ? like : rated.filter(x => x.q.role === p.role)).length ? (like.length ? like : rated.filter(x => x.q.role === p.role)) : rated;
    const anchor = near.slice().sort((a, b) => Math.abs(a.q.basePriceLakh - base) - Math.abs(b.q.basePriceLakh - base) || Math.abs(a.r - rating) - Math.abs(b.r - rating))[0]?.q;
    return {
      id: p.id, lot: 0, set: anchor?.set ?? 'R1', name: p.name, country: p.country ?? (p.overseas ? '' : 'India'), overseas: p.overseas, role: p.role, status: p.status,
      basePriceLakh: base,
      ...(data.rules.rtm ? { prevTeam: team } : {}),
      ...(p.played ? { played: p.played } : {}),
      ...(p.skill ? { skill: p.skill } : {}),
      ...(p.rating !== undefined ? { rating: p.rating } : {}),
      at: (anchor?.lot ?? 1e6) + 0.001 * (i + 1),
    };
  });
  const ordered = [...basePool.map(q => ({ q, at: q.lot })), ...newcomers.map(({ at, ...q }) => ({ q: q as PoolPlayer, at }))].sort((a, b) => a.at - b.at);
  const pool = ordered.map(({ q }, i) => ({ ...q, lot: i + 1 }));
  const poolIds = new Set(pool.map(p => p.id));
  const byId = new Map(data.pool.map(p => [p.id, p]));
  const realGone = data.results.filter(r => !poolIds.has(r.playerId) && keptBy.get(r.playerId) !== r.team).map(r => ({ team: r.team, role: byId.get(r.playerId)!.role }));
  const out: SeasonData = {
    ...data, teams, pool,
    results: data.results.filter(r => poolIds.has(r.playerId)),
    realGone, fresh: newcomers.map(p => p.id),
  };
  byKey.set(key, out);
  return out;
}

/** Base price for a player newly in the pool: what the pool's players of his status and rating chose. */
function basePriceFor(rated: { q: PoolPlayer; r: number }[], p: SquadPlayer, rating: number, minLakh: number): number {
  const same = rated.filter(x => x.q.status === p.status && x.q.overseas === p.overseas);
  const from = same.length >= 5 ? same : rated.filter(x => x.q.status === p.status);
  for (const w of [2, 4, 7, 12]) {
    const near = from.filter(x => Math.abs(x.r - rating) <= w).map(x => x.q.basePriceLakh).sort((a, b) => a - b);
    if (near.length >= 3) return near[Math.floor(near.length / 2)]!;
  }
  const top = Math.max(minLakh, ...from.map(x => x.q.basePriceLakh));
  return rating >= 80 ? top : minLakh;
}
