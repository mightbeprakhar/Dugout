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
import { WRONG_NATION } from './countries';

export const STATUS_FIX: Record<number, { capped?: string[]; uncapped?: string[] }> = {
  2008: {
    uncapped: ['brett-geeves'],
  },
  2009: {
    uncapped: ['george-bailey'],
  },
  2011: {
    uncapped: ['matthew-wade', 'davy-jacobs', 'james-pattinson', 'james-faulkner', 'mitchell-marsh', 'aaron-finch', 'alfonso-thomas', 'george-bailey', 'nathan-rimmington', 'chris-lynn', 'rilee-rossouw', 'aiden-blizzard', 'michael-klinger', 'faf-du-plessis'],
  },
  2012: {
    capped: ['vvs-laxman'],
    uncapped: ['daniel-harris', 'ben-cutting', 'glenn-maxwell', 'kyle-abbott', 'richard-levi', 'kevon-cooper'],
  },
  2013: {
    uncapped: ['nathan-coulter-nile'],
  },
  2014: {
    capped: ['parvinder-awana', 'jaydev-unadkat', 'cheteshwar-pujara', 'varun-aaron', 'mohammed-shami', 'praveen-kumar', 'abhimanyu-mithun'],
    uncapped: ['kevon-cooper', 'rajat-bhatia', 'debabrata-das', 'ben-dunk', 'manvinder-bisla', 'shahbaz-nadeem', 'karn-sharma', 'rilee-rossouw', 'laxmi-ratan-shukla', 'shadab-jakati', 'mandeep-singh', 'dhawal-kulkarni', 'mithun-manhas', 'beuran-hendricks', 'unmukt-chand', 'manish-pandey'],
  },
  2015: {
    capped: ['amit-mishra'],
    uncapped: ['aiden-blizzard', 'chidhambaram-muralidharen-gautam', 'marcus-stoinis', 'laxmi-ratan-shukla', 'andrew-tye'],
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
    uncapped: ['krunal-pandya', 'kshitiz-sharma', 'heinrich-klaasen', 'bipul-sharma', 'aditya-tare', 'shahbaz-nadeem', 'manan-vohra', 'suryakumar-yadav', 'cameron-delport', 'deepak-hooda', 'd-arcy-short', 'harshal-patel', 'mayank-agarwal', 'pradeep-sangwan', 'jack-wildermuth', 'jofra-archer', 'ben-dwarshuis', 'junior-dala'],
  },
  2019: {
    uncapped: ['sherfane-rutherford', 'anrich-nortje'],
  },
  2020: {
    uncapped: ['josh-philippe', 'deepak-hooda', 'chris-green', 'varun-chakaravarthy'],
  },
  2021: {
    uncapped: ['josh-inglis', 'tim-david', 'jake-weatherald', 'finn-allen', 'jalaj-saxena', 'george-garton', 'aaron-hardie', 'marco-jansen', 'chris-green', 'riley-meredith', 'brendan-doggett', 'mark-steketee', 'nathan-mcandrew', 'ankit-rajpoot', 'ben-dwarshuis', 'gerald-coetzee', 'jon-russ-jaggesar', 'kevin-koththigoda', 'matt-kelly', 'jayden-seales', 'xavier-bartlett', 'tanveer-sangha', 'vijayakanth-viyaskanth', 'nathan-ellis', 'wesley-agar'],
  },
  2022: {
    uncapped: ['jalaj-saxena', 'noor-ahmad', 'tanveer-sangha', 'cam-fletcher', 'arun-karthik', 'kennar-lewis', 'sheldon-jackson', 'carlos-brathe', 'ryan-rickelton', 'harpreet-bhatia', 'rahul-tripathi', 'alex-ross', 'tom-kohler-cadmore', 'donovan-ferreira', 'jake-weatherald', 'laurie-evans', 'dewald-brevis', 'kamlesh-nagarkoti', 'shivam-mavi', 'shahrukh-khan', 'chris-green', 'benny-howell', 'rahul-tewatia', 'mahipal-lomror', 'tim-david', 'adithya-ashok', 'matt-kelly', 'izharulhuq-naveed', 'jon-russ-jaggesar', 'jacob-lintott', 'ben-dwarshuis', 'basil-thampi', 'aaron-hardie', 'rajvardhan-hangargekar', 'corbin-bosch', 'duan-jansen', 'shahbaz-ahmed', 'aidan-cahill', 'riyan-parag', 'beyers-swanepoel', 'liam-guthrie', 'matheesha-pathirana', 'nandre-burger', 'lance-morris', 'khwezi-gumede', 'liam-hatcher', 'kevin-koththigoda', 'nivethan-radhakrishnan', 'henry-shipley', 'johan-van-dyk', 'dunith-wellalage', 'jason-sangha', 'mark-deyal', 'gerald-coetzee', 'hayden-kerr', 'ottneil-baartman', 'nuwan-thushara', 'ryan-john', 'nyeem-young', 'shafiqullah-ghafari', 'nathan-mcandrew', 'migael-pretorius', 'matthew-short', 'tom-rogers'],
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
 * Checked for 2009 and 2010 only; later squads still hold guesses.
 */
export const SQUAD_STATUS: Record<number, { capped?: string[]; uncapped?: string[] }> = {
  2009: {
    capped: ['sachin-tendulkar', 'virat-kohli', 'ashish-nehra', 'lakshmipathy-balaji', 'manpreet-gony', 'subramaniam-badrinath', 'pragyan-ojha', 'venugopal-rao', 'sanjay-bangar', 'amit-mishra', 'vrv-singh', 'aakash-chopra', 'praveen-kumar', 'sunil-joshi', 'pankaj-dharmani'],
    uncapped: ['dirk-nannes', 'moises-henriques', 'graham-napier', 'ryan-mclaren', 'dominic-thornely', 'dillon-du-preez'],
  },
  2010: {
    capped: ['sachin-tendulkar', 'virat-kohli', 'ravindra-jadeja', 'ashish-nehra', 'lakshmipathy-balaji', 'manpreet-gony', 'subramaniam-badrinath', 'pragyan-ojha', 'venugopal-rao', 'amit-mishra', 'vrv-singh', 'aakash-chopra', 'praveen-kumar', 'murali-vijay', 'sudeep-tyagi', 'ashok-dinda', 'abhishek-nayar'],
    uncapped: ['george-bailey', 'graham-napier', 'dillon-du-preez'],
  },
};

/**
 * Roles our sources leave out or get wrong up to 2010, where a player with no role became a batter. "bf" and "bb": balls
 * faced and bowled a match over his whole T20 career (Cricsheet).
 */
const ROLE_FIX_UNTIL = 2010;
const ROLES: Record<string, { role: Role; why: string }> = {
  'jerome-taylor': { role: 'PACE', why: 'bb 21; fast bowler in the 2011 list' },
  'ankeet-chavan': { role: 'SPIN', why: 'bb 19, bf 1; spinner in the 2012 and 2013 squads' },
  'swapnil-singh': { role: 'AR', why: 'bb 17, bf 9; all-rounder in the 2025 list' },
  'mohammad-kaif': { role: 'BAT', why: 'never bowled in 29 matches' },
  'swapnil-asnodkar': { role: 'BAT', why: 'never bowled in 30 matches' },
  'jaydev-shah': { role: 'BAT', why: 'never bowled; bf 17' },
  'niraj-patel': { role: 'BAT', why: 'never bowled; bf 13' },
  'sachin-rana': { role: 'AR', why: 'listed as a fast bowler: bf 7, bb 2' },
  'suresh-kumar': { role: 'AR', why: 'off-spinning all-rounder (en.wikipedia.org/wiki/Selvam_Suresh_Kumar); listed as a keeper, bb 8' },
  'ajitesh-argal': { role: 'PACE', why: 'right-arm medium (en.wikipedia.org/wiki/Ajitesh_Argal)' },
  'paidikalva-vijaykumar': { role: 'PACE', why: 'right-arm medium (en.wikipedia.org/wiki/Paidikalva_Vijaykumar)' },
  'sarvesh-kumar': { role: 'PACE', why: 'right-arm medium (en.wikipedia.org/wiki/Sarvesh_Kumar)' },
  'saurasish-lahiri': { role: 'SPIN', why: 'off-spinner (en.wikipedia.org/wiki/Saurasish_Lahiri)' },
};
export const roleFix = (id: string, season: number): Role | undefined => (season <= ROLE_FIX_UNTIL ? ROLES[id]?.role : undefined);

const ROLE_NOTE = 'Roles missing or wrong in our sources were corrected from how much the player bats and bowls in T20s (Cricsheet) or his Wikipedia page (scripts/data/status.ts).';
const SQUAD_NOTE = 'Capped status in last season’s squads was checked against international scorecards from before the auction (Cricsheet; Wikipedia for caps before 2001).';

/** A player whose status or role changed goes to the end of the smallest set of his kind. Returns the pool in its new order. */
function reset(pool: PoolPlayer[], p: PoolPlayer, kind = { WK: 'WK', BAT: 'BA', AR: 'AL', PACE: 'FA', SPIN: 'SP' }[p.role]): PoolPlayer[] {
  const code = (p.status === 'uncapped' ? 'U' : '') + kind;
  const rest = pool.filter(q => q !== p);
  const sizes = new Map<string, number>();
  for (const q of rest) if (q.set.replace(/\d+$/, '') === code) sizes.set(q.set, (sizes.get(q.set) ?? 0) + 1);
  const set = [...sizes].sort((a, b) => a[1] - b[1])[0]?.[0];
  p.set = set ?? `${code}1`;
  rest.splice(set ? rest.map(q => q.set).lastIndexOf(set) + 1 : rest.length, 0, p);
  return rest;
}

const load = <T,>(file: string) => JSON.parse(readFileSync(file, 'utf8')) as T;
function note(outDir: string, y: number, text: string) {
  const file = join(outDir, String(y), 'season.json'), s = load<{ sources: { notes: string[] } }>(file);
  if (!s.sources.notes.includes(text)) { s.sources.notes.push(text); writeFileSync(file, JSON.stringify(s, null, 2) + '\n'); }
}

/** Applies ROLES to pools and retained squads in place. */
export function fixRoles(outDir: string, seasons: number[]): string[] {
  const log: string[] = [];
  for (const y of seasons.filter(s => s <= ROLE_FIX_UNTIL)) {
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

/** Applies SQUAD_STATUS, ROLES and the nations of countries.ts to squads.json in place. Then run `npm run data:ratings`. */
export function fixSquads(outDir: string, seasons: number[]): string[] {
  const log: string[] = [];
  for (const y of seasons) {
    const file = join(outDir, String(y), 'squads.json'), squads = load<{ teams: Record<string, { players: SquadPlayer[] }> }>(file);
    let n = 0;
    for (const p of Object.values(squads.teams).flatMap(t => t.players)) {
      const nation = WRONG_NATION[p.id]?.country;
      const want = {
        status: SQUAD_STATUS[y]?.capped?.includes(p.id) ? 'capped' as const : SQUAD_STATUS[y]?.uncapped?.includes(p.id) ? 'uncapped' as const : p.status,
        role: roleFix(p.id, y) ?? p.role, ...(nation ? { country: nation, overseas: nation !== 'India' } : {}),
      };
      if (Object.entries(want).some(([k, v]) => p[k as keyof SquadPlayer] !== v)) { Object.assign(p, want); n++; }
    }
    if (!n) continue;
    writeFileSync(file, JSON.stringify(squads, null, 1) + '\n');
    if (SQUAD_STATUS[y]) note(outDir, y, SQUAD_NOTE);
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
