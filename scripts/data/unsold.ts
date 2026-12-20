// Players who went unsold at the 2008-2020 auctions, beyond the ledger's own UNSOLD rows.
// The full unsold lists (iplt20.com and the ESPNcricinfo "sold and unsold" articles that
// Wikipedia cites) are not in our sources, so this is what the public Wikipedia pages name.
// Hand-copied from the page text; base prices are not given there and are estimated from
// each player's record before the auction (never from a later sale).

const WP = (title: string) => `en.wikipedia.org/wiki/${title}`;
const PC = (y: number) => WP(`List_of_${y}_Indian_Premier_League_personnel_changes`);

export interface UnsoldList { source: string; names: string[] }

/**
 * Seasons whose Wikipedia page says replacements had to come from the pool of players who
 * went unsold at that auction: every ledger REPLACEMENT row of the season was unsold there.
 */
export const REPLACEMENTS_FROM_UNSOLD: Record<number, string> = {
  2011: `${PC(2011)} ("the replacements had to be chosen from the pool of players who went unsold in the January auction")`,
  2012: `${PC(2012)} ("the replacements have to be chosen from the pool of players who went unsold in the auction")`,
  2014: `${PC(2014)} (same rule)`,
  2015: `${PC(2015)} (same rule)`,
  2018: `${PC(2018)} (same rule)`,
};

export const UNSOLD: Record<number, UnsoldList[]> = {
  2011: [
    { source: `${PC(2012)}, retirements: "did not return after being unsold in 2011 auction"`, names: ['Sanath Jayasuriya', 'Makhaya Ntini'] },
  ],
  2012: [
    { source: `${PC(2013)}, retirements: "went unsold at the 2012 auction"`, names: ['VVS Laxman'] },
  ],
  2014: [
    { source: `${PC(2014)}, auction summary: "remain unsold"`, names: ['Praveen Kumar', 'Subramaniam Badrinath', 'Abhimanyu Mithun', 'RP Singh', 'Mahela Jayawardene', 'Tillakaratne Dilshan', 'Ian Bell', 'Alex Hales'] },
  ],
  2015: [
    { source: `${PC(2015)}, auction summary: "remained unsold at the auction"`, names: ['Kumar Sangakkara', 'Ross Taylor', 'Alex Hales', 'Cameron White', 'Tillakaratne Dilshan'] },
  ],
  2018: [
    { source: `${PC(2018)}, auction summary: "remain unsold"`, names: ['Lasith Malinga', 'Dale Steyn', 'Ishant Sharma', 'Hashim Amla', 'Joe Root'] },
    { source: `${PC(2019)}, released players marked REP ("unsold originally in 2018 auction but later signed up as a replacement")`, names: ['Liam Plunkett', 'Junior Dala', 'Heinrich Klaasen', 'Corey Anderson', 'Alex Hales', 'David Willey'] },
  ],
  2019: [
    { source: `${PC(2019)}, auction summary: "remained unsold"`, names: ['Cheteshwar Pujara', 'Brendon McCullum', 'Alex Hales'] },
    { source: `${PC(2020)}, released players marked REP ("unsold originally in the 2019 auction but later signed up as a replacement")`, names: ['Jagadeesha Suchith', 'Scott Kuggeleijn', 'KC Cariappa', 'Matthew Kelly', 'Alzarri Joseph', 'Beuran Hendricks', 'Dale Steyn', 'Sandeep Warrier'] },
  ],
};

/** Every source behind a season's extra unsold players, for season.json. */
export function unsoldSources(season: number): string[] {
  return [...(REPLACEMENTS_FROM_UNSOLD[season] ? [REPLACEMENTS_FROM_UNSOLD[season]!] : []), ...(UNSOLD[season] ?? []).map(u => u.source)];
}
