// AI-only all-time drafts, to tune the default purse.
// Usage: npm run sim:draft -- [runs] [purse in crore, or a comma list] [as-of year]
//        npm run sim:draft -- league [runs] [purses] [year]   a fantasy league's auction (src/data/league.ts), with 4 to 10 clubs
//
// The purse is right when, on average over the runs: every franchise fills its squad, spends 85–95%
// of its purse, and no franchise ends up with more than four of the top thirty players.
import { getSeason } from '../src/data/all';
import { DRAFT_DEFAULTS, draftId, withDraftRules } from '../src/data/draft';
import { CLUBS, LEAGUE_DEFAULTS, LEAGUE_SQUAD_MIN, leagueSeason } from '../src/data/league';
import { createAuction, estimateRating, simulateUntil } from '../src/engine/auction';
import { withLeagueRules } from '../src/data/leagueAuction';

if (process.argv[2] === 'league') {
  const [, , , n = '12', crore = String(LEAGUE_DEFAULTS.purseLakh / 100), year = '2027'] = process.argv;
  league(Number(n), crore.split(',').map(x => Math.round(Number(x) * 100)), Number(year));
  process.exit(0);
}

/** A league's purse is right when every club reaches the smallest squad allowed and spends most of its money. */
function league(runs: number, purses: number[], year: number): void {
  const base = getSeason(leagueSeason(year));
  for (const purseLakh of purses) for (const clubs of [4, 7, 10]) {
    const data = withLeagueRules(base, { clubs: CLUBS.slice(0, clubs).map(c => c.id), squad: LEAGUE_DEFAULTS.squad, purseLakh });
    let spent = 0, least = 1, short = 0, lots = 0;
    for (let seed = 0; seed < runs; seed++) {
      const s = createAuction(data, { realism: 0, humans: [] }, `league-${seed}`);
      simulateUntil(data, s, () => false);
      lots += s.log.length;
      for (const t of Object.values(s.teams)) {
        const share = 1 - t.purseLakh / t.startPurseLakh;
        spent += share; least = Math.min(least, share);
        if (t.squad.length < LEAGUE_SQUAD_MIN) short++;
      }
    }
    console.log(`league ${year} · ₹${purseLakh / 100} Cr · ${clubs} clubs · ${runs} runs: spend ${(100 * spent / runs / clubs).toFixed(0)}% on average (lowest ${(100 * least).toFixed(0)}%), ${short} squads under ${LEAGUE_SQUAD_MIN}, ${(lots / runs).toFixed(0)} lots`);
  }
}

const runs = Number(process.argv[2] ?? 30);
const purses = (process.argv[3] ?? String(DRAFT_DEFAULTS.purseLakh / 100)).split(',').map(x => Math.round(Number(x) * 100));
const year = process.argv[4] ? Number(process.argv[4]) : null;
const base = getSeason(draftId(year));

for (const purseLakh of purses) {
  const data = withDraftRules(base, { purseLakh });
  const top30 = new Set(data.pool.map(p => ({ id: p.id, r: estimateRating(data, p) })).sort((a, b) => b.r - a.r).slice(0, 30).map(x => x.id));
  let spendShare = 0, minShare = 1, maxShare = 0, unfilled = 0, worstTop = 0, overFour = 0, sold = 0, lots = 0;
  const topPrice: number[] = [];
  for (let seed = 0; seed < runs; seed++) {
    const s = createAuction(data, { realism: 0, humans: [] }, `draft-${seed}`);
    simulateUntil(data, s, () => false);
    sold += Object.keys(s.sold).length;
    lots += s.log.length;
    for (const t of Object.values(s.teams)) {
      const share = (t.startPurseLakh - t.purseLakh) / t.startPurseLakh;
      spendShare += share; minShare = Math.min(minShare, share); maxShare = Math.max(maxShare, share);
      if (t.squad.length < data.rules.squadMax) unfilled++;
      const top = t.squad.filter(p => top30.has(p.playerId)).length;
      worstTop = Math.max(worstTop, top);
      if (top > 4) overFour++;
    }
    topPrice.push(Math.max(...Object.values(s.sold).map(v => v.priceLakh)));
  }
  const teams = runs * data.teams.length;
  const cr = (l: number) => `₹${+(l / 100).toFixed(2)} Cr`;
  console.log(`${year ? `as of ${year}` : 'peak'} · purse ${cr(purseLakh)} · squad ${data.rules.squadMax} · ${data.pool.length} players · ${runs} runs`);
  console.log(`  spend ${(100 * spendShare / teams).toFixed(1)}% of purse on average (lowest team ${(100 * minShare).toFixed(0)}%, highest ${(100 * maxShare).toFixed(0)}%)`);
  console.log(`  squads not filled: ${unfilled} of ${teams} · most of the top 30 on one team: ${worstTop} (teams over 4: ${overFour})`);
  console.log(`  sold ${(sold / runs).toFixed(0)} of ${data.pool.length} · lots run ${(lots / runs).toFixed(0)} · dearest buy ${cr(Math.round(topPrice.reduce((a, b) => a + b, 0) / runs))} on average`);
}
