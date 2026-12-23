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
import type { PoolPlayer, Status } from '../../src/engine/types';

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
      const kind = /^M\d/.test(p.set) ? { WK: 'WK', BAT: 'BA', AR: 'AL', PACE: 'FA', SPIN: 'SP' }[p.role] : p.set.replace(/^U|\d+$/g, '');
      const code = (p.status === 'uncapped' ? 'U' : '') + kind;
      pool = pool.filter(q => q !== p);
      const sizes = new Map<string, number>();
      for (const q of pool) if (q.set.replace(/\d+$/, '') === code) sizes.set(q.set, (sizes.get(q.set) ?? 0) + 1);
      const set = [...sizes].sort((a, b) => a[1] - b[1])[0]?.[0];
      p.set = set ?? `${code}1`;
      const last = set ? pool.map(q => q.set).lastIndexOf(set) : pool.length - 1;
      pool.splice(last + 1, 0, p);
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
