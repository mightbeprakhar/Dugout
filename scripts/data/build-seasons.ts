// Builds data/seasons/<year>/ for past auctions from public sources, plus stats.json (time-accurate
// IPL record and sim skills) for every season including 2027.
//
//   npx tsx scripts/data/build-seasons.ts <sources-dir>
//
// See scripts/data/README.md for what goes in <sources-dir>. Re-running is deterministic.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PoolPlayer, RealResult, Role, Rules, Status, TeamSeason } from '../../src/engine/types';
import { franchiseOf, matchPerson, norm, readCricsheet, readCsv, slug, type Cricsheet, type CsPerson } from './sources';
import { phaseBowlType, ratingFromSkills, skillsFor, type StatLine } from './skills';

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
};
const NAMES: Record<string, string> = {
  CSK: 'Chennai Super Kings', DC: 'Delhi Capitals', DD: 'Delhi Daredevils', GT: 'Gujarat Titans', KKR: 'Kolkata Knight Riders',
  LSG: 'Lucknow Super Giants', MI: 'Mumbai Indians', PBKS: 'Punjab Kings', KXIP: 'Kings XI Punjab', RR: 'Rajasthan Royals',
  RCB: 'Royal Challengers Bangalore', SRH: 'Sunrisers Hyderabad',
};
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
  sim: object;
}

const base = (minPrice: number, squadMax = 25, squadMin = 18, overseasMax = 8): Rules => ({
  squadMax, squadMin, overseasMax, overseasInXIMax: 4, rtmCards: 0, minPlayerPriceLakh: minPrice, bidSteps: STEPS, acceleratedRound: true,
});

const KALIL = 'Sold players by season, 2013-2022 (github.com/kalilurrahman/IPLAuctionData, compiled from public auction reports)';
const CRICSHEET = 'Cricsheet IPL ball-by-ball data, 2008-2026 (cricsheet.org, via the github.com/ritesh-ojha/IPL-DATASET mirror): squads who played each season, and every player\'s record before the auction';

const CONFIGS: Config[] = [
  {
    season: 2014, type: 'mega', auctionDate: '2014-02-12', venue: 'ITC Gardenia, Bengaluru',
    teams: ['CSK', 'DD', 'KKR', 'KXIP', 'MI', 'RR', 'RCB', 'SRH'],
    rules: { ...base(10, 27, 16, 9), rtm: { finalRaise: false } },
    purses: { CSK: 2100, MI: 2100, RR: 2100, RCB: 3050, KKR: 3800, SRH: 3800, KXIP: 4350, DD: 6000 }, // KXIP: Miller plus an uncapped retention (4 Cr)
    rtm: { CSK: 0, MI: 0, RR: 0, RCB: 2, KKR: 3, SRH: 3, KXIP: 3, DD: 3 },
    slabs: [10, 20, 30, 50, 100, 150, 200],
    sources: { results: KALIL, squads: CRICSHEET, retentions: 'Retention lists and the 60 Cr purse with 12.5 / 9.5 / 7.5 / 5.5 / 4 Cr deductions, as widely reported in Jan 2014' },
    notes: [
      'Only the 154 players who were sold are in the pool: the full register (with the unsold players) and the real lot order are not in our sources, so sets and order are arranged by us in the IPL style.',
      'Base prices are estimated from the sale price and the 2014 slabs, and capped/uncapped status is a guess from the base price. Overseas status comes from the sold list.',
      'Purses follow the retention deductions (60 Cr less 12.5 / 9.5 / 7.5 / 5.5 / 4 Cr per retained player); RTM cards per team (up to 3, five retentions and RTMs combined) are approximate.',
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
      'Only the 169 players who were sold are in the pool: the full 578-player register and the real lot order are not in our sources, so sets and order are arranged by us in the IPL style.',
      'Base prices are estimated from the sale price and the 2018 slabs, and capped/uncapped status is a guess from the base price.',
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
      'The dataset has the players who went under the hammer (sold or unsold), not the full 590 register; the real lot order and sets are not in it, so sets and order are arranged by us in the IPL style.',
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
    sources: {
      pool: 'IPL 2023 auction dataset (github.com/Yashmenaria1/IPL-Data-Exploration, a Kaggle compilation): retained players, and every player who went under the hammer with base price, nationality and buyer',
      squads: CRICSHEET, purses: 'Remaining purses after the Nov 2022 retentions, as announced',
    },
    notes: [
      'The pool is the 151 players who went under the hammer, not the full 405-player list; the real lot order is not in it, so sets and order are arranged by us in the IPL style.',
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
    sources: {
      results: 'IPL 2024 auction sold list (github.com/kumawatmanish05/IplAuction_2024Analysis)',
      squads: CRICSHEET, retained: 'Derived: players from the 2023 squads who played for the same franchise in 2024, plus pre-auction trades seen in 2024 squads',
      purses: 'Remaining purses after the Nov 2023 retentions and trades, as announced',
    },
    notes: [
      'Only the 72 players who were sold are in the pool: the 333-player list, the unsold players and the real lot order are not in our sources, so sets and order are arranged by us in the IPL style.',
      'Base prices are estimated from the sale price and the slabs; capped status is a guess from the base price.',
      'Retained squads are derived from who played in 2024, so retained players who never played are missing and late replacements may be included.',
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
  'mujeeb rahman': 'Mujeeb Ur Rahman', 'mujeeb zadran': 'Mujeeb Ur Rahman', 'rasikh dar': 'Rasikh Salam', 'ks bharat': 'Srikar Bharat',
};
const CS_ALIAS: Record<string, string> = {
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
  'naveen ul haq': 'Naveen-ul-Haq', 'fazalhaq farooqi': 'Fazalhaq Farooqi', 'azmatullah omarzai': 'Azmatullah Omarzai', 'rahmanullah gurbaz': 'Rahmanullah Gurbaz',
};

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
const ds2023 = readCsv(P('Yashmenaria1_IPL-Data-Exploration/iplauction2023.csv'));
const ds2024 = readCsv(P('kumawatmanish05_IplAuction_2024Analysis/Auction2024.csv'));
const res2025 = readCsv(P('souvik1053_IPL-2025-Mega-Auction-Dataset/IPL 2025 Mega Auction Dataset/ipl_2025_auction_players.csv'));
const venu2025 = JSON.parse(readFileSync(P('Venu200723_ipl-auction/data/ipl2025.json'), 'utf8'));
const venu2026 = JSON.parse(readFileSync(P('Venu200723_ipl-auction/data/ipl2026.json'), 'utf8'));
const details2024 = readCsv(P('ritesh-ojha_IPL-DATASET/csv/2024_players_details.csv'));

for (const r of kalil) if (r.Player) learn(r.Player, { overseas: r['Player Origin'] === 'Overseas', role: roleOf(r.Role ?? '') });
for (const r of ds2022) learn(r.Player!, { role: roleOf(r.TYPE!) });
for (const r of ds2023) learn(r.name!, { country: r.nationality, overseas: r.nationality !== 'India', role: roleOf(r['player style']!) });
for (const r of ds2024) learn(r.PLAYER!, { overseas: r.NATIONALITY === 'Overseas', role: roleOf(r.TYPE!) });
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
// Fix roles our lists get wrong for bowlers listed as all-rounders, using the style when it's clear.
const info = (raw: string): Known => known.get(norm(display(raw))) ?? { name: display(raw) };

// ---------- Cricsheet ----------

console.log('reading Cricsheet…');
const cs: Cricsheet = readCricsheet(P('cs'));
console.log(`  ${cs.people.size} people, seasons ${[...cs.league.keys()].sort().join(' ')}`);

const unmatched: string[] = [];
function person(name: string, year: number, franchise?: string, prevFranchise?: string): CsPerson | null {
  const p = matchPerson(cs, name, { year, franchise: franchise && franchiseOf(franchise), prevFranchise: prevFranchise && franchiseOf(prevFranchise) }, CS_ALIAS);
  return p;
}
const playedFor = (p: CsPerson | null, year: number, franchise: string) => !!p?.seasons.get(year)?.teams.has(franchiseOf(franchise));

// ---------- helpers for seasons without an official register ----------

function estimateBase(price: number, slabs: number[]): number {
  if (slabs.includes(price)) return price;
  let b = slabs[0]!;
  for (const s of slabs) if (s <= price * 0.45) b = s;
  return b;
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

// Price-based rating, as the engine estimates it (src/engine/auction.ts estimateRating).
const ratingFromPrice = (priceLakh: number) => Math.round(Math.max(45, Math.min(95, 60 + 9.5 * Math.log(1 + priceLakh / 100))));
const ratingFromBase = (base: number, minPrice: number, capped: boolean) => Math.round(Math.max(45, Math.min(95, 55 + 6 * Math.log(base / minPrice) + (capped ? 4 : 0))));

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
  const resultsByName = new Map<string, (typeof results)[number]>();
  for (const r of results) {
    const d = fuzzyFind(r.name, drafts.map(x => ({ id: norm(x.p.name), name: x.p.name })));
    resultsByName.set(d ?? norm(display(r.name)), r);
  }

  const teams: TeamSeason[] = cfg.teams.map(id => {
    const ret = (retained[id] ?? []).map(r => {
      const k = info(r.name);
      const pid = uniq(k.name);
      const cp = person(k.name, S, id, id);
      const st = k.styleType ?? phaseBowlType(cp, S);
      let role = k.role ?? 'BAT';
      if ((role === 'PACE' || role === 'SPIN') && st) role = st === 'spin' ? 'SPIN' : 'PACE';
      // Hand-listed retentions (2014, 2018) are in order of importance; dataset lists are in no order.
      const ordered = !!RETAINED[S];
      const tier = ordered ? [88, 84, 80, 76, 72, 70][Math.min(r.order, 5)]! : 62;
      let rating = r.priceLakh ? ratingFromPrice(r.priceLakh) : tier;
      const sk = skillsFor(cs, cp, S, role, rating, st);
      if (sk) { stats[pid] = sk; if (!r.priceLakh) rating = ordered ? Math.round((ratingFromSkills(role, sk) + tier) / 2) : ratingFromSkills(role, sk); }
      else if (!cp) unmatched.push(`${S} retained ${k.name} (${id})`);
      return { id: pid, name: k.name, role, overseas: !!k.overseas, ratingEstimate: rating };
    });
    return {
      id, name: NAMES[id] === 'Royal Challengers Bangalore' && S >= 2025 ? 'Royal Challengers Bengaluru' : NAMES[id]!,
      colors: COLORS[id]!, purseLakh: cfg.purses[id]!, retained: ret,
      ...(cfg.rtm ? { rtmCards: cfg.rtm[id] ?? 0 } : {}),
      ...teamExtras[id],
    };
  });

  const pool: PoolPlayer[] = drafts.map(({ p, set }, i) => {
    const id = uniq(p.name);
    const real = resultsByName.get(norm(p.name));
    const cp = person(p.name, S, real?.team, p.prevTeam);
    const st = info(p.name).styleType ?? phaseBowlType(cp, S);
    let role = p.role;
    if ((role === 'PACE' || role === 'SPIN') && st) role = st === 'spin' ? 'SPIN' : 'PACE';
    const rating = real ? ratingFromPrice(real.priceLakh) : ratingFromBase(p.base, cfg.rules.minPlayerPriceLakh, p.status === 'capped');
    const sk = skillsFor(cs, cp, S, role, rating, st);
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
    const b = estimateBase(r.priceLakh, cfg.slabs);
    const cp = person(r.name, S, r.team);
    // RTM eligibility: the franchise he played for in its last season before this auction
    let prevTeam: string | undefined;
    for (const t of cfg.teams) if (playedFor(cp, prevYear(t), t)) prevTeam = t;
    return {
      name: k.name, role: k.role ?? 'BAT', overseas: !!k.overseas, status: k.overseas || b > cfg.slabs[0]! ? 'capped' : 'uncapped',
      base: b, fame: r.priceLakh, country: k.country ?? (k.overseas ? 'Overseas' : 'India'), prevTeam,
    };
  });
  const retained: Record<string, { name: string; order: number }[]> = {};
  for (const [t, names] of Object.entries(RETAINED[S]!)) retained[t] = names.map((name, order) => ({ name, order }));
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
      base: b, fame: team ? cost : b, country: k.country ?? (k.overseas ? 'Overseas' : 'India'), prevTeam: r['2021 Squad'] || undefined,
    });
    if (team) results.push({ name: k.name, team, priceLakh: cost });
  }
  return finishSeason(cfg, arrange(drafts, true, 2022), retained, results);
}

// ---------- 2023 ----------

function build2023(cfg: Config): Built {
  const retained: Record<string, { name: string; order: number }[]> = {};
  const drafts: Draft[] = [];
  const results: { name: string; team: string; priceLakh: number }[] = [];
  for (const r of ds2023) {
    const k = info(r.name!);
    if (r.status === 'RETAINED') { (retained[r.franchise!] ??= []).push({ name: k.name, order: retained[r.franchise!]?.length ?? 0 }); continue; }
    const b = Math.round(Number(r['base price (in lacs)']));
    drafts.push({
      name: k.name, role: roleOf(r['player style']!, k.styleType), overseas: r.nationality !== 'India', status: r.nationality !== 'India' || b > 20 ? 'capped' : 'uncapped',
      base: b, fame: r.status === 'SOLD' ? Number(r['final price (in lacs)']) : b, country: r.nationality!,
    });
    if (r.status === 'SOLD') results.push({ name: k.name, team: r.franchise!, priceLakh: Math.round(Number(r['final price (in lacs)'])) });
  }
  // retained order: keep the best-known first so placeholder tiers make sense
  return finishSeason(cfg, arrange(drafts, false, 2023), retained, results);
}

// ---------- 2024 ----------

function build2024(cfg: Config): Built {
  const results = ds2024.map(r => ({ name: display(r.PLAYER!), team: TEAM_OF_NAME[r.TEAM!.replace('Bengaluru', 'Bangalore')]!, priceLakh: Math.round(Number(r['PRICE PAID']) / 100000) }));
  const bought = new Set(results.map(r => norm(r.name)));
  const drafts: Draft[] = results.map(r => {
    const k = info(r.name);
    const b = estimateBase(r.priceLakh, cfg.slabs);
    return { name: k.name, role: k.role ?? 'BAT', overseas: !!k.overseas, status: k.overseas || b > 20 ? 'capped' : 'uncapped', base: b, fame: r.priceLakh, country: k.country ?? (k.overseas ? 'Overseas' : 'India') };
  });
  // Retained: 2023 squads (retained + bought) who played for the same franchise in 2024, plus trades.
  const squad2023 = ds2023.filter(r => r.status !== 'UNSOLD').map(r => ({ name: info(r.name!).name, team: r.franchise! }));
  const retained: Record<string, { name: string; order: number }[]> = {};
  const taken = new Set<string>();
  for (const r of squad2023) {
    if (bought.has(norm(r.name))) continue;
    const cp = person(r.name, 2023, r.team);
    if (!cp) continue;
    for (const t of cfg.teams) {
      if (!playedFor(cp, 2024, t) || taken.has(cp.id)) continue;
      taken.add(cp.id);
      (retained[t] ??= []).push({ name: r.name, order: retained[t]?.length ?? 0 });
    }
  }
  return finishSeason(cfg, arrange(drafts, false, 2024), retained, results);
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

// ---------- 2027: stats only (the auction data is hand-built) ----------

function stats2027() {
  const dir = join(OUT, '2027');
  const pool = JSON.parse(readFileSync(join(dir, 'pool.json'), 'utf8')) as PoolPlayer[];
  const teams = JSON.parse(readFileSync(join(dir, 'teams.json'), 'utf8')) as TeamSeason[];
  const results = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8')) as RealResult[];
  const stats: Record<string, StatLine> = {};
  for (const t of teams) for (const r of t.retained) {
    const cp = person(display(r.name), 2027, t.id, t.id);
    const sk = skillsFor(cs, cp, 2027, r.role, r.ratingEstimate, info(r.name).styleType ?? phaseBowlType(cp, 2027));
    if (sk) stats[r.id] = sk; else if (!cp) unmatched.push(`2027 retained ${r.name} (${t.id})`);
  }
  for (const p of pool) {
    const real = results.find(r => r.playerId === p.id);
    const cp = person(display(p.name), 2027, real?.team);
    const rating = real ? ratingFromPrice(real.priceLakh) : ratingFromBase(p.basePriceLakh, 30, p.status === 'capped');
    const sk = skillsFor(cs, cp, 2027, p.role, rating, info(p.name).styleType ?? phaseBowlType(cp, 2027));
    if (sk) stats[p.id] = sk; else if (!cp && (real?.priceLakh ?? 0) >= 100) unmatched.push(`2027 ${p.name}`);
  }
  writeStats(2027, stats);
  console.log(`  2027: stats for ${Object.keys(stats).length} of ${pool.length + teams.reduce((a, t) => a + t.retained.length, 0)}`);
}

// ---------- go ----------

for (const cfg of CONFIGS) {
  const b = cfg.season === 2022 ? build2022(cfg) : cfg.season === 2023 ? build2023(cfg) : cfg.season === 2024 ? build2024(cfg) : cfg.season === 2025 ? build2025(cfg) : fromSoldList(cfg);
  write(b);
}
stats2027();
writeCatalog();

function writeCatalog() {
  const BLURB: Record<number, string> = {
    2027: 'The latest mini auction in Goa: ten franchises topping up after the Nov 2026 retentions.',
    2025: 'The Jeddah mega auction: Pant, Iyer and Venkatesh past ₹23 Cr, with RTM cards and the final raise.',
    2024: 'Dubai, Dec 2023: Starc and Cummins break the ₹20 Cr barrier in a two-hour frenzy.',
    2023: 'Kochi, Dec 2022: Sam Curran, Green and Stokes headline the year the Impact Player arrived.',
    2022: 'The ten-team reset in Bengaluru: Gujarat Titans and Lucknow Super Giants build from scratch.',
    2018: 'The mega auction CSK and RR came back for: Stokes, Unadkat and RTM cards in play.',
    2014: 'Yuvraj at ₹14 Cr and Karthik at ₹12.5 Cr: eight teams rebuild with RTM for the first time.',
  };
  const out = [];
  for (const y of [2014, 2018, 2022, 2023, 2024, 2025, 2027]) {
    const dir = join(OUT, String(y));
    const season = JSON.parse(readFileSync(join(dir, 'season.json'), 'utf8'));
    const teams = JSON.parse(readFileSync(join(dir, 'teams.json'), 'utf8')) as TeamSeason[];
    const pool = JSON.parse(readFileSync(join(dir, 'pool.json'), 'utf8')) as PoolPlayer[];
    const results = JSON.parse(readFileSync(join(dir, 'results.json'), 'utf8')) as RealResult[];
    const sim = JSON.parse(readFileSync(join(dir, 'sim.json'), 'utf8'));
    out.push({
      season: y, type: season.type, auctionDate: season.auctionDate, venue: season.venue, teams: teams.map(t => ({ id: t.id, name: t.name, colors: t.colors })),
      pool: pool.length, sold: results.length, spendLakh: results.reduce((a, r) => a + r.priceLakh, 0),
      retained: teams.reduce((a, t) => a + t.retained.length, 0), rtm: !!season.rules.rtm, impactPlayer: !!sim.impactPlayer,
      soldOnly: pool.length === results.length, blurb: BLURB[y] ?? '',
    });
  }
  writeFileSync(join(OUT, 'index.json'), JSON.stringify(out, null, 2) + '\n');
}
if (unmatched.length) console.log(`\nNo Cricsheet record found for ${unmatched.length} notable players:\n  ${unmatched.join('\n  ')}`);
