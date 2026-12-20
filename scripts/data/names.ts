// Full names for players our sources only give as scorecard initials ("CM Gautam").
// Merged into the display-name alias table, so every season shows the full name; the
// reverse mapping keeps the Cricsheet match (and so the player's record) working.
//
// Each entry names where the full name comes from. Players commonly known by their
// initials keep them (KEEP_INITIALS), and names we have no source for stay as they are
// (listed in scripts/data/README.md).

export const FULL_NAMES: Record<string, { name: string; source: string }> = {
  'CM Gautam': { name: 'Chidhambaram Muralidharen Gautam', source: 'Wikidata Q6937294' },
  'HS Sharath': { name: 'Hosagavi Shivalingaiah Sharath', source: 'Wikidata Q5636017' },
  'J Arunkumar': { name: 'Jagadeesh Arunkumar', source: 'Wikidata Q13638714' },
  'KC Cariappa': { name: 'Konganda Charamanna Cariappa', source: 'Wikidata Q19891104' },
  'KP Appanna': { name: 'Kotarangada Prabhu Appanna', source: 'Wikidata Q13116549' },
  'V Koushik': { name: 'Vasuki Koushik', source: 'Wikidata (V Koushik)' },
  'J Suchith': { name: 'Jagadeesha Suchith', source: 'en.wikipedia.org/wiki/List_of_2020_Indian_Premier_League_personnel_changes; auction ledger' },
  'N Jagadeesan': { name: 'Narayan Jagadeesan', source: 'auction ledger (2021 on, iplt20.com)' },
  'KL Shrijith': { name: 'Shrijith Krishnan', source: 'auction ledger' },
  'P Vijay Kumar': { name: 'Paidikalva Vijaykumar', source: 'auction ledger; en.wikipedia.org/wiki/List_of_2008_Indian_Premier_League_auctions_and_personnel_signings' },
  'G Ajitesh': { name: 'Ajitesh Guruswamy', source: 'auction ledger (iplt20.com)' },
  'VY Mahesh': { name: 'Yo Mahesh', source: 'auction ledger and Wikipedia 2008 (the same player is "Yo Mahesh" there)' },
  'C Hari Nishaanth': { name: 'Hari Nishanth', source: 'auction ledger alias table (iplt20.com 2021)' },
  'M Nidheesh': { name: 'Mattakandathil Dineshan Nidheesh', source: 'en.wikipedia.org/wiki/M._D._Nidheesh' },
  'JS Mohammad': { name: 'J Syed Mohammad', source: 'Cricsheet (the ledger\'s "JS Mohammad" is Cricsheet\'s "J Syed Mohammad")' },
};

/** Known by their initials: the initials are the name, not a scorecard abbreviation. */
export const KEEP_INITIALS = ['MS Dhoni', 'KL Rahul', 'RP Singh', 'JP Duminy', 'VVS Laxman', 'T Natarajan', 'VRV Singh'];
