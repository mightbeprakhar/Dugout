// Builds data/seasons/<year>/ for past auctions from public sources, plus stats.json (time-accurate
// IPL record and sim skills) for every season including 2027.
//
//   npx tsx scripts/data/build-seasons.ts <sources-dir>
//
// See scripts/data/README.md for what goes in <sources-dir>. Re-running is deterministic.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PoolPlayer, RealResult, Role, Rules, Status, TeamSeason } from '../../src/engine/types';
import { franchiseOf, matchPerson, nameScore, norm, readCricsheet, readCsv, slug, type Cricsheet, type CsPerson } from './sources';
import { iplWindow, phaseBowlType, REGISTER_MID, skillsFor, t20Skills, type StatLine } from './skills';
import { COMPS, leagueFactors, readT20, recordAt, teamsBefore, type Factor, type T20 } from './t20';
import { internationalAt, peakWindows, rateAt, type RateFields } from './rate';
import { type IntlRecord, combinedValue, PEAK_CURVE, priorRating, ratingFromSkills, ratingFromValue } from '../../src/engine/rating';
import { REPLACEMENTS_FROM_UNSOLD, UNSOLD, unsoldSources } from './unsold';
import { FULL_NAMES } from './names';
import { fillCountries, nationFix } from './countries';
import { CANON, unifyPlayers } from './identity';
import { readBorn } from './ages';
import { clash, pinned, readNames } from './people';
import { roleFix } from './roles';
import { fixRoles, fixSets, fixStatuses } from './status';

const SRC = process.argv[2];
if (!SRC) { console.error('usage: tsx scripts/data/build-seasons.ts <sources-dir>'); process.exit(1); }
const OUT = join(import.meta.dirname, '../../data/seasons');
const P = (...p: string[]) => join(SRC, ...p);

// ---------- teams across eras ----------

const COLORS: Record<string, { primary: string; onPrimary: string }> = {
  CSK: { primary: '#f9cd05', onPrimary: '#231900' }, DC: { primary: '#2f5be8', onPrimary: '#fff' }, GT: { primary: '#a9bbd9', onPrimary: '#0f1a2e' },
  KKR: { primary: '#8150cc', onPrimary: '#fff' }, LSG: { primary: '#22c3d0', onPrimary: '#002b30' }, MI: { primary: '#4aa3ff', onPrimary: '#04203f' },
  PBKS: { primary: '#ff5a52', onPrimary: '#2a0003' }, RR: { primary: '#ff3d9a', onPrimary: '#2b0016' }, RCB: { primary: '#d8282f', onPrimary: '#fff' },
  SRH: { primary: '#ff7a1a', onPrimary: '#2a1200' },
  DD: { primary: '#3b6fd6', onPrimary: '#fff' }, // Delhi Daredevils: royal blue with red trim
  KXIP: { primary: '#e8303a', onPrimary: '#fff' }, // Kings XI Punjab: red and silver
  DCH: { primary: '#b9c6da', onPrimary: '#0d1a33' }, // Deccan Chargers: silver and navy
  KTK: { primary: '#f08a24', onPrimary: '#2a1200' }, // Kochi Tuskers Kerala: orange
  PWI: { primary: '#35c3cf', onPrimary: '#002b30' }, // Pune Warriors India: turquoise
  GL: { primary: '#f6b428', onPrimary: '#2a1a00' }, // Gujarat Lions: saffron gold
  RPS: { primary: '#d6338a', onPrimary: '#fff' }, // Rising Pune Supergiant: magenta
};
const NAMES: Record<string, string> = {
  CSK: 'Chennai Super Kings', DC: 'Delhi Capitals', DD: 'Delhi Daredevils', GT: 'Gujarat Titans', KKR: 'Kolkata Knight Riders',
  LSG: 'Lucknow Super Giants', MI: 'Mumbai Indians', PBKS: 'Punjab Kings', KXIP: 'Kings XI Punjab', RR: 'Rajasthan Royals',
  RCB: 'Royal Challengers Bangalore', SRH: 'Sunrisers Hyderabad',
  DCH: 'Deccan Chargers', KTK: 'Kochi Tuskers Kerala', PWI: 'Pune Warriors India', GL: 'Gujarat Lions', RPS: 'Rising Pune Supergiant',
};
const teamName = (id: string, S: number) =>
  id === 'RCB' && S >= 2025 ? 'Royal Challengers Bengaluru' : id === 'RPS' && S === 2016 ? 'Rising Pune Supergiants' : NAMES[id]!;
const TEAM_OF_NAME: Record<string, string> = {
  'Chennai Super Kings': 'CSK', 'Mumbai Indians': 'MI', 'Royal Challengers Bangalore': 'RCB', 'Royal Challengers Bengaluru': 'RCB',
  'Kolkata Knight Riders': 'KKR', 'Sunrisers Hyderabad': 'SRH', 'Rajasthan Royals': 'RR', 'Delhi Daredevils': 'DD', 'Delhi Capitals': 'DC',
  'Kings XI Punjab': 'KXIP', 'Punjab Kings': 'PBKS', 'Gujarat Titans': 'GT', 'Lucknow Super Giants': 'LSG',
};

const STEPS: Rules['bidSteps'] = [
  { belowLakh: 100, stepLakh: 5 }, { belowLakh: 200, stepLakh: 10 }, { belowLakh: 500, stepLakh: 20 }, { belowLakh: null, stepLakh: 25 },
];

interface Config {
  season: number; type: 'mini' | 'mega'; auctionDate: string; venue: string;
  teams: string[];
  rules: Rules & { rtm?: { finalRaise: boolean } };
  purses: Record<string, number>;
  rtm?: Record<string, number>;
  slabs: number[]; // base-price slabs, for estimating base prices we don't have
  sources: Record<string, string>;
  notes: string[];
  sim: Record<string, unknown>;
  /** Seasons built from the 2008-2026 auction ledger (github.com/Akshitha133/ipl-moneyball). */
  ledger?: {
    usd?: number; // rupees per US dollar on auction day (2008-2013 auctions were in dollars)
    derive?: boolean; // retained lists are partial: add players who played for the team the season before and after
    prev?: Record<string, string>; // franchise whose squad a team took over (SRH from Deccan in 2013)
    pursesEstimated?: boolean;
  };
}

const base = (minPrice: number, squadMax = 25, squadMin = 18, overseasMax = 8): Rules => ({
  squadMax, squadMin, overseasMax, overseasInXIMax: 4, rtmCards: 0, minPlayerPriceLakh: minPrice, bidSteps: STEPS, acceleratedRound: true,
});

const KALIL = 'Sold players by season, 2013-2022 (github.com/kalilurrahman/IPLAuctionData, compiled from public auction reports)';
const CRICSHEET = 'Cricsheet IPL ball-by-ball data, 2008-2026 (cricsheet.org, via the github.com/ritesh-ojha/IPL-DATASET mirror): squads who played each season, and every player\'s record before the auction';
const LEDGER = 'IPL auction ledger 2008-2026 (github.com/Akshitha133/ipl-moneyball, data/ipl_auction_cleaned_v2.csv): sold, unsold, retained, drafted and traded players with prices, compiled from iplt20.com auction pages (2021 on) and Wikipedia personnel lists backed by ESPNcricinfo and Cricbuzz (2008-2020)';

const CONFIGS: Config[] = [
  {
    season: 2014, type: 'mega', auctionDate: '2014-02-12', venue: 'ITC Gardenia, Bengaluru',
    teams: ['CSK', 'DD', 'KKR', 'KXIP', 'MI', 'RR', 'RCB', 'SRH'],
    rules: { ...base(10, 27, 16, 9), rtm: { finalRaise: false } },
    purses: { CSK: 2100, MI: 2100, RR: 2100, RCB: 3050, KKR: 3800, SRH: 3800, KXIP: 4350, DD: 6000 }, // KXIP: Miller plus an uncapped retention (4 Cr)
    rtm: { CSK: 1, MI: 1, RR: 1, RCB: 1, KKR: 2, SRH: 2, KXIP: 2, DD: 3 }, // Wikipedia, List of 2014 IPL personnel changes
    slabs: [10, 20, 30, 50, 100, 150, 200],
    sources: { results: KALIL, squads: CRICSHEET, retentions: 'Retention lists and the 60 Cr purse with 12.5 / 9.5 / 7.5 / 5.5 / 4 Cr deductions, as widely reported in Jan 2014' },
    notes: [
      'The pool is the 154 players who were sold plus the unsold players our sources name (see below); the full register and the real lot order are not in our sources, so sets and order are arranged by us in the IPL style, from base price and each player\'s record before the auction.',
      'Base prices are not in our sources: they are estimated from each player\'s IPL record before the auction and the 2014 slabs (never from the sale price). Capped/uncapped status for Indian players is a guess from that record. Overseas status comes from the sold list.',
      'Purses follow the retention deductions (60 Cr less 12.5 / 9.5 / 7.5 / 5.5 / 4 Cr per retained player); RTM cards per team from Wikipedia’s 2014 personnel changes list (three for no retentions, two for one or two, one for three or more).',
      'Squad limits (16-27, 9 overseas) and bid steps are approximate.',
      'RTM eligibility uses the 2013 squads that played (Cricsheet).',
    ],
    sim: {
      impactPlayer: false,
      format: { kind: 'roundRobin', description: '8 teams, each plays the other seven home and away: 14 league matches each, 56 in all. Top four reach Qualifier 1, Eliminator, Qualifier 2 and the Final.' },
      home: { CSK: 'chepauk', DD: 'kotla', KKR: 'eden', KXIP: 'pca', MI: 'wankhede', RR: 'sms', RCB: 'chinnaswamy', SRH: 'uppal' },
      playoffs: { q1: 'eden', eliminator: 'brabourne', q2: 'brabourne', final: 'chinnaswamy' },
      notes: ['The first 20 matches of 2014 were played in the UAE; the simulator plays every league game at home grounds.'],
    },
  },
  {
    season: 2018, type: 'mega', auctionDate: '2018-01-27', venue: 'ITC Gardenia, Bengaluru',
    teams: ['CSK', 'DD', 'KKR', 'KXIP', 'MI', 'RR', 'RCB', 'SRH'],
    rules: { ...base(20), rtm: { finalRaise: false } },
    purses: { CSK: 4700, MI: 4700, RCB: 4900, DD: 4700, KKR: 5900, SRH: 5900, RR: 6750, KXIP: 6750 },
    rtm: { CSK: 2, MI: 2, RCB: 2, DD: 2, KKR: 3, SRH: 3, RR: 3, KXIP: 3 },
    slabs: [20, 30, 40, 50, 75, 100, 150, 200],
    sources: { results: KALIL, squads: CRICSHEET, retentions: 'Retention lists and remaining purses announced 4 Jan 2018 (80 Cr purse; 15 / 11 / 7 Cr deductions for three, 12.5 / 8.5 for two, 12.5 for one)' },
    notes: [
      'The pool is the 169 players who were sold plus the unsold players our sources name (see below); the full 578-player register and the real lot order are not in our sources, so sets and order are arranged by us in the IPL style, from base price and each player\'s record before the auction.',
      'Base prices are not in our sources: they are estimated from each player\'s IPL record before the auction and the 2018 slabs (never from the sale price). Capped/uncapped status for Indian players is a guess from that record.',
      'RTM cards follow the rule of five retentions and RTMs combined, at most three RTMs; CSK and RR (back from suspension) could match players from their 2015 squads.',
      'Steve Smith and David Warner were retained but later banned for the 2018 season; the simulator still lets them play.',
    ],
    sim: {
      impactPlayer: false,
      format: { kind: 'roundRobin', description: '8 teams, each plays the other seven home and away: 14 league matches each, 56 in all. Top four reach Qualifier 1, Eliminator, Qualifier 2 and the Final.' },
      home: { CSK: 'chepauk', DD: 'kotla', KKR: 'eden', KXIP: 'pca', MI: 'wankhede', RR: 'sms', RCB: 'chinnaswamy', SRH: 'uppal' },
      playoffs: { q1: 'wankhede', eliminator: 'eden', q2: 'eden', final: 'wankhede' },
      notes: ['CSK moved most of their 2018 home games to Pune; the simulator keeps them at Chepauk.'],
    },
  },
  {
    season: 2022, type: 'mega', auctionDate: '2022-02-12', venue: 'ITC Gardenia, Bengaluru',
    teams: ['CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RR', 'RCB', 'SRH'],
    rules: base(20),
    purses: { PBKS: 7200, SRH: 6800, RR: 6200, LSG: 5980, RCB: 5700, GT: 5200, CSK: 4800, MI: 4800, KKR: 4800, DC: 4750 },
    slabs: [20, 30, 40, 50, 75, 100, 150, 200],
    sources: {
      pool: 'IPL 2022 auction dataset (github.com/jprakashkce/IPL_2022-AuctionAnalysis, the widely shared Kaggle compilation): every listed player with base price, type, 2021 team and buyer, plus retained and draft picks',
      squads: CRICSHEET, purses: 'Remaining purses after retentions and the GT/LSG draft, as announced',
    },
    notes: [
      'The dataset has the players who went under the hammer (sold or unsold), not the full 590 register; the real lot order and sets are not in it, so sets and order are arranged by us in the IPL style, from base price and each player\'s record before the auction.',
      'Capped/uncapped status is inferred from the base price; nationality comes from other seasons\' lists where the dataset lacks it.',
    ],
    sim: {
      impactPlayer: false,
      format: { kind: 'groups', groups: [['MI', 'KKR', 'RR', 'DC', 'LSG'], ['CSK', 'SRH', 'RCB', 'PBKS', 'GT']], description: '10 teams in two groups of five (the real 2022 groups): 14 league matches each, 70 in all. Top four reach Qualifier 1, Eliminator, Qualifier 2 and the Final.' },
      neutral: ['wankhede', 'brabourne', 'dypatil', 'mca'],
      playoffs: { q1: 'eden', eliminator: 'eden', q2: 'motera', final: 'motera' },
      notes: ['The 2022 league stage was played only in Mumbai and Pune; the simulator spreads league games over those four grounds with no home advantage.'],
    },
  },
  {
    season: 2023, type: 'mini', auctionDate: '2022-12-23', venue: 'Grand Hyatt, Kochi',
    teams: ['CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RR', 'RCB', 'SRH'],
    rules: base(20),
    purses: { SRH: 4225, PBKS: 3220, LSG: 2335, MI: 2055, CSK: 2045, DC: 1945, GT: 1925, RR: 1320, RCB: 875, KKR: 705 },
    slabs: [20, 30, 40, 50, 75, 100, 150, 200],
    ledger: {},
    sources: { ledger: LEDGER, squads: CRICSHEET, purses: 'Remaining purses after the Nov 2022 retentions, as announced' },
    notes: [
      'The pool is every player on the auction list (sold or unsold, from iplt20.com); the real lot order is not in our sources, so sets and order are arranged by us in the IPL style, from base price and each player\'s record before the auction.',
      'Capped/uncapped status is inferred from the base price.',
    ],
    sim: {
      impactPlayer: true,
      format: { kind: 'groups', groups: [['MI', 'RR', 'KKR', 'RCB', 'DC'], ['CSK', 'PBKS', 'SRH', 'GT', 'LSG']], description: '10 teams in two groups of five: 14 league matches each, 70 in all. Top four reach Qualifier 1, Eliminator, Qualifier 2 and the Final. First season of the Impact Player.' },
      home: { CSK: 'chepauk', DC: 'kotla', GT: 'motera', KKR: 'eden', LSG: 'ekana', MI: 'wankhede', PBKS: 'pca', RR: 'sms', RCB: 'chinnaswamy', SRH: 'uppal' },
      playoffs: { q1: 'chepauk', eliminator: 'chepauk', q2: 'motera', final: 'motera' },
      notes: [],
    },
  },
  {
    season: 2024, type: 'mini', auctionDate: '2023-12-19', venue: 'Coca-Cola Arena, Dubai',
    teams: ['CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RR', 'RCB', 'SRH'],
    rules: base(20),
    purses: { GT: 3815, SRH: 3400, KKR: 3270, CSK: 3140, PBKS: 2910, DC: 2895, RCB: 2325, MI: 1775, RR: 1450, LSG: 1315 },
    slabs: [20, 30, 40, 50, 75, 100, 150, 200],
    ledger: {},
    sources: { ledger: LEDGER, squads: CRICSHEET, purses: 'Remaining purses after the Nov 2023 retentions and trades, as announced' },
    notes: [
      'The pool is every player on the auction list (sold or unsold, from iplt20.com); the real lot order is not in our sources, so sets and order are arranged by us in the IPL style, from base price and each player\'s record before the auction.',
      'Capped status is a guess from the base price.',
    ],
    sim: {
      impactPlayer: true,
      format: { kind: 'groups', groups: [['MI', 'RR', 'KKR', 'RCB', 'DC'], ['CSK', 'PBKS', 'SRH', 'GT', 'LSG']], description: '10 teams in two groups of five (groups assumed): 14 league matches each, 70 in all. Top four reach Qualifier 1, Eliminator, Qualifier 2 and the Final.' },
      home: { CSK: 'chepauk', DC: 'kotla', GT: 'motera', KKR: 'eden', LSG: 'ekana', MI: 'wankhede', PBKS: 'mullanpur', RR: 'sms', RCB: 'chinnaswamy', SRH: 'uppal' },
      playoffs: { q1: 'motera', eliminator: 'motera', q2: 'chepauk', final: 'chepauk' },
      notes: ['The 2024 groups are assumed to match 2023.'],
    },
  },
  {
    season: 2025, type: 'mega', auctionDate: '2024-11-24', venue: 'Abadi Al Johar Arena, Jeddah',
    teams: ['CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RR', 'RCB', 'SRH'],
    rules: { ...base(30), rtm: { finalRaise: true } },
    purses: {},
    slabs: [30, 40, 50, 75, 100, 125, 150, 200],
    sources: {
      pool: 'Official TATA IPL 2025 Auction List with RTM, 19 Nov 2024 (577 players, set order, reserve prices, capped status, 2024 team and RTM eligibility), as transcribed in github.com/Venu200723/ipl-auction',
      retentions: 'Official IPL 2025 retained players, prices and remaining purses (iplt20.com), and RTM cards per team as reported on 31 Oct 2024',
      results: 'IPL 2025 mega auction results (github.com/souvik1053/IPL-2025-Mega-Auction-Dataset)',
      squads: CRICSHEET,
    },
    notes: [
      'RTM follows the 2025 rule: after the hammer the old team can claim its RTM, the winning bidder may raise once, and the old team then matches or lets him go. MI and SRH may only use their RTM on uncapped players.',
      'bidSteps are approximate.',
    ],
    sim: {
      impactPlayer: true,
      format: { kind: 'groups', groups: [['KKR', 'CSK', 'RR', 'RCB', 'PBKS'], ['MI', 'SRH', 'GT', 'DC', 'LSG']], description: '10 teams in two groups of five: 14 league matches each, 70 in all. Top four reach Qualifier 1, Eliminator, Qualifier 2 and the Final.' },
      home: { CSK: 'chepauk', DC: 'kotla', GT: 'motera', KKR: 'eden', LSG: 'ekana', MI: 'wankhede', PBKS: 'mullanpur', RR: 'sms', RCB: 'chinnaswamy', SRH: 'uppal' },
      playoffs: { q1: 'mullanpur', eliminator: 'mullanpur', q2: 'motera', final: 'motera' },
      notes: ['The 2025 season was paused for a week in May; the simulator plays it straight through.'],
    },
  },
];

// ---------- seasons from the 2008-2026 auction ledger ----------

const PO_QE = 'Top four reach Qualifier 1, Eliminator, Qualifier 2 and the Final.';
const PO_SEMI = 'Top four reach the semi-finals (1st v 4th, 2nd v 3rd), then the Final.';
const rr = (n: number, po = PO_QE, extra = '') => ({ kind: 'roundRobin', description: `${n} teams, each plays the others home and away: ${2 * (n - 1)} league matches each, ${n * (n - 1)} in all. ${po}${extra}` });
const grp = (extra = '') => ({ kind: 'groups', groups: [[], []], description: `10 teams in two groups of five (the real groups, read from the fixtures): 14 league matches each, 70 in all. ${PO_QE}${extra}` });
const T08 = ['CSK', 'DCH', 'DD', 'KXIP', 'KKR', 'MI', 'RR', 'RCB'];
const T12 = ['CSK', 'DCH', 'DD', 'KXIP', 'KKR', 'MI', 'PWI', 'RR', 'RCB'];
const T13 = ['CSK', 'DD', 'KXIP', 'KKR', 'MI', 'PWI', 'RR', 'RCB', 'SRH'];
const T15 = ['CSK', 'DD', 'KKR', 'KXIP', 'MI', 'RR', 'RCB', 'SRH'];
const T16 = ['DD', 'GL', 'KKR', 'KXIP', 'MI', 'RPS', 'RCB', 'SRH'];
const T19 = ['CSK', 'DC', 'KKR', 'KXIP', 'MI', 'RR', 'RCB', 'SRH'];
const T21 = ['CSK', 'DC', 'KKR', 'PBKS', 'MI', 'RR', 'RCB', 'SRH'];
const T22 = ['CSK', 'DC', 'GT', 'KKR', 'LSG', 'MI', 'PBKS', 'RR', 'RCB', 'SRH'];
const HOME = { CSK: 'chepauk', DCH: 'uppal', DD: 'kotla', DC: 'kotla', KXIP: 'pca', PBKS: 'pca', KKR: 'eden', MI: 'wankhede', RR: 'sms', RCB: 'chinnaswamy', SRH: 'uppal', KTK: 'kochi', PWI: 'mca', GL: 'rajkot', RPS: 'mca', GT: 'motera', LSG: 'ekana' } as Record<string, string>;
const homes = (teams: string[], over: Record<string, string> = {}) => Object.fromEntries(teams.map(t => [t, over[t] ?? HOME[t]!]));
const USD_SLABS = [20000, 50000, 100000, 150000, 200000, 300000, 400000];
const usdSlabs = (rate: number) => [...new Set(USD_SLABS.map(u => Math.max(5, Math.round((u * rate) / 1e5 / 5) * 5)))];
const OLD_NOTES = (usd?: number) => [
  ...(usd ? [`The auction was held in US dollars; prices are shown in rupees at ₹${usd} to the dollar.`] : []),
  'The pool is the players sold at the auction plus the unsold players our sources name (see below); the full register and the real lot order are not in our sources, so sets and order are arranged by us in the IPL style, from base price and each player\'s record before the auction.',
  'Base prices missing from the ledger are estimated from the player\'s IPL record before the auction (never from the sale price); capped status is a guess from the base price, or from that record when the base is missing.',
];
const DERIVED_NOTE = 'Retained squads combine the retentions, trades and pre-auction signings in the ledger with players Cricsheet shows playing for the same franchise the season before and after (so under contract at the auction), leaving out anyone the ledger lists in that auction, as a replacement or as a post-auction signing. Retained players who never played are missing.';
const EST_PURSE = 'Remaining purses are not in our sources: each team gets what it really spent plus a quarter, and at least half the typical purse.';

const LEDGER_CONFIGS: Config[] = [
  {
    season: 2008, type: 'mega', auctionDate: '2008-02-20', venue: 'Hilton Towers, Mumbai', teams: T08,
    rules: base(10, 30, 8, 10), purses: Object.fromEntries(T08.map(t => [t, 2400])), slabs: usdSlabs(40),
    ledger: { usd: 40 }, sources: { ledger: LEDGER, squads: CRICSHEET, purses: 'US$5 million salary cap per franchise, as widely reported; four teams went past it across the two auction rounds, so every team gets ₹24 Cr (US$6M) here' },
    notes: [...OLD_NOTES(40), 'The five icon players (Tendulkar, Ganguly, Dravid, Yuvraj, Sehwag) and the direct, under-19 and post-auction signings start in their squads; Laxman gave up his icon status and is in the pool as Deccan bought him.', 'Squad limits are approximate; teams filled most of their squads outside the auction.'],
    sim: { impactPlayer: false, format: rr(8, PO_SEMI), home: homes(T08), playoffs: { semi1: 'wankhede', semi2: 'wankhede', final: 'dypatil' }, notes: [] },
  },
  {
    season: 2009, type: 'mini', auctionDate: '2009-02-06', venue: 'Goa', teams: T08,
    rules: base(10, 30, 8, 10), purses: {}, slabs: usdSlabs(49),
    ledger: { usd: 49, derive: true, pursesEstimated: true }, sources: { ledger: LEDGER, squads: CRICSHEET },
    notes: [...OLD_NOTES(49), DERIVED_NOTE, EST_PURSE],
    sim: { impactPlayer: false, format: rr(8, PO_SEMI, ' Played in South Africa.'), neutral: ['kingsmead', 'centurion', 'newlands', 'stgeorges', 'wanderers', 'kingsmead', 'centurion', 'buffalo', 'kimberley', 'bloemfontein'], playoffs: { semi1: 'centurion', semi2: 'wanderers', final: 'wanderers' }, notes: ['The 2009 season moved to South Africa because of the general election: league games rotate over the eight South African grounds with no home advantage.'] },
  },
  {
    season: 2010, type: 'mini', auctionDate: '2010-01-19', venue: 'Mumbai', teams: T08,
    rules: base(10, 30, 8, 10), purses: {}, slabs: usdSlabs(46),
    ledger: { usd: 46, derive: true, pursesEstimated: true }, sources: { ledger: LEDGER, squads: CRICSHEET },
    notes: [...OLD_NOTES(46), DERIVED_NOTE, EST_PURSE],
    sim: { impactPlayer: false, format: rr(8, PO_SEMI), home: homes(T08, { MI: 'brabourne' }), playoffs: { semi1: 'dypatil', semi2: 'dypatil', final: 'dypatil' }, notes: ['Deccan played some home games away from Hyderabad in 2010; the simulator keeps them at Uppal.'] },
  },
  {
    season: 2011, type: 'mega', auctionDate: '2011-01-08', venue: 'Bengaluru', teams: [...T08, 'KTK', 'PWI'],
    rules: base(10, 30, 8, 10), purses: {}, slabs: usdSlabs(45.5),
    ledger: { usd: 45.5, derive: true }, sources: { ledger: LEDGER, squads: CRICSHEET, purses: 'US$9 million per franchise, less US$1.8M / 1.3M / 0.9M / 0.5M for up to four retentions, as reported' },
    notes: [...OLD_NOTES(45.5), DERIVED_NOTE, 'Squads start with the 12 retentions, the uncapped direct signings in the ledger and the uncapped players who stayed with the same franchise from 2010. Uncapped players who joined a new franchise outside the auction without a ledger entry are missing (Kochi and Pune have only their ledger signings), and in-season replacements (Chris Gayle, Sourav Ganguly) are in the pool as the unsold players they were.'],
    sim: { impactPlayer: false, format: grp(' Kochi Tuskers Kerala and Pune Warriors India join.'), home: homes([...T08, 'KTK', 'PWI'], { PWI: 'dypatil' }), playoffs: { q1: 'wankhede', eliminator: 'wankhede', q2: 'chepauk', final: 'chepauk' }, notes: [] },
  },
  {
    season: 2012, type: 'mini', auctionDate: '2012-02-04', venue: 'Bengaluru', teams: T12,
    rules: base(10, 33, 8, 11), purses: {}, slabs: usdSlabs(49),
    ledger: { usd: 49, derive: true, pursesEstimated: true }, sources: { ledger: LEDGER, squads: CRICSHEET },
    notes: [...OLD_NOTES(49), DERIVED_NOTE, EST_PURSE],
    sim: { impactPlayer: false, format: rr(9), home: homes(T12), playoffs: { q1: 'mca', eliminator: 'chinnaswamy', q2: 'chepauk', final: 'chepauk' }, notes: [] },
  },
  {
    season: 2013, type: 'mini', auctionDate: '2013-02-03', venue: 'Chennai', teams: T13,
    rules: base(10, 33, 8, 11), purses: {}, slabs: usdSlabs(54),
    ledger: { usd: 54, derive: true, pursesEstimated: true, prev: { SRH: 'DCH' } }, sources: { ledger: LEDGER, squads: CRICSHEET },
    notes: [...OLD_NOTES(54), DERIVED_NOTE, EST_PURSE, 'Sunrisers Hyderabad took over the Deccan Chargers squad.'],
    sim: { impactPlayer: false, format: rr(9), home: homes(T13), playoffs: { q1: 'kotla', eliminator: 'kotla', q2: 'eden', final: 'eden' }, notes: [] },
  },
  {
    season: 2015, type: 'mini', auctionDate: '2015-02-16', venue: 'Bengaluru', teams: T15,
    rules: base(10, 27, 16, 9), purses: {}, slabs: [10, 20, 30, 50, 100, 150, 200],
    ledger: { derive: true, pursesEstimated: true }, sources: { ledger: LEDGER, squads: CRICSHEET },
    notes: [...OLD_NOTES(), DERIVED_NOTE, EST_PURSE],
    sim: { impactPlayer: false, format: rr(8), home: homes(T15), playoffs: { q1: 'wankhede', eliminator: 'mca', q2: 'ranchi', final: 'eden' }, notes: [] },
  },
  {
    season: 2016, type: 'mini', auctionDate: '2016-02-06', venue: 'Bengaluru', teams: T16,
    rules: base(10, 27, 16, 9), purses: {}, slabs: [10, 20, 30, 50, 100, 150, 200],
    ledger: { derive: true, pursesEstimated: true }, sources: { ledger: LEDGER, squads: CRICSHEET },
    notes: [...OLD_NOTES(), DERIVED_NOTE, EST_PURSE, 'Rising Pune Supergiants and Gujarat Lions start with their five draft picks from Dec 2015 (CSK and RR were suspended).'],
    sim: { impactPlayer: false, format: rr(8), home: homes(T16), playoffs: { q1: 'chinnaswamy', eliminator: 'kotla', q2: 'kotla', final: 'chinnaswamy' }, notes: ['Some 2016 games moved out of Maharashtra because of the drought; the simulator keeps teams at home.'] },
  },
  {
    season: 2017, type: 'mini', auctionDate: '2017-02-20', venue: 'Bengaluru', teams: T16,
    rules: base(10, 27, 16, 9), purses: {}, slabs: [10, 20, 30, 50, 100, 150, 200],
    ledger: { derive: true, pursesEstimated: true }, sources: { ledger: LEDGER, squads: CRICSHEET },
    notes: [...OLD_NOTES(), DERIVED_NOTE, EST_PURSE],
    sim: { impactPlayer: false, format: rr(8), home: homes(T16), playoffs: { q1: 'wankhede', eliminator: 'chinnaswamy', q2: 'chinnaswamy', final: 'uppal' }, notes: [] },
  },
  {
    season: 2019, type: 'mini', auctionDate: '2018-12-18', venue: 'Jaipur', teams: T19,
    rules: base(20), purses: { KXIP: 3620, DC: 2550, RR: 2095, RCB: 1815, KKR: 1520, MI: 1115, SRH: 970, CSK: 840 }, slabs: [20, 30, 40, 50, 75, 100, 150, 200],
    ledger: {}, sources: { ledger: LEDGER, squads: CRICSHEET, purses: 'Remaining purses after the Nov 2018 retentions, as reported' },
    notes: [...OLD_NOTES()],
    sim: { impactPlayer: false, format: rr(8), home: homes(T19), playoffs: { q1: 'chepauk', eliminator: 'vizag', q2: 'vizag', final: 'uppal' }, notes: [] },
  },
  {
    season: 2020, type: 'mini', auctionDate: '2019-12-19', venue: 'Kolkata', teams: T19,
    rules: base(20), purses: { KXIP: 4270, KKR: 3565, RR: 2890, RCB: 2790, DC: 2785, SRH: 1700, CSK: 1460, MI: 1305 }, slabs: [20, 30, 40, 50, 75, 100, 150, 200],
    ledger: {}, sources: { ledger: LEDGER, squads: CRICSHEET, purses: 'Remaining purses after the Nov 2019 retentions and trades, as reported' },
    notes: [...OLD_NOTES()],
    sim: { impactPlayer: false, format: rr(8, PO_QE, ' Played in the UAE.'), neutral: ['dubai', 'abudhabi', 'sharjah', 'dubai', 'abudhabi'], playoffs: { q1: 'dubai', eliminator: 'abudhabi', q2: 'abudhabi', final: 'dubai' }, notes: ['The 2020 season was played in the UAE because of the pandemic: league games rotate over Dubai, Abu Dhabi and Sharjah with no home advantage.'] },
  },
  {
    season: 2021, type: 'mini', auctionDate: '2021-02-18', venue: 'Chennai', teams: T21,
    rules: base(20), purses: { PBKS: 5320, RR: 3785, RCB: 3540, CSK: 1990, MI: 1535, DC: 1340, KKR: 1075, SRH: 1075 }, slabs: [20, 30, 40, 50, 75, 100, 150, 200],
    ledger: {}, sources: { ledger: LEDGER, squads: CRICSHEET, purses: 'Remaining purses after the Jan 2021 retentions and trades, as reported' },
    notes: ['The pool is every player who went under the hammer (sold or unsold, from iplt20.com); the real lot order is not in our sources, so sets and order are arranged by us in the IPL style, from base price and each player\'s record before the auction.', 'Capped status is a guess from the base price.'],
    sim: { impactPlayer: false, format: rr(8), neutral: ['chepauk', 'wankhede', 'motera', 'kotla', 'chinnaswamy', 'eden', 'dubai', 'abudhabi', 'sharjah'], playoffs: { q1: 'dubai', eliminator: 'sharjah', q2: 'sharjah', final: 'dubai' }, notes: ['In 2021 no team played at home: the first half was in six Indian cities, the rest in the UAE after a break. League games rotate over those grounds.'] },
  },
  {
    season: 2026, type: 'mini', auctionDate: '2025-12-16', venue: 'Etihad Arena, Abu Dhabi', teams: T22,
    rules: base(30), purses: {}, slabs: [30, 40, 50, 75, 100, 125, 150, 200],
    ledger: {}, sources: {
      pool: 'Official TATA IPL 2026 Auction List (369 players, set order, reserve prices, capped status), and remaining purses after the 15 Nov 2025 retentions, as transcribed in github.com/Venu200723/ipl-auction',
      ledger: LEDGER, squads: CRICSHEET,
    },
    notes: ['bidSteps are approximate.'],
    sim: { impactPlayer: true, format: grp(), home: homes(T22, { PBKS: 'mullanpur' }), playoffs: { q1: 'dharamsala', eliminator: 'mullanpur', q2: 'mullanpur', final: 'motera' }, notes: [] },
  },
];

// Hand-checked retentions for the seasons our datasets don't cover.
const RETAINED: Record<number, Record<string, string[]>> = {
  2014: {
    CSK: ['MS Dhoni', 'Suresh Raina', 'Ravindra Jadeja', 'Ravichandran Ashwin', 'Dwayne Bravo'],
    MI: ['Rohit Sharma', 'Lasith Malinga', 'Harbhajan Singh', 'Kieron Pollard', 'Ambati Rayudu'],
    RR: ['Shane Watson', 'Ajinkya Rahane', 'James Faulkner', 'Stuart Binny', 'Sanju Samson'],
    RCB: ['Virat Kohli', 'Chris Gayle', 'AB de Villiers'],
    KKR: ['Gautam Gambhir', 'Sunil Narine'],
    SRH: ['Dale Steyn', 'Shikhar Dhawan'],
    KXIP: ['David Miller', 'Manan Vohra'],
    DD: [],
  },
  2018: {
    CSK: ['MS Dhoni', 'Suresh Raina', 'Ravindra Jadeja'],
    MI: ['Rohit Sharma', 'Hardik Pandya', 'Jasprit Bumrah'],
    RCB: ['Virat Kohli', 'AB de Villiers', 'Sarfaraz Khan'],
    DD: ['Rishabh Pant', 'Chris Morris', 'Shreyas Iyer'],
    KKR: ['Sunil Narine', 'Andre Russell'],
    SRH: ['David Warner', 'Bhuvneshwar Kumar'],
    RR: ['Steve Smith'],
    KXIP: ['Axar Patel'],
  },
};

// Full names for players our older lists spell differently, and Cricsheet names the matcher can't find alone.
const DISPLAY: Record<string, string> = {
  'carlos brath15000000e': 'Carlos Brathwaite', // a price typed over his name in the 2022 list
  'benjamin stokes': 'Ben Stokes', 'christopher gayle': 'Chris Gayle', 'christopher lynn': 'Chris Lynn', 'christopher morris': 'Chris Morris',
  'christopher jordan': 'Chris Jordan', 'christopher woakes': 'Chris Woakes', 'mitchell starc': 'Mitchell Starc', 'kevin pietersen': 'Kevin Pietersen',
  'r ashwin': 'Ravichandran Ashwin', 'r. ashwin': 'Ravichandran Ashwin', 'mohammad shami': 'Mohammed Shami', 'mohammed siraj': 'Mohammed Siraj',
  'bhuvaneshwar kumar': 'Bhuvneshwar Kumar', 'yuzvendra singh chahal': 'Yuzvendra Chahal', 'mahendra singh dhoni': 'MS Dhoni',
  'jos buttler': 'Jos Buttler', 'joshua hazlewood': 'Josh Hazlewood', 'nathan coulter nile': 'Nathan Coulter-Nile', 'nathan coulter-nile': 'Nathan Coulter-Nile',
  'aaron finch': 'Aaron Finch', 'quinton de kock': 'Quinton de Kock', 'faf du plessis': 'Faf du Plessis', 'imran tahir': 'Imran Tahir',
  'dwayne smith': 'Dwayne Smith', 'shaun marsh': 'Shaun Marsh', 'mitchell marsh': 'Mitchell Marsh', 'daniel christian': 'Dan Christian',
  'daniel vettori': 'Daniel Vettori', 'jacques kallis': 'Jacques Kallis', 'k l rahul': 'KL Rahul', 'lokesh rahul': 'KL Rahul',
  'varun chakravarthy': 'Varun Chakaravarthy', 'm shahrukh khan': 'Shahrukh Khan', 'shahrukh khan': 'Shahrukh Khan',
  'mohammad siraj': 'Mohammed Siraj', 'ravichandaran ashwin': 'Ravichandran Ashwin', 'syed khaleel ahmed': 'Khaleel Ahmed',
  'vyshak vijaykumar': 'Vijaykumar Vyshak', 'am ghazanfar': 'Allah Ghazanfar', 'mohd arshad khan': 'Arshad Khan', 'm siddharth': 'Manimaran Siddharth',
  'r sai kishore': 'Sai Kishore', 'harnoor singh': 'Harnoor Pannu', 'c andre siddarth': 'Andre Siddarth', 'yudhvir singh': 'Yudhvir Charak',
  'praveen dubey': 'Pravin Dubey', 'rashid khan arman': 'Rashid Khan', 'shahbaz ahamad': 'Shahbaz Ahmed', 'krishnan shrijith': 'Shrijith Krishnan', 'lungisani ngidi': 'Lungi Ngidi', 'rassie van der dussen': 'Rassie van der Dussen',
  'dushmanta chameera': 'Dushmantha Chameera', 'abhinav manohar sadarangani': 'Abhinav Manohar', 'abhinav sadarangani': 'Abhinav Manohar',
  'dpmd jayawardene': 'Mahela Jayawardene', 'kmdn kulasekara': 'Nuwan Kulasekara', 'mf maharoof': 'Farveez Maharoof', 'baw mendis': 'Ajantha Mendis',
  'ad mascarenhas': 'Dimitri Mascarenhas', 'gb hogg': 'Brad Hogg', 'pc valthaty': 'Paul Valthaty', 'ba bhatt': 'Bhargav Bhatt', 'a chandila': 'Ajit Chandila',
  'bb samantray': 'Biplab Samantray', 'a ashish reddy': 'Ashish Reddy', 'sb wagh': 'Shrikant Wagh', 'am salvi': 'Aavishkar Salvi', 'sj srivastava': 'Shalabh Srivastava',
  'fy fazal': 'Faiz Fazal', 'r ninan': 'Ryan Ninan', 'rp singh': 'RP Singh',
  'thissara perera': 'Thisara Perera', 'ranganath vinay kumar': 'Vinay Kumar', 'r vinay kumar': 'Vinay Kumar', 'mujeeb rahman': 'Mujeeb Ur Rahman', 'mujeeb zadran': 'Mujeeb Ur Rahman', 'rasikh dar': 'Rasikh Salam', 'ks bharat': 'Srikar Bharat',
};
const CS_ALIAS: Record<string, string> = {
  'mayank agarawal': 'MA Agarwal', // the 2025 list's spelling
  'varun chakaravarthy': 'CV Varun', 'varun chakravarthy': 'CV Varun', 'sai sudharsan': 'B Sai Sudharsan', 'shahrukh khan': 'M Shahrukh Khan',
  'ms dhoni': 'MS Dhoni', 'ravichandran ashwin': 'R Ashwin', 'm siddharth': 'M Siddharth', 'harpreet brar': 'Harpreet Brar',
  'mohammed shami': 'Mohammed Shami', 'mohammed siraj': 'Mohammed Siraj', 'abhishek porel': 'Abishek Porel', 'rasikh salam': 'Rasikh Salam',
  'ramandeep singh': 'Ramandeep Singh', 'nitish kumar reddy': 'Nithish Kumar Reddy', 'nithish kumar reddy': 'Nithish Kumar Reddy',
  'vyshak vijaykumar': 'Vijaykumar Vyshak', 'vijaykumar vyshak': 'Vijaykumar Vyshak', 'akash madhwal': 'Akash Madhwal', 'kumar kartikeya': 'Kumar Kartikeya',
  'kumar kartikeya singh': 'Kumar Kartikeya', 'shahbaz ahamad': 'Shahbaz Ahmed', 'shahbaz ahmed': 'Shahbaz Ahmed', 'mukesh kumar': 'Mukesh Kumar',
  'philip salt': 'PD Salt', 'phil salt': 'PD Salt', 'mitchell starc': 'MA Starc', 'shreyas iyer': 'SS Iyer', 'venkatesh iyer': 'VR Iyer',
  'jos buttler': 'JC Buttler', 'quinton de kock': 'Q de Kock', 'faf du plessis': 'F du Plessis', 'ab de villiers': 'AB de Villiers',
  'kl rahul': 'KL Rahul', 'kuldeep yadav': 'Kuldeep Yadav', 'umesh yadav': 'UT Yadav', 'suryakumar yadav': 'SA Yadav', 'umran malik': 'Umran Malik',
  'bhuvneshwar kumar': 'B Kumar', 'krunal pandya': 'KH Pandya', 'hardik pandya': 'HH Pandya', 'deepak chahar': 'DL Chahar', 'rahul chahar': 'RD Chahar',
  'washington sundar': 'Washington Sundar', 'axar patel': 'AR Patel', 'harshal patel': 'HV Patel', 'ishan kishan': 'Ishan Kishan',
  'shardul thakur': 'SN Thakur', 'ravindra jadeja': 'RA Jadeja', 'rohit sharma': 'RG Sharma', 'ishant sharma': 'I Sharma', 'mohit sharma': 'MM Sharma',
  'sandeep sharma': 'Sandeep Sharma', 'abhishek sharma': 'Abhishek Sharma', 'karn sharma': 'KV Sharma', 'rahul tewatia': 'R Tewatia',
  'ravi bishnoi': 'Ravi Bishnoi', 'avesh khan': 'Avesh Khan', 'khaleel ahmed': 'KK Ahmed', 'rashid khan': 'Rashid Khan', 'arshdeep singh': 'Arshdeep Singh',
  'mandeep singh': 'Mandeep Singh', 'yuvraj singh': 'Yuvraj Singh', 'harbhajan singh': 'Harbhajan Singh', 'gurkeerat singh mann': 'Gurkeerat Singh',
  'gurkeerat singh': 'Gurkeerat Singh', 'rinku singh': 'RK Singh', 'prabhsimran singh': 'P Simran Singh', 'anmolpreet singh': 'Anmolpreet Singh',
  'arshad khan': 'Arshad Khan', 'sarfaraz khan': 'SN Khan', 'zaheer khan': 'Z Khan', 'piyush chawla': 'PP Chawla', 'amit mishra': 'A Mishra',
  'manish pandey': 'MK Pandey', 'dinesh karthik': 'KD Karthik', 'wriddhiman saha': 'WP Saha', 'parthiv patel': 'PA Patel', 'robin uthappa': 'RV Uthappa',
  'murali vijay': 'M Vijay', 'ambati rayudu': 'AT Rayudu', 'kedar jadhav': 'KM Jadhav', 'dwayne bravo': 'DJ Bravo', 'kieron pollard': 'KA Pollard',
  'andre russell': 'AD Russell', 'sunil narine': 'SP Narine', 'jasprit bumrah': 'JJ Bumrah', 'lasith malinga': 'SL Malinga', 'dale steyn': 'DW Steyn',
  'shikhar dhawan': 'S Dhawan', 'david miller': 'DA Miller', 'david warner': 'DA Warner', 'steve smith': 'SPD Smith', 'shane watson': 'SR Watson',
  'chris gayle': 'CH Gayle', 'chris morris': 'CH Morris', 'chris lynn': 'CA Lynn', 'chris jordan': 'CJ Jordan', 'ben stokes': 'BA Stokes',
  'glenn maxwell': 'GJ Maxwell', 'pat cummins': 'PJ Cummins', 'trent boult': 'TA Boult', 'kagiso rabada': 'K Rabada', 'mitchell marsh': 'MR Marsh',
  'travis head': 'TM Head', 'heinrich klaasen': 'H Klaasen', 'nicholas pooran': 'N Pooran', 'liam livingstone': 'LS Livingstone', 'sam curran': 'SM Curran',
  'cameron green': 'C Green', 'rishabh pant': 'RR Pant', 'sanju samson': 'SV Samson', 'ajinkya rahane': 'AM Rahane', 'gautam gambhir': 'G Gambhir',
  'manan vohra': 'M Vohra', 'stuart binny': 'STR Binny', 'james faulkner': 'JP Faulkner', 'suresh raina': 'SK Raina', 'virat kohli': 'V Kohli',
  'yuzvendra chahal': 'YS Chahal', 'shubman gill': 'Shubman Gill', 'ruturaj gaikwad': 'RD Gaikwad', 'prithvi shaw': 'PP Shaw', 'devdutt padikkal': 'D Padikkal',
  'tilak varma': 'Tilak Varma', 'yashasvi jaiswal': 'YBK Jaiswal', 'jitesh sharma': 'JM Sharma', 'dhruv jurel': 'Dhruv Jurel', 'riyan parag': 'R Parag',
  'shivam dube': 'S Dube', 'tushar deshpande': 'TU Deshpande', 'matheesha pathirana': 'M Pathirana', 'mustafizur rahman': 'Mustafizur Rahman',
  'kane williamson': 'KS Williamson', 'mitchell santner': 'MJ Santner', 'tim david': 'TH David', 'marcus stoinis': 'MP Stoinis', 'josh hazlewood': 'JR Hazlewood',
  'kevin pietersen': 'KP Pietersen', 'mitchell johnson': 'MG Johnson', 'brendon mccullum': 'BB McCullum', 'michael hussey': 'MEK Hussey',
  'jacques kallis': 'JH Kallis', 'aaron finch': 'AJ Finch', 'yusuf pathan': 'YK Pathan', 'irfan pathan': 'IK Pathan', 'mohammed shami ': 'Mohammed Shami',
  'varun aaron': 'VR Aaron', 'karun nair': 'KK Nair', 'mayank agarwal': 'MA Agarwal', 'jaydev unadkat': 'JD Unadkat', 'unmukt chand': 'UBT Chand',
  'deepak hooda': 'DJ Hooda', 'rahul tripathi': 'RA Tripathi', 'nitish rana': 'N Rana', 'shreyas gopal': 'S Gopal', 'krishnappa gowtham': 'K Gowtham',
  'washington sundar ': 'Washington Sundar', 'mujeeb ur rahman': 'Mujeeb Ur Rahman', 'mujeeb zadran': 'Mujeeb Ur Rahman', 'noor ahmad': 'Noor Ahmad',
  'alzarri joseph': 'AS Joseph', 'kuldeep sen': 'KR Sen', 'prasidh krishna': 'M Prasidh Krishna', 'mohsin khan': 'Mohsin Khan', 'harshit rana': 'Harshit Rana',
  'wanindu hasaranga': 'PWH de Silva', 'ross taylor': 'LRPL Taylor', 'albie morkel': 'JA Morkel',
  'thisara perera': 'NLTC Perera', 'rassie van der dussen': 'HE van der Dussen', 'dushmantha chameera': 'PVD Chameera', 'srikar bharat': 'KS Bharat',
  'abhinav manohar': 'A Manohar', 'alex hales': 'AD Hales', 'bhanuka rajapaksa': 'PBB Rajapaksa', 'vaibhav sooryavanshi': 'V Suryavanshi',
  'jayant yadav': 'J Yadav', 'dasun shanaka': 'MD Shanaka', 'subhranshu senapati': 'S Senapati', 'harnoor pannu': 'Harnoor Singh', 'tom curran': 'TK Curran',
  'vicky ostwal': 'V Ostwal', 'dominic drakes': 'DC Drakes', 'baltej singh': 'Baltej Singh', 'allah ghazanfar': 'AM Ghazanfar',
  'vinay kumar': 'R Vinay Kumar', 'naveen ul haq': 'Naveen-ul-Haq', 'fazalhaq farooqi': 'Fazalhaq Farooqi', 'azmatullah omarzai': 'Azmatullah Omarzai', 'rahmanullah gurbaz': 'Rahmanullah Gurbaz',
};

// Full names for scorecard initials (names.ts): shown everywhere, while the scorecard name still finds the Cricsheet record.
const CS_NAME: Record<string, string> = { 'JS Mohammad': 'J Syed Mohammad' };
for (const [short, { name }] of Object.entries(FULL_NAMES)) {
  DISPLAY[norm(short)] = name;
  CS_ALIAS[norm(name)] ??= CS_NAME[short] ?? short;
}

// ---------- person directory: what our lists say about each name ----------

interface Known { name: string; country?: string; overseas?: boolean; role?: Role; styleType?: 'pace' | 'spin'; status?: Status }
const known = new Map<string, Known>(); // by normalised display name
const display = (raw: string) => DISPLAY[norm(raw)] ?? raw.replace(/\s+/g, ' ').trim();

function learn(raw: string, info: Omit<Known, 'name'>) {
  const name = display(raw);
  const k = norm(name);
  const cur = known.get(k) ?? { name };
  for (const [key, v] of Object.entries(info)) if (v !== undefined && v !== '') (cur as unknown as Record<string, unknown>)[key] = v;
  known.set(k, cur);
}

function roleOf(raw: string, styleType?: 'pace' | 'spin'): Role {
  const r = raw.toLowerCase();
  if (r.includes('wicket') || r.includes('wk')) return 'WK';
  if (r.includes('all') || r === 'ar') return 'AR';
  if (r.includes('bat')) return 'BAT';
  return styleType === 'spin' ? 'SPIN' : 'PACE';
}
function styleTypeOf(style: string | undefined): 'pace' | 'spin' | undefined {
  if (!style) return undefined;
  const s = style.toLowerCase();
  if (/spin|orthodox|unorthodox|break|googly|\bsla\b|\bob\b|\blb\b|\blbg\b|\blws\b/.test(s)) return 'spin';
  if (/fast|medium|\brf\b|\brfm\b|\brmf\b|\brm\b|\blf\b|\blfm\b|\blmf\b|\blm\b/.test(s)) return 'pace';
  return undefined;
}

// ---------- reading the auction lists ----------

const kalil = readCsv(P('IPLAuctionData/IPLPlayerAuctionData.csv'));
const ds2022 = readCsv(P('jprakashkce_IPL_2022-AuctionAnalysis/ipl_2022_dataset.csv'));
const res2025 = readCsv(P('souvik1053_IPL-2025-Mega-Auction-Dataset/IPL 2025 Mega Auction Dataset/ipl_2025_auction_players.csv'));
const venu2025 = JSON.parse(readFileSync(P('Venu200723_ipl-auction/data/ipl2025.json'), 'utf8'));
const venu2026 = JSON.parse(readFileSync(P('Venu200723_ipl-auction/data/ipl2026.json'), 'utf8'));
const details2024 = readCsv(P('ritesh-ojha_IPL-DATASET/csv/2024_players_details.csv'));

for (const r of kalil) if (r.Player) learn(r.Player, { overseas: r['Player Origin'] === 'Overseas', role: roleOf(r.Role ?? '') });
for (const r of ds2022) learn(r.Player!, { role: roleOf(r.TYPE!) });
for (const d of details2024) learn(d.longName!, { styleType: styleTypeOf(d.bowlingStyles) });
for (const v of [venu2026, venu2025]) {
  for (const p of v.players) {
    const st = styleTypeOf(p.style?.split(', ').slice(1).join(' '));
    learn(p.name, { country: p.country, overseas: p.overseas, role: roleOf(p.role, st), styleType: st });
  }
  for (const t of Object.values(v.teams) as { retained: { name: string; overseas: boolean; role: string }[] }[]) {
    for (const r of t.retained) learn(r.name, { overseas: r.overseas, role: roleOf(r.role) });
  }
}
// The 2008-2026 ledger: one row per player per season. Nationality and role are often only on some of a
// player's rows, so gather them by player_id first.
interface LedgerRow { id: string; name: string; role: string; season: number; status: string; base: number; price: number; usd: boolean; team: string; nat: string; note: string }
const ledger: LedgerRow[] = readCsv(P('Akshitha133_ipl-moneyball/data/ipl_auction_cleaned_v2.csv'))
  .filter(r => r.verification_status !== 'UNVERIFIED')
  .map(r => ({
    id: r.player_id!, name: r.player_name!, role: r.player_role ?? '', season: Number(r.ipl_season), status: r.player_status!,
    base: Number(r.base_price || 0), price: Number(r.final_price || 0), usd: r.currency === 'USD', team: r.team_normalized ?? '', nat: r.nationality ?? '', note: r.notes ?? '',
  }));
{
  const nat = new Map<string, string>(), role = new Map<string, string>();
  for (const r of ledger) { if (r.nat) nat.set(r.id, r.nat); if (r.role) role.set(r.id, r.role); }
  for (const r of ledger) {
    const n = nat.get(r.id), ro = role.get(r.id);
    learn(r.name, { ...(n ? { country: n, overseas: n !== 'India' } : {}), ...(ro ? { role: roleOf(ro) } : {}) });
  }
}
// Fix roles our lists get wrong for bowlers listed as all-rounders, using the style when it's clear.
/** The season being built: some roles and nations are corrected for certain seasons (roles.ts, countries.ts). */
let building = Infinity;
const info = (raw: string): Known => {
  const k = known.get(norm(display(raw))) ?? { name: display(raw) }, id = slug(k.name), role = roleFix(id, building), nation = nationFix(id, building)?.country;
  return role || nation ? { ...k, ...(role ? { role } : {}), ...(nation ? { country: nation, overseas: nation !== 'India' } : {}) } : k;
};

// ---------- Cricsheet ----------

console.log('reading Cricsheet…');
const cs: Cricsheet = readCricsheet(P('cs'));
console.log(`  ${cs.people.size} people, seasons ${[...cs.league.keys()].sort().join(' ')}`);

// Country and bowling style by scorecard name for players up to 2017 (the Kaggle IPL SQLite players table).
const csBio = new Map<string, { overseas: boolean; styleType?: 'pace' | 'spin' }>();
for (const r of readCsv(P('vinayak1998_IPL_stats/Project/ipl-data-till-2017/Player.csv'))) {
  for (const id of cs.byName.get(norm(r.Player_Name!)) ?? []) csBio.set(id, { overseas: r.Country_Name !== 'India', styleType: styleTypeOf(r.Bowling_skill) });
}
const csOverseas = (cp: CsPerson | null) => (cp ? csBio.get(cp.id)?.overseas : undefined);

// ---------- all T20 cricket (Cricsheet, see t20.ts) ----------

console.log('reading Cricsheet T20s (all competitions)…');
const t20: T20 = readT20(P('t20'));
console.log(`  ${t20.people.size} people; matches per competition: ${COMPS.map((c, i) => `${c.code} ${t20.matches[i]}`).join(', ')}`);
/** Every name each person goes by: Cricsheet's scorecards and its name register. */
const register = readNames(P('t20/names.csv'));
const namesOf = (id: string) => [...(t20.names.get(id) ?? []), ...(register.get(id) ?? [])];
const factorCache = new Map<string, Factor[]>();
const factorsAt = (date: string) => { let f = factorCache.get(date); if (!f) factorCache.set(date, (f = leagueFactors(t20, date))); return f; };
const auctionDateOf = (S: number): string => {
  const c = [...CONFIGS, ...LEDGER_CONFIGS].find(x => x.season === S);
  if (c) return c.auctionDate;
  return (JSON.parse(readFileSync(join(OUT, String(S), 'season.json'), 'utf8')) as { auctionDate: string }).auctionDate;
};
const T20_TEAM: Record<string, string> = { USA: 'United States of America', UAE: 'United Arab Emirates' };
/**
 * Cricsheet registry ids for players whose scorecard initials don't start with the name they're known by
 * (Gus = Angus, Wiaan = Peter Willem Adriaan) or who share a surname and country with another player. Each
 * was checked against the player's T20I side and franchises on Cricsheet.
 */
const T20_ID: Record<string, string> = {
  'gus atkinson': '70d57519', 'kusal mendis': '5d1e7582', 'kamindu mendis': '08548b13', 'charith asalanka': '732c038e',
  'dushan hemantha': '58431ca0', 'wiaan mulder': 'c96f6ac5', 'lahiru kumara': '4751caa3', 'junior dala': '1cb14aa4',
  'allah ghazanfar': '9ca68676', 'leus du plooy': '6e6fb538', 'matthew fisher': '8f2dfebf', 'akila dhananjaya': '5b16a806', 'zahir khan pakteen': '786b7fe8', 'zahir khan': '786b7fe8',
};
const t20Unmatched: string[] = [];

/**
 * The Cricsheet person for a player with no IPL record: name agreement, then context from before the
 * auction (T20Is for his country, the Mushtaq Ali Trophy for an Indian, recent matches). Null when no
 * one fits well enough or two fit equally well. Players checked by hand come from people.ts instead.
 */
function findT20(fullName: string, country: string | undefined, overseas: boolean, before: string): string | null {
  const found = findT20As(fullName, country, overseas, before);
  return found ?? (canonical(fullName) !== fullName ? findT20As(canonical(fullName), country, overseas, before) : null);
}
function findT20As(fullName: string, country: string | undefined, overseas: boolean, before: string): string | null {
  const fixed = T20_ID[norm(fullName)];
  if (fixed) return teamsBefore(t20, fixed, before).size ? fixed : null;
  const alias = CS_ALIAS[norm(fullName)];
  const F = norm(alias ?? fullName).split(' ');
  const surname = F[F.length - 1]!;
  // countries are filled in after the pool is built, so an overseas player may still read "Overseas" here
  const known = country && country !== 'Overseas' ? country : undefined;
  const nation = known ? (T20_TEAM[known] ?? known) : overseas ? undefined : 'India';
  const scored: { id: string; s: number }[] = [];
  const common = COMMON_SURNAMES.has(surname);
  for (const [id, names] of t20.names) {
    let best = 0, exact = false;
    for (const n of names) {
      const k = norm(n);
      if (!k.endsWith(surname) && !k.split(' ').includes(F[0]!)) continue;
      // "SA Yadav" could be any of a dozen Yadavs: initials alone never settle a common surname
      if (common && /^[A-Z]{1,4}$/.test(n.trim().split(/\s+/)[0]!)) continue;
      const sc = nameScore(F, n);
      if (sc === 10) exact = true;
      best = Math.max(best, sc);
    }
    if (!best || (!alias && clash(fullName, namesOf(id)))) continue;
    const teams = teamsBefore(t20, id, before);
    if (!teams.size) continue;
    // we only come here for players with no IPL record we could link: someone who has played the IPL is
    // someone else, unless the full name is exactly his
    if (!exact && [...teams].some(t => t.startsWith('IPL:'))) continue;
    let ctx = 0;
    const intl = [...teams].filter(t => t.startsWith('T20I')).map(t => t.slice(t.indexOf(':') + 1));
    if (nation && intl.includes(nation)) ctx += 5;
    else if (intl.length && nation && !intl.includes(nation)) continue; // played T20Is for another country
    else if (!nation && intl.length && !intl.includes('India')) ctx += 3; // an overseas international, country not known yet
    const smat = [...teams].some(t => t.startsWith('SMAT:'));
    if (!overseas && smat) ctx += 4;
    if (overseas && smat && !(nation && intl.includes(nation))) continue; // overseas, yet only Indian domestic cricket: someone else
    const list = t20.people.get(id)!;
    const last = list.filter(l => l.date < before).pop()!;
    if (Date.parse(before) - Date.parse(last.date) < 3 * 365 * 86_400_000) ctx += 2;
    scored.push({ id, s: best + ctx });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.s - a.s);
  if (scored[1] && scored[1].s === scored[0]!.s) return null;
  const need = COMMON_SURNAMES.has(surname) ? 11 : 8;
  return scored[0]!.s >= need ? scored[0]!.id : null;
}
const COMMON_SURNAMES = new Set(['singh', 'kumar', 'sharma', 'yadav', 'khan', 'patel', 'ahmed', 'ali', 'mishra', 'pandey', 'gupta', 'chahar', 'pandya', 'thakur', 'nair', 'reddy', 'chaudhary', 'rana', 'iyer', 'jadhav', 'malik', 'shah', 'raj', 'verma', 'tiwari', 'jain']);

const born = readBorn();
/**
 * A player's stat line for season S: the IPL sheet (what the card's IPL tab shows) with the skills taken
 * from all his T20 cricket before the auction. `x` carries the per-competition breakdown until
 * splitT20() moves it to t20.json.
 */
function rate(name: string, country: string | undefined, overseas: boolean, cp: CsPerson | null, S: number, role: Role, rating: number, styleType?: 'pace' | 'spin', status?: Status): StatLine | null {
  const ipl = skillsFor(cs, cp, S, role, rating, styleType);
  const before = auctionDateOf(S);
  const pin = pinned(name, S, role);
  const id = pin !== undefined ? pin : cp && t20.people.has(cp.id) ? cp.id : findT20(name, country, overseas, before);
  const rec = id ? recordAt(t20, id, before, factorsAt(before)) : null;
  if (!rec) { if (ipl) t20Unmatched.push(`${S} ${name} (IPL record, no T20 match)`); return ipl; }
  const sk = t20Skills(rec, role, rating, styleType ?? (ipl ? ipl.bowlType : undefined));
  const base: StatLine = ipl ?? { m: 0, r: 0, bf: 0, o: 0, w: 0, bb: 0, rc: 0, last: 0, bat: 0, bowl: 0, bowlType: 'pace' };
  const out: StatLine & { x?: number[][] } = { ...base, ...sk, ...rateAt(t20, id!, before, { status, country, born: born.get(id!) }), ...(base.keeper || sk.keeper ? { keeper: true } : {}), x: rec.comps };
  return out;
}

const unmatched: string[] = [];
/** A source's spelling replaced by the player's canonical name (identity.ts), for matching to Cricsheet. */
const canonical = (name: string) => CANON.get(slug(name))?.name ?? name;
function person(name: string, year: number, franchise?: string, prevFranchise?: string): CsPerson | null {
  const pin = pinned(name, year);
  if (pin !== undefined) return (pin && cs.people.get(pin)) || null;
  return matchPerson(cs, name, { year, franchise: franchise && franchiseOf(franchise), prevFranchise: prevFranchise && franchiseOf(prevFranchise) }, CS_ALIAS,
    p => !CS_ALIAS[norm(name)] && clash(name, [...p.names, ...namesOf(p.id)]));
}
/** Season team ids a player turned out for before this auction, most recent last (for loyalty and "ex-" chips). */
function formerTeams(cp: CsPerson | null, S: number, teams: string[]): string[] {
  if (!cp) return [];
  const out: string[] = [];
  for (const y of [...cp.seasons.keys()].filter(y => y < S).sort()) {
    for (const key of cp.seasons.get(y)!.teams) {
      const id = teams.find(t => franchiseOf(t) === key);
      if (id) { const i = out.indexOf(id); if (i >= 0) out.splice(i, 1); out.push(id); }
    }
  }
  return out;
}
const withTeams = (sk: StatLine | null, cp: CsPerson | null, S: number, teams: string[]): StatLine | null => {
  if (!sk) return sk;
  const t = formerTeams(cp, S, teams);
  return t.length ? { ...sk, teams: t } : sk;
};
const playedFor = (p: CsPerson | null, year: number, franchise: string) => !!p?.seasons.get(year)?.teams.has(franchiseOf(franchise));

// ---------- helpers for seasons without an official register ----------

/**
 * The rating formula these register estimates were first made with (before ratings read value per match),
 * kept so the estimated base prices, statuses and lot order stay put: they stand in for what the register
 * said, not for how good the player is.
 */
function registerRating(role: Role, s: { bat: number; bowl: number }): number {
  const bat = (s.bat - (role === 'WK' ? 0.36 : role === 'AR' ? 0.28 : 0.4)) / (role === 'AR' ? 0.45 : 0.55);
  const bowl = (s.bowl - (role === 'AR' ? 0.3 : 0.42)) / (role === 'AR' ? 0.42 : 0.55);
  const q = role === 'BAT' || role === 'WK' ? bat : role === 'AR' ? Math.max(bat, bowl) * 0.6 + Math.min(bat, bowl) * 0.4 : bowl;
  return Math.round(Math.max(45, Math.min(95, 45 + 50 * q)));
}

/**
 * Base price, status and standing for a player our sources list without them, from what was known
 * before the auction only: his IPL record (Cricsheet, earlier seasons), nationality and any later list
 * that still calls him uncapped. Never from what he sold for: results feed only the AI's realism.
 */
function preAuction(name: string, S: number, role: Role, overseas: boolean, slabs: number[], cp: CsPerson | null, base?: number): { base: number; status: Status; fame: number } {
  // IPL record only, with the midpoints these estimates were first made with, so the register stays put
  const sk = cp ? skillsFor(cs, cp, S, role, 55, undefined, REGISTER_MID) : null;
  const rec = sk ? registerRating(role, sk) : null;
  let b = base;
  if (!b) {
    const top = slabs[slabs.length - 1]!, at = (i: number) => slabs[Math.min(i, slabs.length - 1)]!;
    b = rec === null ? (overseas ? at(1) : slabs[0]!) : rec >= 78 ? top : rec >= 70 ? at(Math.ceil(slabs.length / 2)) : rec >= 62 ? at(1) : slabs[0]!;
  }
  let status: Status;
  if (overseas) status = 'capped';
  else if (base) status = base > slabs[0]! ? 'capped' : 'uncapped';
  else if (info(name).status === 'uncapped') status = 'uncapped'; // still uncapped in a later list, so uncapped then
  else status = sk && (sk.m >= 30 || (rec ?? 0) >= 70) ? 'capped' : 'uncapped';
  return { base: b, status, fame: rec ?? priorRating({ basePriceLakh: b, status, role, set: '' }, slabs[0]!) };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

interface Draft { name: string; role: Role; overseas: boolean; status: Status; base: number; fame: number; country: string; prevTeam?: string }

/** Arrange players into IPL-style sets: marquee (mega only), then capped sets by role, then uncapped. */
function arrange(players: Draft[], mega: boolean, season: number): { p: Draft; set: string }[] {
  const out: { p: Draft; set: string }[] = [];
  const left = players.slice().sort((a, b) => b.base - a.base || b.fame - a.fame || a.name.localeCompare(b.name));
  if (mega) {
    const marquee = left.filter(p => p.status === 'capped').sort((a, b) => b.fame - a.fame).slice(0, 8);
    shuffle(marquee, `m${season}`).forEach(p => out.push({ p, set: 'M1' }));
    for (const p of marquee) left.splice(left.indexOf(p), 1);
  }
  const KIND: Record<Role, string> = { BAT: 'BA', AR: 'AL', WK: 'WK', PACE: 'FA', SPIN: 'SP' };
  for (const capped of [true, false]) {
    const byKind = new Map<string, Draft[]>();
    for (const p of left) if ((p.status === 'capped') === capped) {
      const k = KIND[p.role];
      if (!byKind.has(k)) byKind.set(k, []);
      byKind.get(k)!.push(p);
    }
    for (let n = 1; [...byKind.values()].some(l => l.length); n++) {
      for (const k of ['BA', 'AL', 'WK', 'FA', 'SP']) {
        const l = byKind.get(k);
        if (!l?.length) continue;
        const chunk = l.splice(0, 8);
        shuffle(chunk, `${season}${k}${n}${capped}`).forEach(p => out.push({ p, set: `${capped ? '' : 'U'}${k}${n}` }));
      }
    }
  }
  return out;
}
function shuffle<T>(a: T[], seed: string): T[] {
  let s = hash(seed) || 1;
  const r = () => { s = Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909); return ((s >>> 0) % 100000) / 100000; };
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
}


/** Find a name in a list that may spell it differently ("Kunal Singh Rathore" / "Kunal Rathore"). */
function fuzzyFind(raw: string, list: { id: string; name: string }[]): string | undefined {
  const n = norm(display(raw));
  const exact = list.find(x => norm(x.name) === n);
  if (exact) return exact.id;
  const F = n.split(' ');
  const hits = list.filter(x => {
    const G = norm(x.name).split(' ');
    if (G[0]![0] !== F[0]![0]) return false;
    if (G[G.length - 1] === F[F.length - 1] && (G[0] === F[0] || G.length !== F.length)) return true;
    return G[0] === F[0] && (G.every(t => F.includes(t)) || F.every(t => G.includes(t)));
  });
  return hits.length === 1 ? hits[0]!.id : undefined;
}

// ---------- season assembly ----------

interface Built {
  cfg: Config;
  pool: PoolPlayer[];
  teams: TeamSeason[];
  results: RealResult[];
  stats: Record<string, StatLine>;
}

function finishSeason(cfg: Config, drafts: { p: Draft; set: string }[], retained: Record<string, { name: string; priceLakh?: number; order: number }[]>, results: { name: string; team: string; priceLakh: number }[], teamExtras: Record<string, Partial<TeamSeason>> = {}): Built {
  const S = cfg.season;
  const ids = new Set<string>();
  const uniq = (name: string) => { let id = slug(name); let i = 2; while (ids.has(id)) id = `${slug(name)}-${i++}`; ids.add(id); return id; };
  const stats: Record<string, StatLine> = {};
  // One IPL record per real player per season: a namesake later in the list (a second Rohit Sharma,
  // an uncapped Amit Mishra) must not borrow it. Retentions come first, then the pool in lot order.
  const claimed = new Set<string>();
  const claim = (cp: CsPerson | null) => { if (!cp || claimed.has(cp.id)) return null; claimed.add(cp.id); return cp; };
  const resultsByName = new Map<string, (typeof results)[number]>();
  for (const r of results) {
    const d = fuzzyFind(r.name, drafts.map(x => ({ id: norm(x.p.name), name: x.p.name })));
    resultsByName.set(d ?? norm(display(r.name)), r);
  }

  const teams: TeamSeason[] = cfg.teams.map(id => {
    const ret = (retained[id] ?? []).map(r => {
      const k = info(r.name);
      const pid = uniq(k.name);
      const cp = claim(person(k.name, S, id, id));
      const st = k.styleType ?? (cp && csBio.get(cp.id)?.styleType) ?? phaseBowlType(cp, S);
      let role = k.role ?? roleFromCs(cp, S) ?? 'BAT';
      if ((role === 'PACE' || role === 'SPIN') && st) role = st === 'spin' ? 'SPIN' : 'PACE';
      // Hand-listed retentions (2014, 2018) are in order of importance; dataset lists are in no order.
      const ordered = !!RETAINED[S];
      const tier = ordered ? [88, 84, 80, 76, 72, 70][Math.min(r.order, 5)]! : 62;
      // Retention prices are announced before the auction, so they may inform the rating.
      let rating = r.priceLakh ? Math.round(Math.max(45, Math.min(95, 60 + 9.5 * Math.log(1 + r.priceLakh / 100)))) : tier;
      const sk = withTeams(rate(k.name, k.overseas ? undefined : 'India', k.overseas ?? csOverseas(cp) ?? false, cp, S, role, rating, st), cp, S, cfg.teams);
      if (sk) { stats[pid] = sk; if (!r.priceLakh) rating = ordered ? Math.round((ratingFromSkills(role, sk) + tier) / 2) : ratingFromSkills(role, sk); }
      else if (!cp) unmatched.push(`${S} retained ${k.name} (${id})`);
      return { id: pid, name: k.name, role, overseas: k.overseas ?? csOverseas(cp) ?? false, ratingEstimate: rating, ...(sk && !r.priceLakh ? { byRecord: true as const } : {}) };
    });
    return {
      id, name: teamName(id, S),
      colors: COLORS[id]!, purseLakh: cfg.purses[id]!, retained: ret,
      ...(cfg.rtm ? { rtmCards: cfg.rtm[id] ?? 0 } : {}),
      ...teamExtras[id],
    };
  });

  const pool: PoolPlayer[] = drafts.map(({ p: listed, set }, i) => {
    const id = uniq(listed.name), known = CANON.get(id)?.id ?? id, nation = nationFix(known, S)?.country;
    const p = { ...listed, role: roleFix(known, S) ?? listed.role, ...(nation ? { country: nation, overseas: nation !== 'India' } : {}) };
    const real = resultsByName.get(norm(p.name));
    const cp = claim(person(p.name, S, real?.team, p.prevTeam));
    const st = info(p.name).styleType ?? phaseBowlType(cp, S);
    let role = p.role;
    if ((role === 'PACE' || role === 'SPIN') && st && !roleFix(known, S)) role = st === 'spin' ? 'SPIN' : 'PACE';
    // The stats prior: pre-auction facts only (results.json must never reach a rating).
    const rating = priorRating({ basePriceLakh: p.base, status: p.status, role, set }, cfg.rules.minPlayerPriceLakh);
    const sk = withTeams(rate(p.name, p.country, p.overseas, cp, S, role, rating, st, p.status), cp, S, cfg.teams);
    if (sk) stats[id] = sk;
    else if (!cp && (real?.priceLakh ?? 0) >= 100) unmatched.push(`${S} ${p.name} (${real?.team} ${real?.priceLakh})`);
    const out: PoolPlayer & { prevTeam?: string } = {
      id, lot: i + 1, set, name: p.name, country: p.country, overseas: p.overseas, role, status: p.status, basePriceLakh: p.base,
    };
    if (p.prevTeam && cfg.rules.rtm) out.prevTeam = p.prevTeam;
    return out;
  });

  const res: RealResult[] = [];
  for (const r of results) {
    const id = fuzzyFind(r.name, pool);
    if (!id) { console.warn(`  ${S}: result for ${r.name} has no pool player`); continue; }
    res.push({ playerId: id, team: r.team, priceLakh: r.priceLakh });
  }
  return { cfg, pool, teams, results: res, stats };
}

function write(b: Built) {
  const dir = join(OUT, String(b.cfg.season));
  mkdirSync(dir, { recursive: true });
  const j = (x: unknown) => JSON.stringify(x, null, 2) + '\n';
  writeFileSync(join(dir, 'season.json'), j({
    season: b.cfg.season, type: b.cfg.type, auctionDate: b.cfg.auctionDate, venue: b.cfg.venue,
    rules: b.cfg.rules, sources: { ...b.cfg.sources, notes: b.cfg.notes },
  }));
  writeFileSync(join(dir, 'teams.json'), j(b.teams));
  writeFileSync(join(dir, 'pool.json'), j(b.pool));
  writeFileSync(join(dir, 'results.json'), j(b.results));
  writeFileSync(join(dir, 'sim.json'), j({ season: b.cfg.season, ...b.cfg.sim }));
  writeFileSync(join(dir, 'bundle.ts'), readFileSync(join(OUT, '2027', 'bundle.ts'), 'utf8').replace('2027', String(b.cfg.season)));
  writeStats(b.cfg.season, b.stats);
  const sold = b.results.length, spend = b.results.reduce((a, r) => a + r.priceLakh, 0);
  console.log(`  ${b.cfg.season}: ${b.pool.length} in pool, ${b.teams.reduce((a, t) => a + t.retained.length, 0)} retained, ${sold} sold for ₹${(spend / 100).toFixed(1)} Cr, stats for ${Object.keys(b.stats).length}`);
}

function writeStats(season: number, stats: Record<string, StatLine>) {
  writeFileSync(join(OUT, String(season), 'stats.json'), JSON.stringify(stats) + '\n');
}

const lakh = (crore: string | number) => Math.round(Number(crore) * 100);

// ---------- 2014 and 2018: sold lists + hand-checked retentions ----------

function fromSoldList(cfg: Config): Built {
  const S = cfg.season;
  const prevYear = (team: string) => (S === 2018 && (team === 'CSK' || team === 'RR') ? 2015 : S - 1);
  const rows = kalil.filter(r => Number(r.Year) === S);
  const results = rows.map(r => ({ name: display(r.Player!), team: TEAM_OF_NAME[r.Team!]!, priceLakh: Math.round(Number(r.Amount) / 100000) }));
  const drafts: Draft[] = results.map(r => {
    const k = info(r.name);
    const cp = person(r.name, S, r.team);
    const role = k.role ?? 'BAT';
    const pre = preAuction(k.name, S, role, !!k.overseas, cfg.slabs, cp);
    // RTM eligibility: the franchise he played for in its last season before this auction
    let prevTeam: string | undefined;
    for (const t of cfg.teams) if (playedFor(cp, prevYear(t), t)) prevTeam = t;
    return {
      name: k.name, role, overseas: !!k.overseas, status: pre.status,
      base: pre.base, fame: pre.fame, country: k.country ?? (k.overseas ? 'Overseas' : 'India'), prevTeam,
    };
  });
  const retained: Record<string, { name: string; order: number }[]> = {};
  for (const [t, names] of Object.entries(RETAINED[S]!)) retained[t] = names.map((name, order) => ({ name, order }));
  // Unsold: the ledger's UNSOLD rows, then the ones Wikipedia names (see unsold.ts).
  const taken = new Set([...drafts.map(d => norm(d.name)), ...Object.values(retained).flat().map(r => norm(display(r.name)))]);
  let fromLedger = 0, extra = 0;
  const addUnsold = (n: string, baseLakh?: number) => {
    const k = info(n);
    if (taken.has(norm(k.name))) return false;
    taken.add(norm(k.name));
    drafts.push(unsoldDraft(k.name, S, cfg.slabs, baseLakh, cfg.teams, prevYear));
    return true;
  };
  for (const r of ledger) if (r.season === S && r.status === 'UNSOLD' && addUnsold(r.name, r.base ? Math.round(r.base / 1e5) : undefined)) fromLedger++;
  for (const n of extraUnsold(S)) if (addUnsold(n)) extra++;
  noteUnsold(cfg, fromLedger, extra, drafts.length);
  return finishSeason(cfg, arrange(drafts, true, S), retained, results);
}

// ---------- 2022 ----------

function build2022(cfg: Config): Built {
  const parseBase = (s: string) => /cr/i.test(s) ? lakh(parseFloat(s)) : parseInt(s, 10);
  const retained: Record<string, { name: string; priceLakh: number; order: number }[]> = {};
  const drafts: Draft[] = [];
  const results: { name: string; team: string; priceLakh: number }[] = [];
  for (const r of ds2022) {
    const name = display(r.Player!);
    const team = TEAM_OF_NAME[r.Team!];
    const cost = lakh(r['COST IN ₹ (CR.)'] || 0);
    if (r['Base Price'] === 'Retained' || r['Base Price'] === 'Draft Pick') {
      (retained[team!] ??= []).push({ name, priceLakh: cost, order: retained[team!]?.length ?? 0 });
      continue;
    }
    const k = info(name);
    const b = parseBase(r['Base Price']!);
    drafts.push({
      name: k.name, role: roleOf(r.TYPE!, k.styleType), overseas: !!k.overseas, status: k.overseas || b > 20 ? 'capped' : 'uncapped',
      base: b, fame: b, country: k.country ?? (k.overseas ? 'Overseas' : 'India'), prevTeam: r['2021 Squad'] || undefined,
    });
    if (team) results.push({ name: k.name, team, priceLakh: cost });
  }
  return finishSeason(cfg, arrange(drafts, true, 2022), retained, results);
}

// ---------- 2025 ----------

function build2025(cfg: Config): Built {
  const results = res2025.filter(r => r.Team !== '-' && r.Base !== '-').map(r => ({ name: display(r.Players!), team: r.Team!, priceLakh: lakh(/^[\d.]+$/.test(r.Sold!) ? r.Sold! : r.Base!) }));
  const retained: Record<string, { name: string; priceLakh: number; order: number }[]> = {};
  const extras: Record<string, Partial<TeamSeason>> = {};
  for (const [id, t] of Object.entries(venu2025.teams) as [string, { purse: number; rtm: number; rtmUncappedOnly: boolean; retained: { name: string; price: number }[] }][]) {
    cfg.purses[id] = t.purse;
    retained[id] = t.retained.map((r, order) => ({ name: display(r.name), priceLakh: r.price, order }));
    extras[id] = { rtmCards: t.rtm, ...(t.rtmUncappedOnly ? { rtmUncappedOnly: true } : {}) } as Partial<TeamSeason>;
  }
  const players = (venu2025.players as { name: string; country: string; overseas: boolean; role: string; style: string; status: string; set: string; base: number; listNo: number; prevTeam: string; rtm: string }[])
    .slice().sort((a, b) => a.listNo - b.listNo);
  const drafts = players.map(p => {
    const k = info(p.name);
    const d: Draft = {
      name: k.name, role: roleOf(p.role, k.styleType), overseas: p.overseas, status: p.status.toLowerCase() as Status,
      base: p.base, fame: 0, country: p.country, prevTeam: p.rtm || undefined,
    };
    return { p: d, set: p.set };
  });
  const b = finishSeason(cfg, drafts, retained, results, extras);
  return b;
}

// ---------- seasons from the ledger ----------

/** The ledger's team codes are today's franchises; show each under its name that season. */
const ledgerTeam = (code: string, S: number) => (code === 'DC' ? (S <= 2018 ? 'DD' : 'DC') : code === 'PBKS' ? (S <= 2020 ? 'KXIP' : 'PBKS') : code);

/** A role from what someone did on the field before this season, for names our lists don't cover. */
function roleFromCs(cp: CsPerson | null, S: number): Role | undefined {
  if (!cp) return undefined;
  let m = 0, bb = 0, bf = 0, keep = 0;
  for (const ps of cp.seasons.values()) { m += ps.m; bb += ps.bowl.b; bf += ps.bat.b; keep += ps.keep; } // a role, not a rating: any season will do
  if (!m) return undefined;
  if (keep >= 2) return 'WK';
  const bowls = bb / m >= 12, bats = bf / m >= 9;
  if (bowls && bats) return 'AR';
  if (bowls) return (csBio.get(cp.id)?.styleType ?? phaseBowlType(cp, S)) === 'spin' ? 'SPIN' : 'PACE';
  return 'BAT';
}

/** Players who went unsold at season S's auction beyond the ledger's UNSOLD rows (see unsold.ts). */
function extraUnsold(S: number): string[] {
  const out = (UNSOLD[S] ?? []).flatMap(u => u.names);
  if (REPLACEMENTS_FROM_UNSOLD[S]) for (const r of ledger) if (r.season === S && r.status === 'REPLACEMENT') out.push(r.name);
  return out;
}

/** A signing made after the auction. 2008 squads were filled outside the auction by design, so it starts in 2009. */
const postAuction = (r: LedgerRow) => r.season >= 2009 && /post-auction/i.test(r.note);

/** Seasons whose retained squads are partly derived from the scorecards (2009-2017) and so get checked. */
const CHECK_RETAINED = (S: number) => S >= 2009 && S <= 2017;

/**
 * Who cannot be in a season's retained squads: anyone in that auction (sold or unsold),
 * replacements signed during the season and post-auction signings. Retained means contracted
 * before the auction. Ledger rows are matched by the ledger's player id (namesakes stay apart),
 * the derived squads by name.
 */
function notRetained(S: number): { ids: Set<string>; names: Set<string> } {
  const ids = new Set<string>(), names = new Set<string>();
  if (!CHECK_RETAINED(S)) return { ids, names };
  for (const r of ledger) {
    if (r.season !== S) continue;
    if (r.status === 'SOLD' || r.status === 'RTM' || r.status === 'UNSOLD' || r.status === 'REPLACEMENT' || postAuction(r)) { ids.add(r.id); names.add(norm(display(r.name))); }
  }
  for (const n of extraUnsold(S)) names.add(norm(display(n)));
  return { ids, names };
}

/** season.json note and source for the unsold players in a 2008-2020 pool. */
function noteUnsold(cfg: Config, fromLedger: number, extra: number, total: number) {
  const S = cfg.season, src = unsoldSources(S);
  if (src.length) cfg.sources.unsold = src.join('; ');
  const known = fromLedger + extra;
  const gap = S === 2008
    ? 'The 2008 list is complete for the two auction rounds as Wikipedia records them.'
    : `The rest of the unsold players are missing: their full lists are on iplt20.com and in the ESPNcricinfo "sold and unsold" articles Wikipedia cites, which are not in our sources.`;
  cfg.notes.push(known
    ? `Unsold players in the pool: ${known} of ${total} (${[fromLedger ? `${fromLedger} from the ledger` : '', extra ? `${extra} named on Wikipedia${REPLACEMENTS_FROM_UNSOLD[S] ? ', including the in-season replacements, who had to come from the unsold pool' : ''}` : ''].filter(Boolean).join('; ')}). Their base prices are estimated from their record before the auction where the ledger has none. ${gap}`
    : `No unsold players are in the pool: none are named in our sources. ${gap}`);
}

/** A pool entry for a player who went under the hammer and was not sold. */
function unsoldDraft(name: string, S: number, slabs: number[], baseLakh?: number, prevTeams: string[] = [], prevYear?: (t: string) => number): Draft {
  const k = info(name);
  const cp = person(k.name, S);
  const role = k.role ?? roleFromCs(cp, S) ?? 'BAT';
  const overseas = k.overseas ?? csOverseas(cp) ?? false;
  const pre = preAuction(k.name, S, role, overseas, slabs, cp, baseLakh);
  let prevTeam: string | undefined;
  if (prevYear) for (const t of prevTeams) if (playedFor(cp, prevYear(t), t)) prevTeam = t;
  return { name: k.name, role, overseas, status: pre.status, base: pre.base, fame: pre.fame, country: k.country ?? (overseas ? 'Overseas' : 'India'), ...(prevTeam ? { prevTeam } : {}) };
}

// Cricsheet id -> the full name our lists use, for players added from the scorecards.
const fullNameOf = new Map<string, string>();
function indexNames() {
  for (const r of ledger) {
    if (!r.team) continue;
    const cp = person(display(r.name), r.season, ledgerTeam(r.team, r.season));
    const INI = /^[A-Z]{1,4} /, n = display(r.name), had = cp && fullNameOf.get(cp.id);
    if (cp && (!had || (INI.test(had) && !INI.test(n)))) fullNameOf.set(cp.id, n);
  }
}

/** The full name for a scorecard name ("R Jadeja" -> "Ravindra Jadeja"), from any list that names him. */
function prettyName(cp: CsPerson, S: number, team: string): string {
  const hit = fullNameOf.get(cp.id);
  if (hit) return hit;
  const cs0 = [...cp.names].sort((a, b) => b.length - a.length)[0]!;
  const parts = norm(cs0).split(' ');
  const surname = parts[parts.length - 1]!;
  for (const k of known.values()) {
    const n = norm(k.name).split(' ');
    if (n[n.length - 1] !== surname || n[0]![0] !== parts[0]![0]) continue;
    if (person(k.name, S, team, team)?.id === cp.id) { fullNameOf.set(cp.id, k.name); return k.name; }
  }
  const shown = display(cs0); // scorecard initials we know the full name for
  if (shown !== cs0) CS_ALIAS[norm(shown)] = cs0;
  return shown;
}

function buildLedger(cfg: Config): Built {
  const S = cfg.season, L = cfg.ledger!;
  const money = (r: LedgerRow, v: number) => r.usd ? Math.max(5, Math.round((v * (L.usd ?? 45)) / 1e5 / 5) * 5) : Math.round(v / 1e5);
  const rows = ledger.filter(r => r.season === S && !r.note.includes('INSEASON'));
  const results: { name: string; team: string; priceLakh: number }[] = [];
  const drafts: Draft[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.status !== 'SOLD' && r.status !== 'RTM' && r.status !== 'UNSOLD') continue;
    const k = info(r.name);
    if (seen.has(norm(k.name))) continue;
    seen.add(norm(k.name));
    const sold = r.status !== 'UNSOLD' && r.team && r.price > 0;
    const team = sold ? ledgerTeam(r.team, S) : undefined;
    const priceLakh = sold ? money(r, r.price) : 0;
    const cp = person(k.name, S, team);
    const role = k.role ?? roleFromCs(cp, S) ?? 'BAT';
    const overseas = k.overseas ?? csOverseas(cp) ?? false;
    const pre = preAuction(k.name, S, role, overseas, cfg.slabs, cp, r.base ? money(r, r.base) : undefined);
    drafts.push({
      name: k.name, role, overseas, status: pre.status,
      base: pre.base, fame: pre.fame, country: k.country ?? (overseas ? 'Overseas' : 'India'),
    });
    if (team) results.push({ name: k.name, team, priceLakh });
  }
  const fromLedger = drafts.length - results.length;
  let extra = 0;
  for (const n of extraUnsold(S)) {
    const k = info(n);
    if (seen.has(norm(k.name))) continue;
    seen.add(norm(k.name));
    drafts.push(unsoldDraft(k.name, S, cfg.slabs));
    extra++;
  }
  if (S <= 2020) noteUnsold(cfg, fromLedger, extra, drafts.length);
  const bought = new Set(results.map(r => norm(r.name)));
  const banned = notRetained(S);
  const boughtIds = new Set(results.map(r => person(r.name, S, r.team)?.id).filter(Boolean));
  const listedIds0 = new Set<string>();

  // Retained: retentions, pre-auction trades and direct signings in the ledger
  const retained: Record<string, { name: string; priceLakh?: number; order: number }[]> = {};
  const listed = new Set<string>();
  const add = (team: string, name: string, priceLakh?: number, derived = false) => {
    let n = display(name);
    if (/^[A-Z]{1,4} /.test(n)) { const cp = person(n, S, team, team); if (cp) n = prettyName(cp, S, team); }
    if (!cfg.teams.includes(team) || bought.has(norm(n)) || listed.has(norm(n)) || (derived && banned.names.has(norm(n)))) return;
    const cp = person(n, S, team, team);
    if (cp && (boughtIds.has(cp.id) || listedIds0.has(cp.id))) return; // the same man spelt differently
    if (cp) listedIds0.add(cp.id);
    listed.add(norm(n));
    (retained[team] ??= []).push({ name: n, ...(priceLakh ? { priceLakh } : {}), order: retained[team]?.length ?? 0 });
  };
  const keepers = rows.filter(r => r.team && (r.status === 'RETAINED' || r.status === 'TRADED' || r.status === 'DRAFTED') && !postAuction(r) && !banned.ids.has(r.id)).sort((a, b) => b.price - a.price);
  for (const r of keepers) add(ledgerTeam(r.team, S), r.name, r.price ? money(r, r.price) : undefined);

  // Seasons whose ledger retentions are partial: add who played for the franchise either side of the auction.
  if (L.derive) {
    const listedIds = new Set<string>();
    for (const [t, list] of Object.entries(retained)) for (const r of list) { const cp = person(r.name, S, t, t); if (cp) listedIds.add(cp.id); }
    for (const r of results) { const cp = person(r.name, S, r.team); if (cp) listedIds.add(cp.id); }
    const derived: { team: string; name: string; m: number }[] = [];
    for (const cp of cs.people.values()) {
      if (listedIds.has(cp.id)) continue;
      // Played for the franchise the season before (so under contract at the auction) and again this season.
      const now = cp.seasons.get(S), before = cp.seasons.get(S - 1);
      if (!now || !before) continue;
      for (const t of cfg.teams) {
        const fr = franchiseOf(t), prev = franchiseOf(L.prev?.[t] ?? t);
        if (now.teams.has(fr) && before.teams.has(prev)) { derived.push({ team: t, name: prettyName(cp, S, t), m: now.m + before.m }); break; }
      }
    }
    derived.sort((a, b) => b.m - a.m);
    for (const d of derived) add(d.team, d.name, undefined, true);
  }

  // Purses: the reported figure, or (2011) the cap less retentions, or an estimate from real spending.
  const spend: Record<string, number> = {};
  for (const r of results) spend[r.team] = (spend[r.team] ?? 0) + r.priceLakh;
  const est = (t: string) => Math.ceil(((spend[t] ?? 0) * 1.25 + 3 * cfg.slabs[0]!) / 25) * 25;
  const ests = cfg.teams.map(est).sort((a, b) => a - b);
  const floor = Math.ceil(ests[Math.floor(ests.length / 2)]! / 2 / 25) * 25; // nobody is left with pocket change
  for (const t of cfg.teams) {
    let p = cfg.purses[t];
    if (S === 2011) p = Math.round(((9e6 - rows.filter(r => r.status === 'RETAINED' && ledgerTeam(r.team, S) === t).reduce((a, r) => a + r.price, 0)) * L.usd!) / 1e5);
    const need = spend[t] ?? 0;
    if (p === undefined) p = Math.max(est(t), floor);
    if (p < need) { console.warn(`  ${S}: ${t} purse ${p} below real spend ${need}; raised`); p = need; }
    cfg.purses[t] = p;
  }
  return finishSeason(cfg, arrange(drafts, cfg.type === 'mega', S), retained, results);
}

// ---------- 2026: the official list (Venu) with the ledger's results and retentions ----------

function build2026(cfg: Config): Built {
  const rows = ledger.filter(r => r.season === 2026 && !r.note.includes('INSEASON') && !r.note.includes('Replace'));
  const results = rows.filter(r => r.status === 'SOLD' && r.team).map(r => ({ name: display(r.name), team: r.team, priceLakh: Math.round(r.price / 1e5) }));
  const retained: Record<string, { name: string; priceLakh?: number; order: number }[]> = {};
  for (const r of rows.filter(r => (r.status === 'RETAINED' || r.status === 'TRADED') && r.team).sort((a, b) => b.price - a.price)) {
    (retained[r.team] ??= []).push({ name: display(r.name), priceLakh: Math.round(r.price / 1e5) || undefined, order: retained[r.team]?.length ?? 0 });
  }
  for (const [id, t] of Object.entries(venu2026.teams) as [string, { purse: number }][]) cfg.purses[id] = t.purse;
  const players = (venu2026.players as { name: string; country: string; overseas: boolean; role: string; status: string; set: string; base: number; listNo: number }[])
    .slice().sort((a, b) => a.listNo - b.listNo);
  const drafts = players.map(p => {
    const k = info(p.name);
    return { p: { name: k.name, role: roleOf(p.role, k.styleType), overseas: p.overseas, status: p.status.toLowerCase() as Status, base: p.base, fame: 0, country: p.country } as Draft, set: p.set };
  });
  // A few late additions are in the results but not in our copy of the list: add them to a final set.
  for (const r of results) if (!fuzzyFind(r.name, drafts.map(d => ({ id: d.p.name, name: d.p.name })))) {
    const k = info(r.name);
    const role = k.role ?? 'BAT';
    const pre = preAuction(k.name, 2026, role, !!k.overseas, cfg.slabs, person(k.name, 2026, r.team));
    drafts.push({ p: { name: k.name, role, overseas: !!k.overseas, status: pre.status, base: pre.base, fame: pre.fame, country: k.country ?? (k.overseas ? 'Overseas' : 'India') }, set: 'LA' });
    cfg.notes.push(`${k.name} is in the results but not in our copy of the auction list; he is added at the end with a base price estimated from his IPL record before the auction.`);
  }
  return finishSeason(cfg, drafts, retained, results);
}

// ---------- after building: limits that fit what really happened, groups, era scoring ----------

function settle(b: Built) {
  const S = b.cfg.season, R = b.cfg.rules;
  const count: Record<string, { n: number; os: number }> = {};
  for (const t of b.teams) count[t.id] = { n: t.retained.length, os: t.retained.filter(p => p.overseas).length };
  for (const r of b.results) { const p = b.pool.find(x => x.id === r.playerId)!; count[r.team]!.n++; if (p.overseas) count[r.team]!.os++; }
  const ns = Object.values(count);
  const maxN = Math.max(...ns.map(c => c.n)), maxOs = Math.max(...ns.map(c => c.os)), minN = Math.min(...ns.map(c => c.n));
  if (maxN > R.squadMax) R.squadMax = maxN;
  if (maxOs > R.overseasMax) R.overseasMax = maxOs;
  if (minN < R.squadMin) R.squadMin = Math.max(11, Math.min(R.squadMin, minN));
  const minBase = Math.min(...b.pool.map(p => p.basePriceLakh));
  if (minBase < R.minPlayerPriceLakh) R.minPlayerPriceLakh = minBase;

  const sim = b.cfg.sim as { format: { kind: string; groups?: string[][]; description: string }; scoring?: unknown };
  if (sim.format.kind === 'groups') {
    const g = groupsOf(S, b.cfg.teams);
    if (g) sim.format.groups = g;
    else if (!sim.format.groups?.[0]?.length) { // no closed groups in the fixtures (2011 used a schedule, not groups)
      sim.format.groups = [b.cfg.teams.slice(0, 5), b.cfg.teams.slice(5)];
      sim.format.description = sim.format.description.replace('(the real groups, read from the fixtures)', '(approximating the real schedule, in which each team played five sides twice and four once)');
    }
  }
  const fi = cs.firstInnings.get(S);
  if (fi) {
    const old = existingShift(S);
    sim.scoring = { firstInnings: Math.round((fi.runs / fi.n) * 10) / 10, shift: old };
  }
}

/** The real two groups, read from who played whom twice; B is ordered so A[i] and B[i] meet twice. */
function groupsOf(S: number, teams: string[]): [string[], string[]] | null {
  const fr = (t: string) => franchiseOf(t);
  const pairs = new Map<string, number>();
  for (const f of cs.fixtures) if (f.year === S && !f.stage) { const k = f.teams.slice().sort().join('|'); pairs.set(k, (pairs.get(k) ?? 0) + 1); }
  const twice = (a: string, b: string) => (pairs.get([fr(a), fr(b)].sort().join('|')) ?? 0) >= 2;
  const [first, ...rest] = teams;
  const combos = (arr: string[], k: number): string[][] => k === 0 ? [[]] : arr.flatMap((x, i) => combos(arr.slice(i + 1), k - 1).map(c => [x, ...c]));
  for (const c of combos(rest, 4)) {
    const A = [first!, ...c], B = teams.filter(t => !A.includes(t));
    const inside = (g: string[]) => g.every((x, i) => g.every((y, j) => i >= j || twice(x, y)));
    if (!inside(A) || !inside(B)) continue;
    const Bo = A.map(a => B.find(b => twice(a, b))!);
    if (new Set(Bo).size === 5 && Bo.every(Boolean)) return [A, Bo];
  }
  return null;
}

/** Keep a calibrated shift across rebuilds (scripts/data/calibrate.ts writes it into sim.json). */
function existingShift(S: number): number {
  try { return JSON.parse(readFileSync(join(OUT, String(S), 'sim.json'), 'utf8')).scoring?.shift ?? 0; } catch { return 0; }
}

// ---------- 2027: stats only (the auction data is hand-built) ----------

function stats2027() {
  const dir = join(OUT, '2027');
  const pool = JSON.parse(readFileSync(join(dir, 'pool.json'), 'utf8')) as PoolPlayer[];
  const teams = JSON.parse(readFileSync(join(dir, 'teams.json'), 'utf8')) as TeamSeason[];
  const results = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8')) as RealResult[];
  const stats: Record<string, StatLine> = {};
  for (const t of teams) for (const r of t.retained) {
    const cp = person(display(r.name), 2027, t.id, t.id);
    const sk = withTeams(rate(display(r.name), r.overseas ? undefined : 'India', r.overseas, cp, 2027, r.role, r.ratingEstimate, info(r.name).styleType ?? phaseBowlType(cp, 2027)), cp, 2027, teams.map(t => t.id));
    if (sk) stats[r.id] = sk; else if (!cp) unmatched.push(`2027 retained ${r.name} (${t.id})`);
  }
  for (const p of pool) {
    const real = results.find(r => r.playerId === p.id);
    const cp = person(display(p.name), 2027, real?.team);
    const rating = priorRating(p, 30); // pre-auction facts only
    const sk = withTeams(rate(display(p.name), p.country, p.overseas, cp, 2027, p.role, rating, info(p.name).styleType ?? phaseBowlType(cp, 2027), p.status), cp, 2027, teams.map(t => t.id));
    if (sk) stats[p.id] = sk; else if (!cp && (real?.priceLakh ?? 0) >= 100) unmatched.push(`2027 ${p.name}`);
  }
  writeStats(2027, stats);
  console.log(`  2027: stats for ${Object.keys(stats).length} of ${pool.length + teams.reduce((a, t) => a + t.retained.length, 0)}`);
}

/** The 2027 auction data is hand-built: only its display names follow the full-name table (ids stay). */
function fullNames2027() {
  const dir = join(OUT, '2027');
  for (const f of ['pool.json', 'teams.json']) {
    const path = join(dir, f), before = readFileSync(path, 'utf8');
    const after = JSON.stringify(JSON.parse(before, (k, v) => (k === 'name' && typeof v === 'string' && FULL_NAMES[v] ? FULL_NAMES[v]!.name : v)), null, 2) + '\n';
    if (after !== before) writeFileSync(path, after);
  }
}

// ---------- end-of-season lines for the all-time draft ----------

/**
 * Each season's stats.json rates the players in that auction, its retentions and last season's squads,
 * so a player who played in Y but is in none of Y+1's lists (the Pakistan players after 2008, Glenn
 * McGrath, anyone released and never signed again) has no line covering his season Y. The all-time
 * draft needs one for his peak and for "as of Y", so this writes, for every season Y, a line as of the
 * Y+1 auction for each player under contract in Y who played that season and has no line in Y+1.
 * Output: data/season-ends.json, { [Y]: { [id]: line } }, plus the per-competition breakdown in
 * data/season-ends-t20.json. Read by scripts/data/build-draft.ts only.
 */
function seasonEnds() {
  const out: Record<number, Record<string, StatLine>> = {}, x: Record<number, Record<string, number[][]>> = {};
  let n = 0;
  for (let Y = 2008; Y <= 2026; Y++) {
    const dir = join(OUT, String(Y));
    const read = <T,>(f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as T;
    const pool = read<PoolPlayer[]>('pool.json'), teams = read<TeamSeason[]>('teams.json'), results = read<RealResult[]>('results.json');
    const next = JSON.parse(readFileSync(join(OUT, String(Y + 1), 'stats.json'), 'utf8')) as Record<string, StatLine>;
    const minPrice = JSON.parse(readFileSync(join(dir, 'season.json'), 'utf8')).rules.minPlayerPriceLakh as number;
    const ids = teams.map(t => t.id);
    // a record already someone's: a line in the next lists with the same IPL totals, or one handed out here
    const key = (l: StatLine) => [l.m, l.r, l.bf, l.w, l.bb, l.rc].join(',');
    const owned = new Set(Object.values(next).filter(l => l.m > 0).map(key));
    const before = read<Record<string, StatLine>>('stats.json');
    const signed: { id: string; name: string; country?: string; overseas: boolean; role: Role; rating: number; team: string; status?: Status }[] = [
      ...teams.flatMap(t => t.retained.map(r => ({ id: r.id, name: r.name, country: r.country, overseas: r.overseas, role: r.role, rating: r.ratingEstimate, team: t.id }))),
      ...results.flatMap(r => { const p = pool.find(q => q.id === r.playerId); return p ? [{ id: p.id, name: p.name, country: p.country, overseas: p.overseas, role: p.role, rating: priorRating(p, minPrice), team: r.team, status: p.status }] : []; }),
    ];
    for (const w of signed) {
      if (next[w.id]) continue;
      const cp = person(display(w.name), Y, w.team);
      if (!cp?.seasons.has(Y)) continue; // didn't play: his line going into Y says it all
      // the name match must be the record his line going into Y was built on (namesakes: Sanjay and Suryakumar Yadav)
      const was = before[w.id];
      if (was?.m) {
        let m = 0, r = 0;
        for (const [y, ps] of cp.seasons) if (y < Y) { m += ps.m; r += ps.bat.r; }
        if (m !== was.m || r !== was.r) continue;
      }
      const k = info(w.name);
      const line = withTeams(rate(display(w.name), w.country ?? (w.overseas ? undefined : 'India'), w.overseas, cp, Y + 1, w.role, w.rating, k.styleType ?? csBio.get(cp.id)?.styleType ?? phaseBowlType(cp, Y + 1), w.status), cp, Y + 1, ids) as (StatLine & { x?: number[][] }) | null;
      if (!line || line.last !== Y || owned.has(key(line))) continue;
      owned.add(key(line));
      if (line.x) { (x[Y] ??= {})[w.id] = line.x; delete line.x; }
      (out[Y] ??= {})[w.id] = line;
      n++;
    }
  }
  writeFileSync(join(OUT, '..', 'season-ends.json'), JSON.stringify(out) + '\n');
  writeFileSync(join(OUT, '..', 'season-ends-t20.json'), JSON.stringify(x) + '\n');
  console.log(`  season ends: ${n} lines for players missing from the next season's lists`);
}

// ---------- peak windows for the all-time draft ----------

/**
 * Every IPL player's best version for the all-time draft: of each run of three years of T20 cricket (every
 * competition, IPL or not, from 1 March of the first year to the end of February after the last, every match
 * weighted the same) with a real sample (rate.ts PEAK_MIN), the one with the best rating; of equal ones, the
 * one with the most IPL matches, then the latest. A player with no such window is taken over his whole T20
 * career. The IPL sheet on the card covers the window only.
 * Output: data/peaks.json, { [id]: { from, to, whole?, line, intl? } }, and the per-competition breakdown in
 * data/peaks-t20.json. Read by scripts/data/build-draft.ts.
 */
function peakLines() {
  // who each id is: his latest contract (name, role, rating, team, season) and every franchise id by season
  const who = new Map<string, { name: string; country?: string; overseas: boolean; role: Role; rating: number; team: string; year: number }>();
  const idsIn = new Map<number, string[]>();
  const capped = new Set<string>(); // capped in any season's lists
  // his latest line with IPL matches, which says whose record the season builds gave him
  const lineOf = new Map<string, { S: number; m: number; r: number; bf: number; w: number; bb: number }>();
  for (let Y = 2009; Y <= 2027; Y++) {
    const st = JSON.parse(readFileSync(join(OUT, String(Y), 'stats.json'), 'utf8')) as Record<string, StatLine>;
    for (const [id, l] of Object.entries(st)) if (l.m > 0) lineOf.set(id, { S: Y, m: l.m, r: l.r, bf: l.bf, w: l.w, bb: l.bb });
  }
  // and the lines of players who left after a season (seasonEnds above), when they are later than that
  const ends = JSON.parse(readFileSync(join(OUT, '..', 'season-ends.json'), 'utf8')) as Record<string, Record<string, StatLine>>;
  for (const [y, st] of Object.entries(ends)) for (const [id, l] of Object.entries(st)) {
    const S = Number(y) + 1;
    if (l.m > 0 && S > (lineOf.get(id)?.S ?? 0)) lineOf.set(id, { S, m: l.m, r: l.r, bf: l.bf, w: l.w, bb: l.bb });
  }
  // IPL totals before a season → Cricsheet ids, to find a record by its numbers
  const totalsBefore = (cp: CsPerson, S: number) => {
    const t = { m: 0, r: 0, bf: 0, w: 0, bb: 0 };
    for (const [y, x] of cp.seasons) if (y < S) { t.m += x.m; t.r += x.bat.r; t.bf += x.bat.b; t.w += x.bowl.w; t.bb += x.bowl.b; }
    return t;
  };
  const same = (a: { m: number; r: number; bf: number; w: number; bb: number }, b: typeof a) => a.m === b.m && a.r === b.r && a.bf === b.bf && a.w === b.w && a.bb === b.bb;
  for (let Y = 2008; Y <= 2026; Y++) {
    const dir = join(OUT, String(Y));
    const read = <T,>(f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as T;
    const pool = read<PoolPlayer[]>('pool.json'), teams = read<TeamSeason[]>('teams.json'), results = read<RealResult[]>('results.json');
    const minPrice = JSON.parse(readFileSync(join(dir, 'season.json'), 'utf8')).rules.minPlayerPriceLakh as number;
    idsIn.set(Y, teams.map(t => t.id));
    for (const p of pool) if (p.status === 'capped') capped.add(p.id);
    // a peak knows nothing of his age: a retention rated on his record is read without it (2014 and 2018 mix in the list's order, so only the difference comes off)
    const lines = read<Record<string, StatLine>>('stats.json');
    const ageless = (r: TeamSeason['retained'][number]) => {
      const l = lines[r.id];
      if (!r.byRecord || l?.age === undefined) return r.ratingEstimate;
      const drop = ratingFromSkills(r.role, { ...l, age: undefined }) - ratingFromSkills(r.role, l);
      return r.ratingEstimate + (Y === 2014 || Y === 2018 ? drop / 2 : drop);
    };
    for (const t of teams) for (const r of t.retained) who.set(r.id, { name: r.name, country: r.country, overseas: r.overseas, role: r.role, rating: ageless(r), team: t.id, year: Y });
    for (const r of results) { const p = pool.find(q => q.id === r.playerId); if (p) who.set(p.id, { name: p.name, country: p.country, overseas: p.overseas, role: p.role, rating: priorRating(p, minPrice), team: r.team, year: Y }); }
  }
  const out: Record<string, { from: number; to: number; whole?: true; line: StatLine; intl?: IntlRecord }> = {}, x: Record<string, number[][]> = {};
  let whole = 0;
  const idOf = new Map<string, string>(); // Cricsheet id → ours
  for (const [id, w] of who) {
    // the record his season lines carry: the name match if its numbers agree, else the one person whose do
    const line = lineOf.get(id);
    if (!line) continue; // never played an IPL match
    let cp = person(display(w.name), w.year, w.team);
    if (!cp || !same(totalsBefore(cp, line.S), line)) {
      const hits = [...cs.people.values()].filter(c => same(totalsBefore(c, line.S), line));
      cp = hits.length === 1 ? hits[0]! : null;
      if (!cp) { console.log(`  peaks: no record matches ${w.name}'s ${line.S} line`); continue; }
    }
    if (!idOf.has(cp.id)) idOf.set(cp.id, id);
    if (!t20.people.has(cp.id)) continue;
    const years = [...cp.seasons.keys()].filter(y => y <= 2026 && cp.seasons.get(y)!.m > 0).sort((a, b) => a - b);
    if (!years.length) continue;
    const style = info(w.name).styleType ?? csBio.get(cp.id)?.styleType;
    const year = (d: string) => Number(d.slice(0, 4)) - (d.slice(5, 7) < '03' ? 1 : 0);
    const played = t20.people.get(cp.id)!, me = cp;
    const version = (a: number, b: number, fields: RateFields) => {
      const end = `${b + 1}-03-01`;
      const rec = recordAt(t20, me.id, end, factorsAt(end), { from: `${a}-03-01`, flat: true })!;
      const sk = t20Skills(rec, w.role, w.rating, style ?? phaseBowlType(me, b + 1));
      const ipl = iplWindow(me, a, b);
      // franchises he played for in the window, in that season's names
      const teams: string[] = [];
      for (const y of years) if (y >= a && y <= b) for (const key of me.seasons.get(y)!.teams) {
        const t = idsIn.get(y)!.find(i => franchiseOf(i) === key);
        if (t) { const i = teams.indexOf(t); if (i >= 0) teams.splice(i, 1); teams.push(t); }
      }
      const line = { ...ipl, ...sk, ...fields, ...(ipl.keeper || sk.keeper ? { keeper: true } : {}), ...(teams.length ? { teams } : {}) } as StatLine;
      return { from: a, to: b, line, comps: rec.comps };
    };
    const country = w.country && (T20_TEAM[w.country] ?? w.country);
    const all = peakWindows(t20, cp.id, '2027-03-01', { status: capped.has(id) ? 'capped' : undefined, country });
    if (!all) continue;
    const rated = all.windows.map(x => ({ ...x, rating: ratingFromValue(combinedValue({ bat: 0, bowl: 0, m: 0, ...x.rate }), PEAK_CURVE) }));
    rated.sort((a, b) => b.rating - a.rating || b.rec.ipl - a.rec.ipl || b.to - a.to);
    const pick = rated[0], isWhole = !pick;
    const best = pick ? version(pick.from, pick.to, pick.rate) : version(year(played[0]!.date), year(played[played.length - 1]!.date), all.whole);
    const intl = internationalAt(t20, cp.id, '2027-03-01');
    out[id] = { from: best.from, to: best.to, ...(isWhole ? { whole: true as const } : {}), line: best.line, ...(intl ? { intl } : {}) };
    x[id] = best.comps;
    if (isWhole) whole++;
  }
  writeChecklist(idOf, who);
  writeFileSync(join(OUT, '..', 'peaks.json'), JSON.stringify(out) + '\n');
  writeFileSync(join(OUT, '..', 'peaks-t20.json'), JSON.stringify(x) + '\n');
  console.log(`  peaks: ${Object.keys(out).length} players, ${whole} on their whole career (no three years with a real sample)`);
}

/**
 * The players any rating model should put near the top, from public record rather than our own judgement:
 * the IPL's Player of the Season (Wikipedia, "Indian Premier League", seasons table), each season's top
 * run-scorer and wicket-taker (the Orange and Purple Caps, counted from Cricsheet's ball-by-ball files), and
 * the ten leading run-scorers and wicket-takers of all time (the same files). Validation only: nothing in
 * the rating model reads it. Written to data/rating-checklist.json; checked by scripts/fit-ratings.ts.
 */
const PLAYER_OF_THE_SEASON: Record<number, string> = {
  2008: 'Shane Watson', 2009: 'Adam Gilchrist', 2010: 'Sachin Tendulkar', 2011: 'Chris Gayle', 2012: 'Sunil Narine',
  2013: 'Shane Watson', 2014: 'Glenn Maxwell', 2015: 'Andre Russell', 2016: 'Virat Kohli', 2017: 'Ben Stokes',
  2018: 'Sunil Narine', 2019: 'Andre Russell', 2020: 'Jofra Archer', 2021: 'Harshal Patel', 2022: 'Jos Buttler',
  2023: 'Shubman Gill', 2024: 'Sunil Narine', 2025: 'Suryakumar Yadav',
};
function writeChecklist(idOf: Map<string, string>, who: Map<string, { name: string }>) {
  const why = new Map<string, string[]>();
  const add = (id: string | undefined, reason: string) => { if (id) why.set(id, [...(why.get(id) ?? []), reason]); };
  const byName = new Map([...who].map(([id, w]) => [w.name, id] as const));
  for (const [y, n] of Object.entries(PLAYER_OF_THE_SEASON)) {
    if (!byName.has(n)) throw new Error(`Player of the Season ${y}: no player called ${n}`);
    add(byName.get(n), `Player of the Season ${y}`);
  }
  const career = new Map<string, { r: number; w: number }>();
  for (let y = 2008; y <= 2026; y++) {
    let orange: [string, number] = ['', -1], purple: [string, number] = ['', -1];
    for (const p of cs.people.values()) {
      const s = p.seasons.get(y);
      if (!s) continue;
      if (s.bat.r > orange[1]) orange = [p.id, s.bat.r];
      if (s.bowl.w > purple[1]) purple = [p.id, s.bowl.w];
      const c = career.get(p.id) ?? { r: 0, w: 0 };
      c.r += s.bat.r; c.w += s.bowl.w; career.set(p.id, c);
    }
    add(idOf.get(orange[0]), `Orange Cap ${y} (${orange[1]} runs)`);
    add(idOf.get(purple[0]), `Purple Cap ${y} (${purple[1]} wickets)`);
  }
  const all = [...career];
  all.sort((a, b) => b[1].r - a[1].r).slice(0, 10).forEach(([c, v], i) => add(idOf.get(c), `#${i + 1} run-scorer of all time (${v.r})`));
  all.sort((a, b) => b[1].w - a[1].w).slice(0, 10).forEach(([c, v], i) => add(idOf.get(c), `#${i + 1} wicket-taker of all time (${v.w})`));
  const players = [...why].map(([id, reasons]) => ({ id, name: who.get(id)!.name, reasons }));
  writeFileSync(join(OUT, '..', 'rating-checklist.json'), JSON.stringify({
    about: 'Players public record puts near the top: IPL Player of the Season (Wikipedia, Indian Premier League article, seasons table), Orange and Purple Cap winners and the all-time top ten run-scorers and wicket-takers (counted from Cricsheet ball-by-ball data, IPL 2008–2026). Validation only; written by npm run data:seasons -- <sources> draft.',
    players,
  }, null, 1) + '\n');
  console.log(`  rating check list: ${players.length} players`);
}

// ---------- go ----------

indexNames();
// the all-time draft's inputs only, from the season folders as they stand
if (process.argv[3] === 'draft' || process.argv[3] === 'ends') { seasonEnds(); peakLines(); process.exit(0); }
const ALL = [...CONFIGS, ...LEDGER_CONFIGS].sort((a, b) => a.season - b.season);
const ONLY = process.argv[3] ? process.argv[3].split(',').map(Number) : null;
for (const cfg of ALL) {
  if (ONLY && !ONLY.includes(cfg.season)) continue;
  building = cfg.season;
  const b = cfg.season === 2026 ? build2026(cfg) : cfg.ledger ? buildLedger(cfg) : cfg.season === 2022 ? build2022(cfg) : cfg.season === 2025 ? build2025(cfg) : fromSoldList(cfg);
  settle(b);
  write(b);
}
building = Infinity;
fullNames2027();
for (const line of unifyPlayers(OUT, ALL.map(c => c.season))) console.log(`  ${line}`);
for (const line of fixStatuses(OUT, ALL.map(c => c.season))) console.log(`  ${line}`); // then npm run data:ratings
for (const line of fixRoles(OUT, ALL.map(c => c.season))) console.log(`  ${line}`);
reportCountries(fillCountries(OUT, ALL.map(c => c.season)));
for (const line of fixSets(OUT, ALL.map(c => c.season))) console.log(`  ${line}`);
stats2027();
splitT20([...ALL.map(c => c.season), 2027]);
writeFactors([...ALL.map(c => c.season), 2027]);
writeCatalog();

/**
 * Moves each player's per-competition breakdown out of stats.json into t20.json, which the player card
 * loads on its own when the "All T20s" tab opens. Seasons not rebuilt this run (no `x` in stats) are left alone.
 */
function splitT20(seasons: number[]) {
  for (const y of seasons) {
    const path = join(OUT, String(y), 'stats.json');
    const stats = JSON.parse(readFileSync(path, 'utf8')) as Record<string, StatLine & { x?: number[][] }>;
    if (!Object.values(stats).some(v => v.x)) continue;
    const t: Record<string, number[][]> = {};
    for (const [id, v] of Object.entries(stats)) { if (v.x) t[id] = v.x; delete v.x; }
    writeFileSync(path, JSON.stringify(stats) + '\n');
    writeFileSync(join(OUT, String(y), 't20.json'), JSON.stringify(t) + '\n');
    const n = Object.keys(stats).length, noIpl = Object.values(stats).filter(v => !v.m).length;
    console.log(`  ${y}: T20 records for ${Object.keys(t).length} of ${n} rated players (${noIpl} with no IPL match)`);
  }
}

/** Every season's league factors, with how they were measured, for checking (data/league-factors.json). */
function writeFactors(seasons: number[]) {
  const out = {
    about: [
      'League strength against the IPL, one set per auction, measured from matches before that auction only (scripts/data/t20.ts).',
      'Units: impact per ball, relative to an average player in the same competition, season and phase, as a share of that environment\'s runs per ball (a wicket is worth 7.5, 6 and 3 runs in the powerplay, middle and death overs).',
      'delta: how much better an IPL-average player looks in that competition, per ball. factor = 1 − delta: what an average ball there is worth in IPL terms. The season sim\'s skills subtract delta from every ball outside the IPL; ratings use the gaps under ratings.',
      'Pairs: a player\'s IPL season Y against his matches in the competition from 1 March of Y to the end of February of Y+1, both sides with at least ' + 60 + ' balls; weighted by 1 / (1/IPL balls + 1/other balls). raw is the weighted mean gap; delta shrinks it towards a prior worth 2500 balls (prior in t20.ts PRIOR).',
      'Source: Cricsheet ball-by-ball JSON (cricsheet.org/downloads), Open Data Commons Attribution License.',
    ],
    competitions: COMPS.map(c => ({ code: c.code, label: c.label, cricsheet: `${c.dir}_male_json.zip` })),
    matches: Object.fromEntries(COMPS.map((c, i) => [c.code, t20.matches[i]])),
    seasons: Object.fromEntries(seasons.map(y => {
      const d = auctionDateOf(y);
      return [y, { auctionDate: d, factors: factorsAt(d).filter(f => f.code !== 'IPL').map(f => ({
        code: f.code, bat: round3(1 - f.bat), bowl: round3(1 - f.bowl), delta: { bat: f.bat, bowl: f.bowl }, raw: f.raw,
        pairs: f.pairs, players: f.players, harmonicBalls: f.balls,
      })) }];
    })),
  };
  writeFileSync(join(OUT, '..', 'league-factors.json'), JSON.stringify(out, null, 1) + '\n');
}
function round3(x: number) { return Math.round(x * 1000) / 1000; }

function reportCountries(left: Record<number, string[]>) {
  for (const [y, ids] of Object.entries(left)) console.warn(`  ${y}: no country for ${ids.join(', ')}`);
}

function writeCatalog() {
  const BLURB: Record<number, string> = {
    2027: 'The latest mini auction in Goa: ten franchises topping up after the Nov 2026 retentions.',
    2026: 'Abu Dhabi, Dec 2025: KKR pay ₹25.2 Cr for Cameron Green, a record for an overseas player.',
    2021: 'Chennai, Feb 2021: Chris Morris to Rajasthan for a record ₹16.25 Cr; Punjab Kings get their new name.',
    2020: 'Kolkata, Dec 2019: Pat Cummins to KKR for ₹15.5 Cr, before a season played in the UAE.',
    2019: 'Jaipur, Dec 2018: Unadkat and the uncapped Varun Chakaravarthy both go for ₹8.4 Cr.',
    2017: 'Ben Stokes to Rising Pune for ₹14.5 Cr, and Gujarat Lions in their second and last season.',
    2016: 'Rising Pune and Gujarat Lions stand in for CSK and RR; Shane Watson tops the night at ₹9.5 Cr.',
    2015: 'Yuvraj Singh goes to Delhi for ₹16 Cr, a year after his ₹14 Cr move to RCB.',
    2013: 'Chennai, Feb 2013: Maxwell to Mumbai for $1M, and Sunrisers Hyderabad take over from Deccan.',
    2012: 'Ravindra Jadeja to CSK for $2M after a secret tie-break, with Deccan and Pune Warriors in the hunt.',
    2011: 'The ten-team mega auction: Kochi Tuskers and Pune Warriors join, Gambhir goes for $2.4M.',
    2010: 'Mumbai, Jan 2010: a short mini auction where Pollard and Shane Bond go for $750,000 each.',
    2009: 'Goa, Feb 2009: Pietersen and Flintoff at $1.55M each, before the season moved to South Africa.',
    2008: 'The first auction: Dhoni goes for $1.5M and five icon players lead their cities, in dollars.',
    2025: 'The Jeddah mega auction: Pant, Iyer and Venkatesh past ₹23 Cr, with RTM cards and the final raise.',
    2024: 'Dubai, Dec 2023: Starc and Cummins break the ₹20 Cr barrier in a two-hour frenzy.',
    2023: 'Kochi, Dec 2022: Sam Curran, Green and Stokes headline the year the Impact Player arrived.',
    2022: 'The ten-team reset in Bengaluru: Gujarat Titans and Lucknow Super Giants build from scratch.',
    2018: 'The mega auction CSK and RR came back for: Stokes, Unadkat and RTM cards in play.',
    2014: 'Yuvraj at ₹14 Cr and Karthik at ₹12.5 Cr: eight teams rebuild with RTM for the first time.',
  };
  const out = [];
  for (const y of [...ALL.map(c => c.season), 2027].sort()) {
    const dir = join(OUT, String(y));
    const season = JSON.parse(readFileSync(join(dir, 'season.json'), 'utf8'));
    const teams = JSON.parse(readFileSync(join(dir, 'teams.json'), 'utf8')) as TeamSeason[];
    const pool = JSON.parse(readFileSync(join(dir, 'pool.json'), 'utf8')) as PoolPlayer[];
    const results = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8')) as RealResult[];
    const sim = JSON.parse(readFileSync(join(dir, 'sim.json'), 'utf8'));
    out.push({
      season: y, type: season.type, auctionDate: season.auctionDate, venue: season.venue, teams: teams.map(t => ({ id: t.id, name: t.name, colors: t.colors })),
      pool: pool.length, sold: results.length, purseLakh: teams.reduce((a, t) => a + t.purseLakh, 0), // never the real spend: the picker shows this
      retained: teams.reduce((a, t) => a + t.retained.length, 0), rtm: !!season.rules.rtm, impactPlayer: !!sim.impactPlayer,
      soldOnly: pool.length === results.length, blurb: BLURB[y] ?? '',
    });
  }
  writeFileSync(join(OUT, 'index.json'), JSON.stringify(out, null, 2) + '\n');
}
if (t20Unmatched.length) console.log(`\n${t20Unmatched.length} players with an IPL record but no T20 match found:\n  ${t20Unmatched.slice(0, 20).join('\n  ')}`);
if (unmatched.length) console.log(`\nNo Cricsheet record found for ${unmatched.length} notable players:\n  ${unmatched.join('\n  ')}`);
