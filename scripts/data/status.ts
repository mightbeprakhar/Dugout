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
//
// CAPS holds the players whose status has to be known in seasons where they were in no auction (last season's
// squads, build-squads.ts), or whose cap Cricsheet's scorecards miss: they start in December 2001 and have gaps.
// It gives the date of the first cap, so one entry is right for every season, and it beats STATUS_FIX.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PoolPlayer, Role, SquadPlayer, Status } from '../../src/engine/types';
import { nationFix } from './countries';

export const STATUS_FIX: Record<number, { capped?: string[]; uncapped?: string[] }> = {
  2008: {
    uncapped: ['brett-geeves'],
  },
  2009: {
    uncapped: ['george-bailey'],
  },
  2011: {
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
    capped: ['parvinder-awana', 'jaydev-unadkat', 'cheteshwar-pujara', 'varun-aaron', 'mohammed-shami', 'praveen-kumar', 'abhimanyu-mithun'],
    uncapped: ['kevon-cooper', 'rajat-bhatia', 'debabrata-das', 'ben-dunk', 'manvinder-bisla', 'shahbaz-nadeem', 'karn-sharma', 'rilee-rossouw', 'shadab-jakati', 'mandeep-singh', 'dhawal-kulkarni', 'mithun-manhas', 'beuran-hendricks', 'unmukt-chand', 'manish-pandey'],
  },
  2015: {
    capped: ['amit-mishra'],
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

const WIKI = (page: string) => `en.wikipedia.org/wiki/${page}`;

/**
 * First match (Test, ODI or T20I) for a full member, with its source; `first: null` for a player who never had
 * one. Wikipedia dates are the debut dates in the article's infobox, checked against Cricsheet's scorecards where
 * those have the match.
 */
export const CAPS: Record<string, { first: string | null; source: string }> = {
  // squads.json guessed these from last season's salary, which made cheap internationals uncapped
  'sachin-tendulkar': { first: '1989-11-15', source: WIKI('Sachin_Tendulkar') + ' (Test v Pakistan)' },
  'sunil-joshi': { first: '1996-06-06', source: WIKI('Sunil_Joshi') + ' (Test v England)' },
  'pankaj-dharmani': { first: '1996-10-23', source: WIKI('Pankaj_Dharmani') + ' (only ODI, v South Africa)' },
  'ashish-nehra': { first: '1999-02-24', source: WIKI('Ashish_Nehra') + ' (Test v Sri Lanka)' },
  'laxmi-ratan-shukla': { first: '1999-03-22', source: WIKI('Laxmi_Ratan_Shukla') + ' (ODI v Sri Lanka)' },
  'sanjay-bangar': { first: '2001-12-03', source: WIKI('Sanjay_Bangar') + ' (Test v England)' },
  'lakshmipathy-balaji': { first: '2002-11-18', source: WIKI('Lakshmipathy_Balaji') + ' (ODI v West Indies)' },
  'amit-mishra': { first: '2003-04-13', source: WIKI('Amit_Mishra') + ' (ODI v South Africa)' },
  'aakash-chopra': { first: '2003-10-08', source: WIKI('Aakash_Chopra') + ' (Test v New Zealand)' },
  'venugopal-rao': { first: '2005-07-31', source: 'cricsheet.org ODI scorecards (v West Indies, the first there)' },
  'vrv-singh': { first: '2006-04-12', source: WIKI('V._R._V._Singh') + ' (ODI v England)' },
  'praveen-kumar': { first: '2007-11-18', source: 'cricsheet.org ODI scorecards (v Pakistan)' },
  'manpreet-gony': { first: '2008-06-25', source: WIKI('Manpreet_Gony') + ' (ODI v Hong Kong)' },
  'pragyan-ojha': { first: '2008-06-28', source: WIKI('Pragyan_Ojha') + ' (ODI v Bangladesh)' },
  'virat-kohli': { first: '2008-08-18', source: WIKI('Virat_Kohli') + ' (ODI v Sri Lanka)' },
  'subramaniam-badrinath': { first: '2008-08-20', source: WIKI('Subramaniam_Badrinath') + ' (ODI v Sri Lanka)' },
  'murali-vijay': { first: '2008-11-06', source: WIKI('Murali_Vijay') + ' (Test v Australia)' },
  'ravindra-jadeja': { first: '2009-02-08', source: WIKI('Ravindra_Jadeja') + ' (ODI v Sri Lanka)' },
  'abhishek-nayar': { first: '2009-07-03', source: WIKI('Abhishek_Nayar') + ' (ODI v West Indies)' },
  'ashok-dinda': { first: '2009-12-09', source: WIKI('Ashok_Dinda') + ' (T20I v Sri Lanka)' },
  'sudeep-tyagi': { first: '2009-12-12', source: WIKI('Sudeep_Tyagi') + ' (T20I v Sri Lanka)' },
  'james-pattinson': { first: '2011-04-13', source: WIKI('James_Pattinson') + ' (ODI v Bangladesh)' },
  'abhinav-mukund': { first: '2011-06-20', source: WIKI('Abhinav_Mukund') + ' (Test v West Indies)' },
  'ajinkya-rahane': { first: '2011-08-31', source: WIKI('Ajinkya_Rahane') + ' (T20I v England)' },
  'nuwan-pradeep': { first: '2011-10-18', source: WIKI('Nuwan_Pradeep') + ' (Test v Pakistan)' },
  'varun-aaron': { first: '2011-10-23', source: WIKI('Varun_Aaron') + ' (ODI v England)' },
  'rahul-sharma': { first: '2011-12-08', source: WIKI('Rahul_Sharma_(cricketer,_born_1986)') + ' (ODI v West Indies)' },
  'parvinder-awana': { first: '2012-12-20', source: WIKI('Parvinder_Awana') + ' (T20I v England)' },
  'bhuvneshwar-kumar': { first: '2012-12-25', source: WIKI('Bhuvneshwar_Kumar') + ' (T20I v Pakistan)' },
  // squads of 2014-2024: a later cap was missed when his last auction list had him uncapped, or guessed too early from his pay
  'ambati-rayudu': { first: '2013-07-24', source: WIKI('Ambati_Rayudu') + ' (ODI v Zimbabwe)' },
  'axar-patel': { first: '2014-06-15', source: WIKI('Axar_Patel') + ' (ODI v Bangladesh)' },
  'parvez-rasool': { first: '2014-06-15', source: WIKI('Parvez_Rasool') + ' (ODI v Bangladesh)' },
  'dhawal-kulkarni': { first: '2014-09-02', source: WIKI('Dhawal_Kulkarni') + ' (ODI v England)' },
  'karn-sharma': { first: '2014-09-07', source: WIKI('Karn_Sharma') + ' (T20I v England)' },
  'kedar-jadhav': { first: '2014-11-16', source: WIKI('Kedar_Jadhav') + ' (ODI v Sri Lanka)' },
  'kl-rahul': { first: '2014-12-26', source: WIKI('KL_Rahul') + ' (Test v Australia)' },
  'manish-pandey': { first: '2015-07-14', source: WIKI('Manish_Pandey') + ' (ODI v Zimbabwe)' },
  'sandeep-sharma': { first: '2015-07-17', source: WIKI('Sandeep_Sharma') + ' (T20I v Zimbabwe)' },
  'sanju-samson': { first: '2015-07-19', source: WIKI('Sanju_Samson') + ' (T20I v Zimbabwe)' },
  'sreenath-aravind': { first: '2015-10-02', source: WIKI('Sreenath_Aravind') + ' (T20I v South Africa)' },
  'gurkeerat-singh-mann': { first: '2016-01-17', source: WIKI('Gurkeerat_Singh') + ' (ODI v Australia)' },
  'rishi-dhawan': { first: '2016-01-17', source: WIKI('Rishi_Dhawan') + ' (ODI v Australia)' },
  'jasprit-bumrah': { first: '2016-01-23', source: WIKI('Jasprit_Bumrah') + ' (ODI v Australia)' },
  'hardik-pandya': { first: '2016-01-26', source: WIKI('Hardik_Pandya') + ' (T20I v Australia)' },
  'karun-nair': { first: '2016-06-11', source: WIKI('Karun_Nair') + ' (ODI v Zimbabwe)' },
  'yuzvendra-chahal': { first: '2016-06-11', source: WIKI('Yuzvendra_Chahal') + ' (ODI v Zimbabwe)' },
  'mandeep-singh': { first: '2016-06-18', source: WIKI('Mandeep_Singh') + ' (T20I v Zimbabwe)' },
  'jayant-yadav': { first: '2016-10-29', source: WIKI('Jayant_Yadav') + ' (ODI v New Zealand)' },
  'rishabh-pant': { first: '2017-02-01', source: WIKI('Rishabh_Pant') + ' (T20I v England)' },
  'vijay-shankar': { first: '2018-03-06', source: WIKI('Vijay_Shankar') + ' (T20I v Sri Lanka)' },
  'siddarth-kaul': { first: '2018-06-29', source: WIKI('Siddarth_Kaul') + ' (T20I v Ireland)' },
  'deepak-chahar': { first: '2018-07-08', source: WIKI('Deepak_Chahar') + ' (T20I v England)' },
  'khaleel-ahmed': { first: '2018-09-18', source: WIKI('Khaleel_Ahmed') + ' (ODI v Hong Kong)' },
  'prithvi-shaw': { first: '2018-10-04', source: WIKI('Prithvi_Shaw') + ' (Test v West Indies)' },
  'krunal-pandya': { first: '2018-11-04', source: WIKI('Krunal_Pandya') + ' (T20I v West Indies)' },
  'mayank-agarwal': { first: '2018-12-26', source: WIKI('Mayank_Agarwal') + ' (Test v Australia)' },
  'shubman-gill': { first: '2019-01-31', source: WIKI('Shubman_Gill') + ' (ODI v New Zealand)' },
  'mayank-markande': { first: '2019-02-24', source: WIKI('Mayank_Markande') + ' (T20I v Australia)' },
  'navdeep-saini': { first: '2019-08-03', source: WIKI('Navdeep_Saini') + ' (T20I v West Indies)' },
  'rahul-chahar': { first: '2019-08-06', source: WIKI('Rahul_Chahar') + ' (T20I v West Indies)' },
  'shahbaz-nadeem': { first: '2019-10-19', source: WIKI('Shahbaz_Nadeem') + ' (Test v South Africa)' },
  'shivam-dube': { first: '2019-11-03', source: WIKI('Shivam_Dube') + ' (T20I v Bangladesh)' },
  't-natarajan': { first: '2020-12-02', source: WIKI('T._Natarajan') + ' (ODI v Australia)' },
  'ishan-kishan': { first: '2021-03-14', source: WIKI('Ishan_Kishan') + ' (T20I v England)' },
  'varun-chakaravarthy': { first: '2021-07-25', source: WIKI('Varun_Chakravarthy') + ' (T20I v Sri Lanka)' },
  'venkatesh-iyer': { first: '2021-11-17', source: WIKI('Venkatesh_Iyer') + ' (T20I v New Zealand)' },
  'ravi-bishnoi': { first: '2022-02-16', source: WIKI('Ravi_Bishnoi') + ' (T20I v West Indies)' },
  'avesh-khan': { first: '2022-02-20', source: WIKI('Avesh_Khan') + ' (T20I v West Indies)' },
  'umran-malik': { first: '2022-06-26', source: WIKI('Umran_Malik') + ' (T20I v Ireland)' },
  'arshdeep-singh': { first: '2022-07-07', source: WIKI('Arshdeep_Singh') + ' (T20I v England)' },
  'shahbaz-ahmed': { first: '2022-10-09', source: WIKI('Shahbaz_Ahmed_(cricketer)') + ' (ODI v South Africa)' },
  'kuldeep-sen': { first: '2022-12-04', source: WIKI('Kuldeep_Sen') + ' (ODI v Bangladesh)' },
  'rahul-tripathi': { first: '2023-01-05', source: WIKI('Rahul_Tripathi') + ' (T20I v Sri Lanka)' },
  'yashasvi-jaiswal': { first: '2023-07-12', source: WIKI('Yashasvi_Jaiswal') + ' (Test v West Indies)' },
  'mukesh-kumar': { first: '2023-07-20', source: WIKI('Mukesh_Kumar_(cricketer)') + ' (Test v West Indies)' },
  'tilak-varma': { first: '2023-08-03', source: WIKI('Tilak_Varma') + ' (T20I v West Indies)' },
  'rinku-singh': { first: '2023-08-18', source: WIKI('Rinku_Singh_(cricketer)') + ' (T20I v Ireland)' },
  'jitesh-sharma': { first: '2023-10-03', source: WIKI('Jitesh_Sharma') + ' (T20I v Nepal)' },
  'sai-kishore': { first: '2023-10-03', source: WIKI('Ravisrinivasan_Sai_Kishore') + ' (T20I v Nepal)' },
  'sai-sudharsan': { first: '2023-12-17', source: WIKI('Sai_Sudharsan') + ' (ODI v South Africa)' },
  // capped, but Cricsheet has no match of his before the auction (Thomas), or he was listed with no record (O'Keefe)
  'alfonso-thomas': { first: '2007-02-02', source: WIKI('Alfonso_Thomas') + ' (only T20I, v Pakistan)' },
  'stephen-o-keefe': { first: '2010-07-06', source: WIKI("Steve_O'Keefe") + ' (T20I v Pakistan)' },
  // overseas players, whom squads.json took for capped whenever they were in no auction
  'moises-henriques': { first: '2009-02-15', source: WIKI('Moises_Henriques') + ' (T20I v New Zealand)' },
  'dirk-nannes': { first: '2009-08-28', source: WIKI('Dirk_Nannes') + ' (ODI for Australia v Scotland; the Netherlands, for whom he played in June 2009, are an Associate)' },
  'ryan-mclaren': { first: '2009-11-08', source: WIKI('Ryan_McLaren') + ' (ODI v Zimbabwe)' },
  'george-bailey': { first: '2012-02-01', source: WIKI('George_Bailey_(cricketer,_born_1982)') + ' (T20I v India)' },
  'chris-lynn': { first: '2014-01-29', source: WIKI('Chris_Lynn') + ' (T20I v England)' },
  'rilee-rossouw': { first: '2014-08-21', source: WIKI('Rilee_Rossouw') + ' (ODI v Zimbabwe)' },
  'phillip-hughes': { first: '2009-02-26', source: WIKI('Phillip_Hughes') + ' (Test v South Africa)' },
  'asela-gunaratne': { first: '2016-02-14', source: WIKI('Asela_Gunaratne') + ' (T20I v India)' },
  'robert-frylinck': { first: '2017-10-26', source: WIKI('Robert_Frylinck') + ' (T20I v Bangladesh)' },
  'noor-ahmad': { first: '2022-06-14', source: WIKI('Noor_Ahmad') + ' (T20I v Zimbabwe)' },
  'jofra-archer': { first: '2019-05-03', source: WIKI('Jofra_Archer') + ' (ODI v Ireland)' },
  'josh-philippe': { first: '2021-02-22', source: WIKI('Josh_Philippe') + ' (T20I v New Zealand)' },
  'ben-dwarshuis': { first: '2022-04-05', source: WIKI('Ben_Dwarshuis') + ' (T20I v Pakistan)' },
  'dewald-brevis': { first: '2023-08-30', source: WIKI('Dewald_Brevis') + ' (T20I v Australia)' },
  'cameron-delport': { first: null, source: WIKI('Cameron_Delport') },
  'jonathan-vandiar': { first: null, source: WIKI('Jonathan_Vandiar') },
  'graham-napier': { first: null, source: WIKI('Graham_Napier') },
  'dominic-thornely': { first: null, source: WIKI('Dominic_Thornely') },
  'dillon-du-preez': { first: null, source: WIKI('Dillon_du_Preez') },
  'aiden-blizzard': { first: null, source: WIKI('Aiden_Blizzard') },
  'davy-jacobs': { first: null, source: WIKI('Davy_Jacobs') },
  'nathan-rimmington': { first: null, source: WIKI('Nathan_Rimmington') },
  'daniel-harris': { first: null, source: WIKI('Daniel_Harris_(cricketer)') },
  'kevon-cooper': { first: null, source: WIKI('Kevon_Cooper') },
  'unmukt-chand': { first: null, source: WIKI('Unmukt_Chand') + ' (India Under-19s; later the United States, an Associate)' },
};

/** From 2025 the lists carry the status, and count Indians five years out of international cricket as uncapped. */
export const LISTED_FROM = 2025;
/** Capped or uncapped on the auction date, for the players in CAPS; undefined for everyone else. */
export function capStatus(id: string, season: number, auctionDate: string): Status | undefined {
  const c = CAPS[id];
  if (!c || season >= LISTED_FROM) return undefined;
  return c.first !== null && c.first < auctionDate ? 'capped' : 'uncapped';
}

/** Moves a player to the end of the smallest set of a kind (AL, UFA, …), or to a new last set. */
export function toSet(pool: PoolPlayer[], p: PoolPlayer, code: string): PoolPlayer[] {
  const rest = pool.filter(q => q !== p);
  const sizes = new Map<string, number>();
  for (const q of rest) if (q.set.replace(/\d+$/, '') === code) sizes.set(q.set, (sizes.get(q.set) ?? 0) + 1);
  const set = [...sizes].sort((a, b) => a[1] - b[1])[0]?.[0];
  p.set = set ?? `${code}1`;
  rest.splice((set ? rest.map(q => q.set).lastIndexOf(set) : rest.length - 1) + 1, 0, p);
  return rest;
}
/** Set letters by role. */
export const SET_KIND: Record<Role, string> = { WK: 'WK', BAT: 'BA', AR: 'AL', PACE: 'FA', SPIN: 'SP' };

const NOTE = 'Guessed capped/uncapped statuses were then corrected from the official 2022 list (2022) or from Cricsheet scorecards of matches before the auction; Afghan and Associate players are left as guessed.';
const CAP_NOTE = 'Some statuses come from the date of the player’s first international (Wikipedia, or Cricsheet scorecards), each with its source in scripts/data/status.ts.';

/** Applies STATUS_FIX and CAPS to the built seasons in place: status, set and lot numbers. Then run `npm run data:ratings`, because standing is part of a rating. */
export function fixStatuses(outDir: string, seasons: number[]): string[] {
  const log: string[] = [];
  for (const y of seasons) {
    const fix = STATUS_FIX[y] ?? {};
    const file = join(outDir, String(y), 'pool.json');
    const meta = join(outDir, String(y), 'season.json'), season = JSON.parse(readFileSync(meta, 'utf8')) as { auctionDate: string; sources: { notes: string[] } };
    let pool = JSON.parse(readFileSync(file, 'utf8')) as PoolPlayer[];
    const want = new Map<string, Status>([...(fix.capped ?? []).map(id => [id, 'capped'] as const), ...(fix.uncapped ?? []).map(id => [id, 'uncapped'] as const)]);
    for (const p of pool) { const s = capStatus(p.id, y, season.auctionDate); if (s) want.set(p.id, s); }
    const wrong = pool.filter(p => want.has(p.id) && p.status !== want.get(p.id));
    for (const p of wrong) {
      p.status = want.get(p.id)!;
      const kind = /^M\d/.test(p.set) ? SET_KIND[p.role] : p.set.replace(/^U|\d+$/g, '');
      pool = toSet(pool, p, (p.status === 'uncapped' ? 'U' : '') + kind);
    }
    if (!wrong.length) continue;
    pool.forEach((p, i) => { p.lot = i + 1; });
    writeFileSync(file, JSON.stringify(pool, null, 2) + '\n');
    const notes = [...(wrong.some(p => !CAPS[p.id]) ? [NOTE] : []), ...(wrong.some(p => CAPS[p.id]) ? [CAP_NOTE] : [])].filter(n => !season.sources.notes.includes(n));
    if (notes.length) { season.sources.notes.push(...notes); writeFileSync(meta, JSON.stringify(season, null, 2) + '\n'); }
    log.push(`${y}: ${wrong.length} statuses corrected`);
  }
  return log;
}

/** Applies CAPS and the nations of countries.ts to squads.json in place, so it can't go stale between runs of `npm run data:squads`. */
export function fixSquads(outDir: string, seasons: number[]): string[] {
  const log: string[] = [];
  for (const y of seasons) {
    const read = <T,>(f: string) => JSON.parse(readFileSync(join(outDir, String(y), f), 'utf8')) as T;
    const { auctionDate } = read<{ auctionDate: string }>('season.json'), squads = read<{ teams: Record<string, { players: SquadPlayer[] }> }>('squads.json');
    let n = 0;
    for (const p of Object.values(squads.teams).flatMap(t => t.players)) {
      const nation = nationFix(p.id, y), country = nation?.country ?? p.country, overseas = nation ? country !== 'India' : p.overseas;
      const status = capStatus(p.id, y, auctionDate) ?? p.status;
      if (p.country === country && p.overseas === overseas && p.status === status) continue;
      Object.assign(p, { country, overseas, status }); n++;
    }
    if (!n) continue;
    writeFileSync(join(outDir, String(y), 'squads.json'), JSON.stringify(squads, null, 1) + '\n');
    log.push(`${y}: ${n} squad players corrected`);
  }
  return log;
}
