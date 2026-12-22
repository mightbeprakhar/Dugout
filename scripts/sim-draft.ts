// AI-only all-time drafts, to tune the default purse.
// Usage: npm run sim:draft -- [runs] [purse in crore, or a comma list] [as-of year]
//
// The purse is right when, on average over the runs: every franchise fills its squad, spends 85–95%
// of its purse, and no franchise ends up with more than four of the top thirty players.
import { getSeason } from '../src/data/all';
import { DRAFT_DEFAULTS, draftId, withDraftRules } from '../src/data/draft';
import { createAuction, estimateRating, simulateUntil } from '../src/engine/auction';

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
