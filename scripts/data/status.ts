// Capped or uncapped, where a season source doesn't say.
//
// Only the 2025, 2026 and 2027 lists we read carry the status. For the others the build guesses: every overseas
// player capped, an Indian by his base price or IPL record. That made internationals of 20-year-olds with no
// cap, whose rating then leaned on what capped players are worth. This table corrects the guesses:
//   2022        the official auction list (its C/U/A column; Associate internationals stay capped)
//   the others  Cricsheet's T20I, ODI and Test scorecards: a cap for a full member before the auction date
// Left as guessed: Afghans (no Afghan matches in Cricsheet), Associate internationals, and players whose
// scorecard name could be someone else's. Set codes go with the status (AL4 is capped all-rounders, UAL2
// uncapped ones), so a corrected player moves to the smallest set of his kind.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PoolPlayer, Role, SquadPlayer, Status, TeamSeason } from '../../src/engine/types';
import { nationFix } from './countries';
import { roleFix } from './roles';

export const STATUS_FIX: Record<number, { capped?: string[]; uncapped?: string[] }> = {
  2008: {
    uncapped: ['brett-geeves'],
  },
  2009: {
    uncapped: ['george-bailey'],
  },
  2011: {
    capped: ['alfonso-thomas', 'stephen-o-keefe'],
    uncapped: ['matthew-wade', 'davy-jacobs', 'james-pattinson', 'james-faulkner', 'mitchell-marsh', 'aaron-finch', 'george-bailey', 'nathan-rimmington', 'chris-lynn', 'rilee-rossouw', 'aiden-blizzard', 'michael-klinger', 'faf-du-plessis'],
  },
  2012: {
    capped: ['vvs-laxman'],
    uncapped: ['daniel-harris', 'ben-cutting', 'glenn-maxwell', 'kyle-abbott', 'richard-levi', 'kevon-cooper'],
  },
  2013: {
    uncapped: ['nathan-coulter-nile'],
  },
  2014: {
    capped: ['laxmi-ratan-shukla', 'parvinder-awana', 'jaydev-unadkat', 'cheteshwar-pujara', 'varun-aaron', 'mohammed-shami', 'praveen-kumar', 'abhimanyu-mithun'],
    uncapped: ['kevon-cooper', 'rajat-bhatia', 'debabrata-das', 'ben-dunk', 'manvinder-bisla', 'shahbaz-nadeem', 'karn-sharma', 'rilee-rossouw', 'shadab-jakati', 'mandeep-singh', 'dhawal-kulkarni', 'mithun-manhas', 'beuran-hendricks', 'unmukt-chand', 'manish-pandey'],
  },
  2015: {
    capped: ['laxmi-ratan-shukla', 'amit-mishra'],
    uncapped: ['aiden-blizzard', 'chidhambaram-muralidharen-gautam', 'marcus-stoinis', 'andrew-tye'],
  },
  2016: {
    capped: ['amit-mishra'],
    uncapped: ['aditya-tare', 'peter-handscomb', 'eklavya-dwivedi', 'shadab-jakati', 'rajat-bhatia', 'pawan-negi', 'adam-zampa', 'pradeep-sangwan', 'jaydev-shah', 'rajagopal-sathish', 'vikramjeet-malik', 'ishwar-pandey'],
  },
  2017: {
    uncapped: ['eklavya-dwivedi', 'aditya-tare', 'nathu-singh', 'mohammed-siraj'],
  },
  2018: {
    capped: ['jayant-yadav', 'kuldeep-yadav', 'shardul-thakur', 'mohammed-siraj', 'barinder-sran'],
    uncapped: ['syed-mehdi-hasan', 'krunal-pandya', 'kshitiz-sharma', 'heinrich-klaasen', 'bipul-sharma', 'aditya-tare', 'shahbaz-nadeem', 'manan-vohra', 'suryakumar-yadav', 'cameron-delport', 'deepak-hooda', 'd-arcy-short', 'harshal-patel', 'mayank-agarwal', 'pradeep-sangwan', 'jack-wildermuth', 'jofra-archer', 'ben-dwarshuis', 'junior-dala'],
  },
  2019: {
    uncapped: ['sherfane-rutherford', 'anrich-nortje'],
  },
  2020: {
    uncapped: ['josh-philippe', 'deepak-hooda', 'chris-green', 'varun-chakaravarthy'],
  },
  2021: {
    capped: ['jacques-snyman'],
    uncapped: ['noor-ahmad', 'josh-inglis', 'tim-david', 'jake-weatherald', 'finn-allen', 'jalaj-saxena', 'george-garton', 'aaron-hardie', 'marco-jansen', 'chris-green', 'riley-meredith', 'brendan-doggett', 'mark-steketee', 'nathan-mcandrew', 'ankit-rajpoot', 'ben-dwarshuis', 'gerald-coetzee', 'jon-russ-jaggesar', 'kevin-koththigoda', 'matt-kelly', 'jayden-seales', 'xavier-bartlett', 'tanveer-sangha', 'vijayakanth-viyaskanth', 'nathan-ellis', 'wesley-agar'],
  },
  2022: {
    uncapped: ['jalaj-saxena', 'noor-ahmad', 'tanveer-sangha', 'cam-fletcher', 'arun-karthik', 'kennar-lewis', 'sheldon-jackson', 'ryan-rickelton', 'harpreet-bhatia', 'rahul-tripathi', 'alex-ross', 'tom-kohler-cadmore', 'donovan-ferreira', 'jake-weatherald', 'laurie-evans', 'dewald-brevis', 'kamlesh-nagarkoti', 'shivam-mavi', 'shahrukh-khan', 'chris-green', 'benny-howell', 'rahul-tewatia', 'mahipal-lomror', 'tim-david', 'adithya-ashok', 'matt-kelly', 'izharulhuq-naveed', 'jon-russ-jaggesar', 'jacob-lintott', 'ben-dwarshuis', 'basil-thampi', 'aaron-hardie', 'rajvardhan-hangargekar', 'corbin-bosch', 'duan-jansen', 'shahbaz-ahmed', 'aidan-cahill', 'riyan-parag', 'beyers-swanepoel', 'liam-guthrie', 'matheesha-pathirana', 'nandre-burger', 'lance-morris', 'khwezi-gumede', 'liam-hatcher', 'kevin-koththigoda', 'nivethan-radhakrishnan', 'henry-shipley', 'johan-van-dyk', 'dunith-wellalage', 'jason-sangha', 'mark-deyal', 'gerald-coetzee', 'hayden-kerr', 'ottneil-baartman', 'nuwan-thushara', 'ryan-john', 'nyeem-young', 'shafiqullah-ghafari', 'nathan-mcandrew', 'migael-pretorius', 'matthew-short', 'tom-rogers'],
  },
  2023: {
    uncapped: ['christopher-benjamin', 'connor-esterhuizen', 'donovan-ferreira', 'matthew-breetzke', 'jordan-hermann', 'apoorv-wankhade', 'will-smeed', 'hayden-kerr', 'duan-jansen', 'evan-jones', 'jack-prestwidge', 'james-fuller', 'benny-howell', 'corbin-bosch', 'jordan-thompson', 'lance-morris', 'thomas-helm', 'shivam-mavi', 'nathan-mcandrew', 'matthew-forde', 'prenelan-subrayen', 'nandre-burger', 'gerald-coetzee', 'km-asif', 'mckenny-clarke', 'aniket-choudhary', 'peter-hatzoglou', 'ottneil-baartman', 'ramon-simmonds'],
  },
  2024: {
    uncapped: ['tom-kohler-cadmore', 'william-salzmann', 'lance-morris', 'shahrukh-khan', 'jake-fraser-mcgurk', 'jalaj-saxena', 'corbin-bosch', 'benny-howell', 'duan-jansen', 'midhun-sudhesan', 'prenelan-subrayen', 'kamlesh-nagarkoti', 'basil-thampi', 'lalit-yadav-2', 'ottneil-baartman', 'chris-wood', 'kwena-maphaka', 'shamar-joseph'],
  },
};

/**
 * The same for last season's squads (squads.json), whose statuses build-squads.ts otherwise guesses from salaries and
 * the next auction's list: that made Sachin Tendulkar uncapped in 2009. From Cricsheet's scorecards (any international
 * for a full member before the auction date). Two caps are older than Cricsheet's coverage: Sunil Joshi (Tests and ODIs
 * 1996-2001) and Pankaj Dharmani (one ODI, 23 Oct 1996), both from their Wikipedia and ESPNcricinfo pages.
 * Afghans and Associate internationals stay capped, as in the lists. From 2025 an Indian who hasn't played for India in
 * the five calendar years before the season is uncapped again (ESPNcricinfo, "IPL mega auction: Six retentions, RTM
 * back, Impact Player to stay", 28 Sep 2024): the rule gives every Indian in the official 2025-2027 lists the status
 * he has there. A 2025 retention went by caps won before 31 October 2024.
 * Three more caps are not in Cricsheet, each from the debut on the player's Wikipedia page: Laxmi Ratan Shukla (ODI v
 * Sri Lanka, 22 Mar 1999), Alfonso Thomas (T20I v Pakistan, 2 Feb 2007) and Matheesha Pathirana (T20I v Afghanistan,
 * 27 Aug 2022; Cricsheet has no Afghan matches). STATUS_FIX has them for the pools.
 */
export const SQUAD_STATUS: Record<number, { capped?: string[]; uncapped?: string[] }> = {
  2009: {
    capped: ['laxmi-ratan-shukla', 'sachin-tendulkar', 'virat-kohli', 'ashish-nehra', 'lakshmipathy-balaji', 'manpreet-gony', 'subramaniam-badrinath', 'pragyan-ojha', 'venugopal-rao', 'sanjay-bangar', 'amit-mishra', 'vrv-singh', 'aakash-chopra', 'praveen-kumar', 'sunil-joshi', 'pankaj-dharmani'],
    uncapped: ['dirk-nannes', 'moises-henriques', 'graham-napier', 'ryan-mclaren', 'dominic-thornely', 'dillon-du-preez'],
  },
  2010: {
    capped: ['laxmi-ratan-shukla', 'sachin-tendulkar', 'virat-kohli', 'ravindra-jadeja', 'ashish-nehra', 'lakshmipathy-balaji', 'manpreet-gony', 'subramaniam-badrinath', 'pragyan-ojha', 'venugopal-rao', 'amit-mishra', 'vrv-singh', 'aakash-chopra', 'praveen-kumar', 'murali-vijay', 'sudeep-tyagi', 'ashok-dinda', 'abhishek-nayar'],
    uncapped: ['george-bailey', 'graham-napier', 'dillon-du-preez'],
  },
  2011: {
    capped: ['laxmi-ratan-shukla', 'vrv-singh'],
    uncapped: ['george-bailey'],
  },
  2012: {
    capped: ['laxmi-ratan-shukla', 'alfonso-thomas', 'varun-aaron', 'rahul-sharma', 'ajinkya-rahane', 'nuwan-pradeep'],
    uncapped: ['chris-lynn', 'unmukt-chand', 'nathan-rimmington', 'davy-jacobs', 'aiden-blizzard', 'rilee-rossouw'],
  },
  2013: {
    capped: ['laxmi-ratan-shukla', 'alfonso-thomas', 'varun-aaron', 'parvinder-awana', 'bhuvneshwar-kumar', 'rahul-sharma', 'ajinkya-rahane', 'abhinav-mukund'],
    uncapped: ['unmukt-chand', 'davy-jacobs', 'aiden-blizzard', 'kevon-cooper', 'rilee-rossouw', 'daniel-harris'],
  },
  2014: {
    capped: ['laxmi-ratan-shukla', 'praveen-kumar', 'parvinder-awana', 'ambati-rayudu', 'cheteshwar-pujara', 'jaydev-unadkat', 'abhimanyu-mithun', 'abhinav-mukund'],
    uncapped: ['shahbaz-nadeem', 'unmukt-chand', 'debabrata-das', 'manvinder-bisla', 'rajat-bhatia', 'mandeep-singh', 'dhawal-kulkarni', 'kevon-cooper', 'karn-sharma'],
  },
  2015: {
    capped: ['laxmi-ratan-shukla', 'kedar-jadhav', 'mohammed-shami', 'axar-patel', 'cheteshwar-pujara', 'parvinder-awana', 'amit-mishra', 'varun-aaron', 'kl-rahul', 'parvez-rasool'],
    uncapped: ['mithun-manhas', 'shahbaz-nadeem', 'manish-pandey', 'manvinder-bisla', 'debabrata-das', 'manan-vohra', 'mandeep-singh', 'unmukt-chand', 'chidhambaram-muralidharen-gautam', 'sanju-samson', 'rajat-bhatia', 'kevon-cooper', 'shadab-jakati'],
  },
  2016: {
    capped: ['laxmi-ratan-shukla', 'amit-mishra', 'kedar-jadhav', 'rishi-dhawan', 'gurkeerat-singh-mann', 'sandeep-sharma', 'axar-patel', 'jasprit-bumrah', 'hardik-pandya', 'varun-aaron', 'kl-rahul', 'parvez-rasool', 'sreenath-aravind'],
    uncapped: ['shahbaz-nadeem', 'chidhambaram-muralidharen-gautam', 'manan-vohra', 'unmukt-chand', 'aditya-tare', 'aiden-blizzard', 'mandeep-singh', 'manvinder-bisla'],
  },
  2017: {
    capped: ['mohammed-shami', 'karun-nair', 'rishabh-pant', 'amit-mishra', 'jayant-yadav', 'gurkeerat-singh-mann', 'sandeep-sharma', 'axar-patel', 'jasprit-bumrah', 'hardik-pandya', 'kedar-jadhav', 'kl-rahul', 'sreenath-aravind', 'yuzvendra-chahal', 'parvez-rasool'],
    uncapped: ['shahbaz-nadeem', 'pradeep-sangwan', 'shadab-jakati', 'eklavya-dwivedi', 'jaydev-shah', 'rajagopal-sathish', 'manan-vohra', 'nathu-singh', 'unmukt-chand', 'rajat-bhatia', 'ishwar-pandey', 'vikramjeet-malik', 'aditya-tare'],
  },
  2018: {
    capped: ['jayant-yadav', 'kuldeep-yadav', 'barinder-sran', 'sreenath-aravind', 'mohammed-siraj'],
    uncapped: ['ishwar-pandey', 'eklavya-dwivedi', 'shahbaz-nadeem', 'aditya-tare', 'suryakumar-yadav', 'manan-vohra', 'krunal-pandya', 'rajat-bhatia', 'harshal-patel', 'deepak-hooda', 'bipul-sharma'],
  },
  2019: {
    capped: ['shardul-thakur', 'deepak-chahar', 'prithvi-shaw', 'jayant-yadav', 'vijay-shankar', 'kuldeep-yadav', 'mohammed-siraj', 'siddarth-kaul', 'khaleel-ahmed'],
    uncapped: ['kshitiz-sharma', 'harshal-patel', 'shahbaz-nadeem', 'cameron-delport', 'mayank-agarwal', 'ben-dwarshuis', 'suryakumar-yadav', 'aditya-tare', 'pradeep-sangwan', 'jofra-archer', 'deepak-hooda', 'bipul-sharma', 'syed-mehdi-hasan'],
  },
  2020: {
    capped: ['shardul-thakur', 'deepak-chahar', 'mayank-markande', 'prithvi-shaw', 'jayant-yadav', 'kuldeep-yadav', 'shubman-gill', 'rahul-chahar', 'shivam-dube', 'navdeep-saini', 'mohammed-siraj', 'siddarth-kaul', 'vijay-shankar', 'khaleel-ahmed'],
    uncapped: ['harshal-patel', 'varun-chakaravarthy', 'suryakumar-yadav', 'aditya-tare', 'deepak-hooda'],
  },
  2021: {
    capped: ['shardul-thakur', 'deepak-chahar', 'prithvi-shaw', 'mayank-markande', 'kuldeep-yadav', 'shubman-gill', 'rahul-chahar', 'jayant-yadav', 'navdeep-saini', 'mohammed-siraj', 'siddarth-kaul', 'vijay-shankar', 'khaleel-ahmed', 't-natarajan'],
    uncapped: ['harshal-patel', 'varun-chakaravarthy', 'chris-green', 'deepak-hooda', 'ishan-kishan', 'suryakumar-yadav', 'aditya-tare', 'ankit-rajpoot', 'josh-philippe'],
  },
  2022: {
    capped: ['shubman-gill'],
    uncapped: ['kamlesh-nagarkoti', 'shivam-mavi', 'rahul-tripathi', 'sheldon-jackson', 'shahrukh-khan', 'jalaj-saxena', 'rahul-tewatia', 'mahipal-lomror', 'riyan-parag', 'shahbaz-ahmed', 'basil-thampi'],
  },
  2023: {
    capped: ['matheesha-pathirana', 'venkatesh-iyer', 'avesh-khan', 'ravi-bishnoi', 'arshdeep-singh', 'kuldeep-sen', 'umran-malik'],
    uncapped: ['rajvardhan-hangargekar', 'km-asif', 'kamlesh-nagarkoti', 'rahul-tewatia', 'shivam-mavi', 'dewald-brevis', 'shahrukh-khan', 'benny-howell', 'riyan-parag', 'mahipal-lomror', 'rahul-tripathi'],
  },
  2024: {
    capped: ['mukesh-kumar', 'sai-kishore', 'sai-sudharsan', 'rinku-singh', 'ravi-bishnoi', 'avesh-khan', 'tilak-varma', 'arshdeep-singh', 'jitesh-sharma', 'yashasvi-jaiswal', 'kuldeep-sen', 'umran-malik'],
    uncapped: ['rajvardhan-hangargekar', 'kamlesh-nagarkoti', 'rahul-tewatia', 'duan-jansen', 'shahrukh-khan', 'riyan-parag', 'mahipal-lomror'],
  },
  2025: {
    capped: ['nitish-kumar-reddy'], // debut 6 Oct 2024, before the 31 October deadline; Harshit Rana's and Ramandeep Singh's came after it
    uncapped: ['amit-mishra'],
  },
  2026: {
    capped: ['anshul-kamboj', 'nitish-rana', 'karun-nair', 'ishant-sharma', 'ramandeep-singh'],
    uncapped: ['ms-dhoni', 'rahul-tewatia', 'sandeep-sharma'],
  },
  2027: {
    capped: ['anshul-kamboj', 'auqib-nabi', 'gurnoor-brar', 'ashok-sharma', 'manav-suthar', 'ramandeep-singh', 'prince-yadav', 'naman-dhir', 'yash-thakur', 'suryansh-shedge', 'vaibhav-suryavanshi'],
    uncapped: ['ms-dhoni', 'rahul-chahar', 'prithvi-shaw', 't-natarajan', 'rahul-tewatia', 'manish-pandey', 'sandeep-sharma', 'krunal-pandya'],
  },
};

const ROLE_NOTE = 'Roles missing or wrong in our sources were corrected from how much the player bats and bowls in T20s (Cricsheet) or his Wikipedia page (scripts/data/roles.ts).';
const SQUAD_NOTE = 'Capped status in last season’s squads was checked against international scorecards from before the auction (Cricsheet; Wikipedia for caps before 2001).';
const FIVE_YEARS = ' An Indian with no international in the five calendar years before the season counts as uncapped again.';
/** build-squads.ts notes how many statuses it guessed; once the squads are checked that no longer holds. */
function dropGuessNote(outDir: string, y: number): void {
  const file = join(outDir, String(y), 'season.json'), s = load<{ sources: { notes: string[] } }>(file);
  const notes = s.sources.notes.filter(n => n !== SQUAD_NOTE || y < 2025).flatMap(n => {
    const kept = n.replace(/(; )?\d+ capped\/uncapped statuses are guessed from salary\.$/, (_, more) => (more ? '.' : ''));
    return kept === 'Retention round gaps: ' ? [] : [kept];
  });
  if (notes.join('\n') === s.sources.notes.join('\n')) return;
  s.sources.notes = notes;
  writeFileSync(file, JSON.stringify(s, null, 2) + '\n');
}

/** A player whose status or role changed goes to the end of the smallest set of his kind. Returns the pool in its new order. */
function reset(pool: PoolPlayer[], p: PoolPlayer, kind = { WK: 'WK', BAT: 'BA', AR: 'AL', PACE: 'FA', SPIN: 'SP' }[p.role]): PoolPlayer[] {
  const rest = pool.filter(q => q !== p);
  const smallest = (code: string) => {
    const sizes = new Map<string, number>();
    for (const q of rest) if (q.set.replace(/\d+$/, '') === code) sizes.set(q.set, (sizes.get(q.set) ?? 0) + 1);
    return [...sizes].sort((a, b) => a[1] - b[1])[0]?.[0];
  };
  const u = p.status === 'uncapped' ? 'U' : '';
  // most seasons have no spin set: spinners go under the hammer with the fast bowlers
  const set = smallest(u + kind) ?? (kind === 'SP' ? smallest(`${u}FA`) : undefined);
  p.set = set ?? `${u}${kind}1`;
  rest.splice(set ? rest.map(q => q.set).lastIndexOf(set) + 1 : rest.length, 0, p);
  return rest;
}

/** Moves players whose set says capped when they aren't, or the reverse: a nation filled in later changes the status. Lists from 2025 have the real sets. */
export function fixSets(outDir: string, seasons: number[]): string[] {
  const log: string[] = [];
  for (const y of seasons.filter(s => s < 2025)) {
    const file = join(outDir, String(y), 'pool.json');
    let pool = load<PoolPlayer[]>(file);
    const off = pool.filter(p => !/^M\d/.test(p.set) && p.set.startsWith('U') !== (p.status === 'uncapped'));
    if (!off.length) continue;
    for (const p of off) pool = reset(pool, p, p.set.replace(/^U|\d+$/g, ''));
    pool.forEach((p, i) => { p.lot = i + 1; });
    writeFileSync(file, JSON.stringify(pool, null, 2) + '\n');
    log.push(`${y}: ${off.length} moved to the right set`);
  }
  return log;
}

const load = <T,>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T;
function note(outDir: string, y: number, text: string) {
  const file = join(outDir, String(y), 'season.json'), s = load<{ sources: { notes: string[] } }>(file);
  if (!s.sources.notes.includes(text)) { s.sources.notes.push(text); writeFileSync(file, JSON.stringify(s, null, 2) + '\n'); }
}

/** Applies roles.ts to pools and retained squads in place. */
export function fixRoles(outDir: string, seasons: number[]): string[] {
  const log: string[] = [];
  for (const y of seasons) {
    const poolFile = join(outDir, String(y), 'pool.json'), teamFile = join(outDir, String(y), 'teams.json');
    let pool = load<PoolPlayer[]>(poolFile);
    const teams = load<TeamSeason[]>(teamFile), off = (p: { id: string; role: Role }) => { const r = roleFix(p.id, y); return !!r && r !== p.role; };
    const inPool = pool.filter(off), kept = teams.flatMap(t => t.retained).filter(off);
    for (const p of inPool) { p.role = roleFix(p.id, y)!; if (!/^M\d/.test(p.set)) pool = reset(pool, p); }
    for (const p of kept) p.role = roleFix(p.id, y)!;
    if (inPool.length) { pool.forEach((p, i) => { p.lot = i + 1; }); writeFileSync(poolFile, JSON.stringify(pool, null, 2) + '\n'); }
    if (kept.length) writeFileSync(teamFile, JSON.stringify(teams, null, 2) + '\n');
    if (!inPool.length && !kept.length) continue;
    note(outDir, y, ROLE_NOTE);
    log.push(`${y}: ${inPool.length + kept.length} roles corrected`);
  }
  return log;
}

/** Applies SQUAD_STATUS, roles.ts and the nations of countries.ts to squads.json in place. Then run `npm run data:ratings`. */
export function fixSquads(outDir: string, seasons: number[]): string[] {
  const log: string[] = [];
  for (const y of seasons) {
    const file = join(outDir, String(y), 'squads.json'), squads = load<{ teams: Record<string, { players: SquadPlayer[] }> }>(file);
    let n = 0;
    for (const p of Object.values(squads.teams).flatMap(t => t.players)) {
      const nation = nationFix(p.id, y)?.country;
      const want = {
        status: SQUAD_STATUS[y]?.capped?.includes(p.id) ? 'capped' as const : SQUAD_STATUS[y]?.uncapped?.includes(p.id) ? 'uncapped' as const : p.status,
        role: roleFix(p.id, y) ?? p.role, ...(nation ? { country: nation, overseas: nation !== 'India' } : {}),
      };
      if (Object.entries(want).some(([k, v]) => p[k as keyof SquadPlayer] !== v)) { Object.assign(p, want); n++; }
    }
    if (SQUAD_STATUS[y]) {
      dropGuessNote(outDir, y);
      note(outDir, y, SQUAD_NOTE + (y >= 2025 ? FIVE_YEARS : ''));
    }
    if (!n) continue;
    writeFileSync(file, JSON.stringify(squads, null, 1) + '\n');
    log.push(`${y}: ${n} squad players corrected`);
  }
  return log;
}

const NOTE = 'Guessed capped/uncapped statuses were then corrected from the official 2022 list (2022) or from Cricsheet scorecards of matches before the auction; Afghan and Associate players are left as guessed.';

/** Applies STATUS_FIX to the built seasons in place: status, set and lot numbers. Then run `npm run data:ratings`, because standing is part of a rating. */
export function fixStatuses(outDir: string, seasons: number[]): string[] {
  const log: string[] = [];
  for (const y of seasons) {
    const fix = STATUS_FIX[y];
    if (!fix) continue;
    const file = join(outDir, String(y), 'pool.json');
    let pool = JSON.parse(readFileSync(file, 'utf8')) as PoolPlayer[];
    const want = new Map<string, Status>([...(fix.capped ?? []).map(id => [id, 'capped'] as const), ...(fix.uncapped ?? []).map(id => [id, 'uncapped'] as const)]);
    const wrong = pool.filter(p => want.has(p.id) && p.status !== want.get(p.id));
    for (const p of wrong) {
      p.status = want.get(p.id)!;
      pool = reset(pool, p, /^M\d/.test(p.set) ? undefined : p.set.replace(/^U|\d+$/g, ''));
    }
    if (!wrong.length) continue;
    pool.forEach((p, i) => { p.lot = i + 1; });
    writeFileSync(file, JSON.stringify(pool, null, 2) + '\n');
    const meta = join(outDir, String(y), 'season.json'), season = JSON.parse(readFileSync(meta, 'utf8')) as { sources: { notes: string[] } };
    if (!season.sources.notes.includes(NOTE)) { season.sources.notes.push(NOTE); writeFileSync(meta, JSON.stringify(season, null, 2) + '\n'); }
    log.push(`${y}: ${wrong.length} statuses corrected`);
  }
  return log;
}
