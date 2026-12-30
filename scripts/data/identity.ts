import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PoolPlayer } from '../../src/engine/types';
import { SET_KIND, toSet } from './status';

// One player, one id and one name in every season.
//
// Our sources spell some players differently from one season to the next ("Pat Cummins"
// and "Patrick Cummins", "Sheldon Cottrel", "Zahir Khan Pakten"), so the same man had two
// ids: two career records, two "Ex-" histories, and in three seasons two entries. Each
// group below is one player: the id every season uses, the name shown, and the other
// ids our sources produced for him. Where spellings differ, the name is the one the
// player's Wikipedia or ESPNcricinfo page uses, or the latest official IPL list.
//
// unifyPlayers() applies it after a build (and `npm run data:countries` runs it too):
// it renames ids in pool, teams, results and stats, and where a season then has the
// same player twice it keeps one: the auction entry over a retention (he was in the
// auction, so he was not under contract), and the stat line with more matches.

type Group = [id: string, name: string, also: string[], source?: string];

const GROUPS: Group[] = [
  // Name variants across seasons
  ['steve-smith', 'Steve Smith', ['steven-smith']],
  ['axar-patel', 'Axar Patel', ['akshar-rajesh-patel']],
  ['jimmy-neesham', 'Jimmy Neesham', ['james-neesham']],
  ['rasikh-salam', 'Rasikh Salam', ['rasikh-dar']],
  ['manoj-tiwary', 'Manoj Tiwary', ['manoj-tiwari']],
  ['arun-karthik', 'Arun Karthik', ['arun-karthick'], 'en.wikipedia.org/wiki/Arun_Karthik (Kerala, then Puducherry; in the 2021 auction list as Arun Karthick)'],
  ['siddarth-kaul', 'Siddarth Kaul', ['siddharth-kaul']],
  ['iqbal-abdulla', 'Iqbal Abdulla', ['iqbal-abdullah']],
  ['kusal-perera', 'Kusal Perera', ['kusal-janith-perera']],
  ['akila-dananjaya', 'Akila Dananjaya', ['akila-dhananjaya']],
  ['ankit-rajpoot', 'Ankit Rajpoot', ['ankit-singh-rajpoot']],
  ['gurkeerat-singh-mann', 'Gurkeerat Singh Mann', ['gurkeerat-singh']],
  ['ishwar-pandey', 'Ishwar Pandey', ['ishwar-chandra-pandey']],
  ['parvez-rasool', 'Parvez Rasool', ['parveez-rasool']],
  ['ankit-sharma', 'Ankit Sharma', ['ankit-nagendra-sharma']],
  ['pat-cummins', 'Pat Cummins', ['patrick-cummins']],
  ['apoorv-wankhade', 'Apoorv Wankhade', ['apoorv-vijay-wankhade']],
  ['nikhil-naik', 'Nikhil Naik', ['nikhil-shankar-naik']],
  ['srikar-bharat', 'Srikar Bharat', ['kona-srikar-bharat', 'k-s-bharat']],
  ['barinder-sran', 'Barinder Sran', ['barinder-singh-sran']],
  ['siddhesh-lad', 'Siddhesh Lad', ['siddhesh-dinesh-lad']],
  ['pardeep-sahu', 'Pardeep Sahu', ['pradeep-sahu']],
  ['armaan-jaffer', 'Armaan Jaffer', ['arman-jaffer']],
  ['pravin-dubey', 'Pravin Dubey', ['praveen-dubey']],
  ['murugan-ashwin', 'Murugan Ashwin', ['murgan-ashwin', 'm-ashwin']],
  ['sanjay-yadav', 'Sanjay Yadav', ['r-sanjay-yadav']],
  ['shubham-agarwal', 'Shubham Agarwal', ['shubham-agrawal'], 'en.wikipedia.org/wiki/Shubham_Agarwal (Chhattisgarh leg-spinner, Gujarat Lions 2017; later lists spell it Agrawal)'],
  ['tejas-baroka', 'Tejas Baroka', ['tejas-singh-baroka']],
  ['d-arcy-short', "D'Arcy Short", ['darcy-short']],
  ['lungi-ngidi', 'Lungi Ngidi', ['lungisani-ngidi']],
  ['zahir-khan-pakteen', 'Zahir Khan Pakteen', ['zahir-khan', 'zahir-khan-pakten']],
  ['anirudha-joshi', 'Anirudha Joshi', ['anirudha-ashok-joshi', 'aniruddha-joshi']],
  ['narayan-jagadeesan', 'Narayan Jagadeesan', ['jagadeesan-narayan']],
  ['aryaman-birla', 'Aryaman Birla', ['aryaman-vikram-birla']],
  ['midhun-sudhesan', 'Midhun Sudhesan', ['sudhesan-midhun', 'midhun-s', 's-midhun']],
  ['mattakandathil-dineshan-nidheesh', 'Mattakandathil Dineshan Nidheesh', ['nidheesh-m-d-dinesan', 'nidheesh-md-dinesan', 'm-nidheesh']],
  ['qais-ahmad', 'Qais Ahmad', ['qais-ahamad']],
  ['matt-kelly', 'Matt Kelly', ['matthew-kelly']],
  ['pankaj-jaswal', 'Pankaj Jaswal', ['pankaj-jaiswal']],
  ['prabhsimran-singh', 'Prabhsimran Singh', ['prab-simran-singh']],
  ['prayas-ray-barman', 'Prayas Ray Barman', ['prayas-barman']],
  ['yarra-prithviraj', 'Yarra Prithviraj', ['prithviraj-yarra']],
  ['km-asif', 'KM Asif', ['k-m-asif']],
  ['josh-philippe', 'Josh Philippe', ['joshua-philippe', 'joshua-phillipe']],
  ['sheldon-cottrell', 'Sheldon Cottrell', ['sheldon-cottrel']],
  ['yashasvi-jaiswal', 'Yashasvi Jaiswal', ['yashaswi-jaiswal']],
  ['bavanaka-sandeep', 'Bavanaka Sandeep', ['sandeep-bavanaka']],
  ['prince-balwant-rai', 'Prince Balwant Rai', ['prince-balwant-rai-singh']],
  ['sai-kishore', 'Sai Kishore', ['r-sai-kishore']],
  ['ben-mcdermott', 'Ben McDermott', ['benjamin-mcdermott']],
  ['vijayakanth-viyaskanth', 'Vijayakanth Viyaskanth', ['viyaskanth-vijayakanth']],
  ['stephen-cheepurupalli', 'Stephen Cheepurupalli', ['cheepurupalli-stephen']],
  ['deepraj-gaonkar', 'Deepraj Gaonkar', ['deeparaj-gaonkar']],
  ['harishankar-reddy', 'Harishankar Reddy', ['harisankar-reddy', 'm-harishankar-reddy']],
  ['tilak-varma', 'Tilak Varma', ['n-tilak-varma']],
  ['jay-bista', 'Jay Bista', ['jay-gokul-bista']],
  ['bhagath-varma', 'Bhagath Varma', ['k-bhagath-varma']],
  ['maheesh-theekshana', 'Maheesh Theekshana', ['maheesh-theekshan']],
  ['sonu-yadav', 'Sonu Yadav', ['r-sonu-yadav']],
  ['suyash-prabhudessai', 'Suyash Prabhudessai', ['suyash-prabhudesai']],
  ['tanay-thyagarajan', 'Tanay Thyagarajan', ['tanay-thyagarajann']],
  ['waqar-salamkheil', 'Waqar Salamkheil', ['mohammad-waqar-salamkheil']],
  ['pathum-nissanka', 'Pathum Nissanka', ['pathum-nissaanka']],
  ['donovan-ferreira', 'Donovan Ferreira', ['donavon-ferreira']],
  ['josh-little', 'Josh Little', ['joshua-little']],
  ['shoriful-islam', 'Shoriful Islam', ['md-shoriful-islam']],
  ['benny-howell', 'Benny Howell', ['ben-howell']],
  ['br-sharath', 'BR Sharath', ['b-r-sharath']],
  ['arshad-khan', 'Arshad Khan', ['mohd-arshad-khan']],
  ['gurnoor-brar', 'Gurnoor Brar', ['gurnoor-singh-brar']],
  ['sai-sudharsan', 'Sai Sudharsan', ['b-sai-sudharsan']],
  ['rohan-kunnummal', 'Rohan Kunnummal', ['rohan-kunnumal']],
  ['hrithik-shokeen', 'Hrithik Shokeen', ['hritik-shokeen']],
  ['mukesh-kumar', 'Mukesh Kumar', ['mukesh-kumar-singh'], 'Bengal pace bowler; full name Mukesh Kumar Singh'],
  ['kumar-kartikeya', 'Kumar Kartikeya', ['kumar-kartikeya-singh']],
  ['safvan-patel', 'Safvan Patel', ['safyan-patel']],
  ['nitish-kumar-reddy', 'Nitish Kumar Reddy', ['nitish-reddy']],
  ['vijaykumar-vyshak', 'Vijaykumar Vyshak', ['vyshak-vijay-kumar', 'vyshak-vijaykumar']],
  ['vasuki-koushik', 'Vasuki Koushik', ['koushik-vasuki']],
  ['saurav-chauhan', 'Saurav Chauhan', ['saurav-chuahan']],
  ['phil-salt', 'Phil Salt', ['philip-salt']],
  ['allah-ghazanfar', 'Allah Ghazanfar', ['allah-mohammad', 'allah-mohammad-ghazanfar'], 'Allah Mohammad Ghazanfar, Afghan off-spinner, youngest player in the 2023 auction list (Wisden, Dec 2022)'],
  ['pa-abdul', 'PA Abdul', ['abdul-pa']],
  ['akshat-raghuwanshi', 'Akshat Raghuwanshi', ['akshat-raghuvanshi']],
  ['lr-chethan', 'LR Chethan', ['chethan-lr', 'l-r-chethan']],
  ['kunal-singh-rathore', 'Kunal Singh Rathore', ['kunal-rathore']],
  ['atal-bihari-rai', 'Atal Bihari Rai', ['atal-rai']],
  ['aniketh-reddy', 'Aniketh Reddy', ['g-aniketh-reddy']],
  ['digvesh-rathi', 'Digvesh Rathi', ['digvesh-singh', 'digvesh-singh-rathi']],
  ['mushtaq-beg', 'Mushtaq Beg', ['mustaq-beg']],
  ['will-o-rourke', "Will O'Rourke", ['william-o-rourke', 'william-orourke']],
  ['avanish-aravelly', 'Avanish Aravelly', ['avanish-rao-aravelly']],
  ['manvanth-kumar', 'Manvanth Kumar', ['manvanth-kumar-l']],
  ['rithik-easwaran', 'Rithik Easwaran', ['s-rithik-easwaran']],
  ['swastik-chikara', 'Swastik Chikara', ['swastik-chhikara']],
  ['rakshann-readdi', 'Rakshann Readdi', ['rakshan-readdi', 'c-rakshann-readdi']],
  ['smaran-ravichandran', 'Smaran Ravichandran', ['smaran-ravichandaran']],
  ['aryaman-singh-dhaliwal', 'Aryaman Singh Dhaliwal', ['aryaman-singh']],
  ['roshan-waghsare', 'Roshan Waghsare', ['roshan-wagshare']],
  ['emanjot-chahal', 'Emanjot Chahal', ['emanjot-singh-chahal']],
  ['kartik-sharma', 'Kartik Sharma', ['karteek-sharma']],
  ['will-sutherland', 'Will Sutherland', ['william-sutherland']],
  ['pyla-avinash', 'Pyla Avinash', ['avinash-pyla']],
  ['ben-sears', 'Ben Sears', ['benjamin-sears']],
  ['bevon-jacobs', 'Bevon Jacobs', ['bevan-john-jacobs', 'bevon-john-jacobs']],
  ['dan-lawrence', 'Dan Lawrence', ['daniel-lawrence']],
  ['vaibhav-suryavanshi', 'Vaibhav Suryavanshi', ['vaibhav-sooryavanshi']],
  ['yashvardhan-dalal', 'Yashvardhan Dalal', ['yash-dalal']],
  ['mohammad-izhar', 'Mohammad Izhar', ['mohammed-izhar']],
  ['satyanarayana-raju', 'Satyanarayana Raju', ['pv-satyanarayana-raju']],
  ['dheeraj-kumar', 'Dheeraj Kumar', ['m-dheeraj-kumar']],
  ['luckyraj-vaghela', 'Luckyraj Vaghela', ['luckyrajsinh-vaghela']],
  ['varun-bisht', 'Varun Bisht', ['varun-raj-singh-bisht']],
  ['lhuan-dre-pretorius', 'Lhuan-dre Pretorius', ['lhuan-dre-pretorious']],
  ['sreesanth', 'Sreesanth', ['s-sreesanth']],
  ['mayank-agarwal', 'Mayank Agarwal', ['mayank-agarawal']],
  ['mandeep-singh', 'Mandeep Singh', ['mandeep-hardev-singh']],
  ['abu-nechim', 'Abu Nechim Ahmed', ['abu-nechim-ahmed']],
  ['t-natarajan', 'T Natarajan', ['thangarasu-natarajan']],
  ['jp-duminy', 'JP Duminy', ['jean-paul-duminy']],
  ['chaminda-vaas', 'Chaminda Vaas', ['wpujc-vaas']],
  ['chidhambaram-muralidharen-gautam', 'Chidhambaram Muralidharen Gautam', ['c-m-gautam']],
  ['mohammed-shami', 'Mohammed Shami', ['mohd-shami']],
  ['mohammed-siraj', 'Mohammed Siraj', ['mohd-siraj']],
  ['konganda-charamanna-cariappa', 'Konganda Charamanna Cariappa', ['k-c-cariappa']],
  ['shrijith-krishnan', 'Shrijith Krishnan', ['k-l-shrijith']],
  ['r-s-ambrish', 'RS Ambrish', []],
  // Scorecard initials, full name found by web search
  ['azhar-bilakhia', 'Azhar Bilakhia', ['aa-bilakhia'], 'ESPNcricinfo player 26946 (Azharuddin Anjum Bilakhia, Deccan Chargers 2009-10)'],
  ['love-ablish', 'Love Ablish', ['l-ablish'], 'ESPNcricinfo player 26236 (Punjab pace bowler)'],
  ['krishnakant-upadhyay', 'Krishnakant Upadhyay', ['k-upadhyay'], 'en.wikipedia.org/wiki/Krishnakant_Upadhyay (Pune Warriors 2012-13)'],
  ['mohnish-mishra', 'Mohnish Mishra', ['md-mishra'], 'en.wikipedia.org/wiki/Mohnish_Mishra (Mohnish Dinesh Mishra, Pune Warriors 2011-12)'],
  ['krishnappa-gowtham', 'Krishnappa Gowtham', ['k-gowtham']],
  // Dotted initials, written like the rest
  ['m-mohammed', 'M Mohammed', []],
  ['j-kousik', 'J Kousik', []],
  ['r-alexandar', 'R Alexandar', []],
  ['r-silambarasan', 'R Silambarasan', []],
  ['r-vivek', 'R Vivek', []],
  ['s-kishan-kumar', 'S Kishan Kumar', []],
  ['v-athisayaraj', 'V Athisayaraj', []],
  ['v-gowtham', 'V Gowtham', []],
  ['m-ajnas', 'M Ajnas', []],
  ['p-vignesh', 'P Vignesh', []],
  ['k-ajay-singh', 'K Ajay Singh', []],
  ['m-b-darshan', 'MB Darshan', []],
  ['k-v-sasikanth', 'KV Sasikanth', []],
];

/** Players our sources gave another man's id, and in some seasons his name: they get their own. */
const SPLIT: { id: string; season: number; to: string; name?: string; why: string }[] = [
  { id: 'mohammad-kaif', season: 2024, to: 'mohammad-kaif-2', why: 'an uncapped all-rounder in the 2024 list, not the India batter who retired in 2018' },
  { id: 'himmat-singh', season: 2012, to: 'harpreet-bhatia', name: 'Harpreet Bhatia', why: 'Pune Warriors\' "H Singh" is Harpreet Singh Bhatia; Himmat Singh was 15' },
  { id: 'akash-singh', season: 2012, to: 'amit-singh', name: 'Amit Singh', why: 'Rajasthan Royals\' "A Singh" since 2009 (auction ledger: Amit Singh, RR 2009 and 2011); Akash Singh was 9' },
  ...[2010, 2011, 2012].map(season => ({ id: 'harmeet-singh', season, to: 'harmeet-singh-bansal', name: 'Harmeet Singh Bansal', why: 'the seamer of Deccan Chargers and Kings XI Punjab, not the left-arm spinner Rajasthan had in 2013' })),
];

/**
 * Same-name players in one season's list that are one person listed twice (a duplicate lot): the
 * later entry becomes the earlier one, and the season keeps one.
 */
const SAME: { id: string; season: number; is: string; why: string }[] = [
  { id: 'amit-mishra-2', season: 2014, is: 'amit-mishra', why: 'the 2014 list has the leg-spinner twice in the marquee set (lots 3 and 8)' },
  { id: 'shivam-sharma-2', season: 2022, is: 'shivam-sharma', why: 'listed twice in a row (lots 577 and 578), same set and base price' },
];

/**
 * A different player who shares a famous name: our name match gave him the famous player's IPL
 * record, so the record goes (he is rated from the prior). Same-season namesakes whose record is
 * identical to the other's are caught without being listed here.
 */
const NOT_HIM: { id: string; season: number; why: string }[] = [
  { id: 'mohammad-kaif-2', season: 2024, why: 'an uncapped all-rounder, not the India batter (last IPL game 2012)' },
  { id: 'rohit-sharma-2', season: 2021, why: 'an uncapped batter; Rohit Sharma was retained by MI' },
  { id: 'amit-mishra-2', season: 2022, why: 'an uncapped spinner; the leg-spinner is in the 2022 list too' },
  { id: 'akash-singh-2', season: 2025, why: 'an uncapped keeper, not the left-arm seamer' },
  { id: 'lalit-yadav-2', season: 2022, why: 'a second Lalit Yadav in the 2022 list' },
  { id: 'lalit-yadav-2', season: 2024, why: 'Lalit Yadav was retained by DC in 2024' },
  { id: 'akash-choudhary', season: 2022, why: 'name-matched to Aniket Choudhary, who is in the 2022 list too' },
  { id: 'sumit-kumar-beniwal', season: 2025, why: 'name-matched to Sumit Kumar (DC), who is in the 2025 list too' },
];

/** A role a source got wrong, in one season or (no season) every season. PACE and SPIN also set the stat line's bowling type, as does `bowls` for an all-rounder. */
const ROLE: { id: string; season?: number; seasons?: number[]; role: string; bowls?: 'pace' | 'spin'; why: string }[] = [
  { id: 'allah-ghazanfar', season: 2023, role: 'SPIN', why: 'off-spinner (2023 list has him as a pace bowler)' },
  // 2008: bowlers with no IPL record yet defaulted to pace
  ...['harbhajan-singh', 'muttiah-muralitharan', 'anil-kumble', 'shane-warne', 'murali-kartik', 'ramesh-powar'].map(id => ({ id, season: 2008, role: 'SPIN', why: 'spinner; 2008 had no IPL record to read the bowling style from' })),
  // Bowlers no source gave a role, with no IPL match to read one from: roleFromCs() found nothing and the build
  // fell back to BAT. Roles from each man's Wikipedia infobox (or its career figures), all read December 2026.
  { id: 'jerome-taylor', role: 'PACE', why: 'right-arm fast, bowler (en.wikipedia.org/wiki/Jerome_Taylor); PACE in 2011' },
  { id: 'ankeet-chavan', season: 2008, role: 'SPIN', why: 'slow left-arm orthodox (en.wikipedia.org/wiki/Ankeet_Chavan); SPIN in 2012 and 2013' },
  { id: 'swapnil-singh', season: 2008, role: 'AR', why: 'slow left-arm orthodox, bowler (en.wikipedia.org/wiki/Swapnil_Singh); all-rounder in the official 2025 list' },
  { id: 'ajitesh-argal', season: 2008, role: 'PACE', why: 'medium-pace bowler and lower-order batsman (en.wikipedia.org/wiki/Ajitesh_Argal)' },
  { id: 'neravanda-aiyappa', season: 2008, role: 'PACE', why: 'right-arm medium, 116 first-class wickets in 32 matches (en.wikipedia.org/wiki/Neravanda_Aiyappa)' },
  { id: 'sarvesh-kumar', season: 2008, role: 'PACE', why: 'right-arm medium, 10 wickets in 7 List A matches (en.wikipedia.org/wiki/Sarvesh_Kumar)' },
  { id: 'siva-kumar', season: 2008, role: 'AR', why: 'bowling all-rounder, right-arm fast-medium (en.wikipedia.org/wiki/Siva_Kumar)' },
  { id: 'nuwan-kulasekara', role: 'PACE', why: 'right-arm fast-medium, bowler (en.wikipedia.org/wiki/Nuwan_Kulasekara); PACE in 2012' },
  { id: 'stuart-broad', role: 'PACE', why: 'right-arm fast-medium, bowler (en.wikipedia.org/wiki/Stuart_Broad)' },
  { id: 'james-pattinson', role: 'PACE', why: 'right-arm fast-medium, bowler (en.wikipedia.org/wiki/James_Pattinson)' },
  { id: 'nuwan-pradeep', role: 'PACE', why: 'right-arm fast, bowler (en.wikipedia.org/wiki/Nuwan_Pradeep)' },
  { id: 'rusty-theron', role: 'PACE', why: 'right-arm fast-medium, bowler (en.wikipedia.org/wiki/Rusty_Theron)' },
  { id: 'stephen-o-keefe', season: 2011, role: 'AR', bowls: 'spin', why: 'all-rounder, slow left-arm orthodox (en.wikipedia.org/wiki/Steve_O\'Keefe)' },
  { id: 'robert-frylinck', season: 2011, role: 'AR', why: 'all-rounder, right-arm medium (en.wikipedia.org/wiki/Robert_Frylinck)' },
  { id: 'asela-gunaratne', role: 'AR', bowls: 'pace', why: 'all-rounder, right-arm medium (en.wikipedia.org/wiki/Asela_Gunaratne)' },
  { id: 'imtiyaz-ahmed', role: 'PACE', why: 'right-arm fast-medium, bowler (en.wikipedia.org/wiki/Imtiyaz_Ahmed)' },
  { id: 'abu-nechim', role: 'PACE', why: 'right-arm fast-medium, bowler (en.wikipedia.org/wiki/Abu_Nechim); PACE in 2011-2014' },
  // 2008-2010 only: later seasons' lists were not checked for these
  { id: 'mohammad-kaif', seasons: [2008, 2009, 2010], role: 'BAT', why: 'never bowled in 29 T20s (Cricsheet)' },
  { id: 'swapnil-asnodkar', seasons: [2008, 2009, 2010], role: 'BAT', why: 'never bowled in 30 T20s (Cricsheet)' },
  { id: 'jaydev-shah', seasons: [2008, 2009, 2010], role: 'BAT', why: 'never bowled in T20s, 17 balls faced a match (Cricsheet)' },
  { id: 'niraj-patel', seasons: [2008, 2009, 2010], role: 'BAT', why: 'never bowled in T20s, 13 balls faced a match (Cricsheet)' },
  { id: 'sachin-rana', seasons: [2008, 2009, 2010], role: 'AR', why: 'listed as a fast bowler: 7 balls faced and 2 bowled a T20 (Cricsheet)' },
  { id: 'suresh-kumar', seasons: [2008, 2009, 2010], role: 'AR', why: 'off-spinning all-rounder (en.wikipedia.org/wiki/Selvam_Suresh_Kumar); listed as a keeper' },
  { id: 'paidikalva-vijaykumar', seasons: [2008, 2009, 2010], role: 'PACE', why: 'right-arm medium (en.wikipedia.org/wiki/Paidikalva_Vijaykumar)' },
  { id: 'saurasish-lahiri', seasons: [2008, 2009, 2010], role: 'SPIN', why: 'off-spinner (en.wikipedia.org/wiki/Saurasish_Lahiri)' },
  // under the 12 balls a match roleFromCs() asks of a bowler
  { id: 'robin-peterson', season: 2012, role: 'AR', why: 'all-rounder, slow left-arm orthodox (en.wikipedia.org/wiki/Robin_Peterson)' },
  // spinners listed as pace
  { id: 'abdur-razzak', season: 2008, role: 'SPIN', why: 'slow left-arm orthodox (IPL player table to 2017)' },
  { id: 'nathan-mccullum', role: 'SPIN', why: 'off-spinner (en.wikipedia.org/wiki/Nathan_McCullum)' },
  { id: 'akila-dananjaya', role: 'SPIN', why: 'off-break and leg-break bowler (en.wikipedia.org/wiki/Akila_Dananjaya)' },
  { id: 'ankit-sharma', season: 2014, role: 'SPIN', why: 'slow left-arm orthodox (en.wikipedia.org/wiki/Ankit_Sharma_(cricketer)); SPIN in 2013 and 2015' },
  { id: 'rahul-sharma', role: 'SPIN', why: 'leg-spinner (en.wikipedia.org/wiki/Rahul_Sharma_(cricketer,_born_1986)); SPIN in 2012-2014' },
  { id: 'harmeet-singh-bansal', role: 'PACE', why: 'right-arm medium-fast' },
  { id: 'amit-singh', role: 'PACE', why: 'right-arm medium-fast (IPL player table to 2017)' },
  { id: 'brad-hogg', season: 2012, role: 'SPIN', why: 'left-arm wrist spinner' },
  { id: 'ajantha-mendis', season: 2013, role: 'SPIN', why: 'mystery spinner' },
  { id: 'imran-tahir', season: 2014, role: 'SPIN', why: 'leg-spinner' },
  { id: 'karanveer-singh', season: 2014, role: 'SPIN', why: 'leg-spinner' },
  { id: 'shivam-sharma', season: 2014, role: 'SPIN', why: 'leg-spinner' },
  { id: 'konganda-charamanna-cariappa', seasons: [2015, 2016], role: 'SPIN', why: 'leg-spinner' },
  { id: 'shivil-kaushik', season: 2016, role: 'SPIN', why: 'left-arm wrist spinner' },
  { id: 'iqbal-abdulla', season: 2016, role: 'SPIN', why: 'left-arm orthodox spinner' },
  { id: 'ish-sodhi', season: 2018, role: 'SPIN', why: 'leg-spinner' },
  { id: 'zahir-khan-pakteen', seasons: [2018, 2022], role: 'SPIN', why: 'left-arm wrist spinner' },
  { id: 'tejas-baroka', season: 2021, role: 'SPIN', why: 'leg-spinner' },
  { id: 'maheesh-theekshana', season: 2021, role: 'SPIN', why: 'off-spinner' },
  { id: 'digvesh-rathi', season: 2026, role: 'SPIN', why: 'leg-spinner' },
  { id: 'raghu-sharma', season: 2026, role: 'SPIN', why: 'leg-spinner' },
  { id: 'akash-singh', seasons: [2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027], role: 'PACE', why: 'left-arm seamer; a spinner of the same name gave him a spin style' },
  { id: 'lalit-yadav', season: 2027, role: 'AR', why: 'off-spinning all-rounder, as in 2025 and 2026' },
];
/** The corrected role for a player in a season. build-seasons.ts asks before it arranges the sets and measures skills; unifyPlayers() puts it into registers already built. */
export const roleFor = (id: string, y: number) => ROLE.find(r => r.id === id && (r.season === y || r.seasons?.includes(y) || (r.season === undefined && !r.seasons)));

export const CANON = new Map<string, { id: string; name: string }>();
for (const [id, name, also] of GROUPS) for (const v of [id, ...also]) CANON.set(v, { id, name });

type Named = { id: string; name: string; role?: string };
type Stat = { m?: number; n?: number };

export function unifyPlayers(outDir: string, seasons: number[]): string[] {
  const log: string[] = [];
  for (const y of seasons) {
    const dir = join(outDir, String(y));
    const read = <T,>(f: string): T => JSON.parse(readFileSync(join(dir, f), 'utf8')) as T;
    const save = (f: string, before: string, x: unknown, compact = false) => {
      const after = (compact ? JSON.stringify(x) : JSON.stringify(x, null, 2)) + '\n';
      if (after !== before) writeFileSync(join(dir, f), after);
    };
    const raw = (f: string) => readFileSync(join(dir, f), 'utf8');
    const rename = new Map<string, string>();
    const bowlType = new Map<string, 'pace' | 'spin'>();
    const fix = (p: Named) => {
      const split = SPLIT.find(s => s.id === p.id && s.season === y);
      const same = SAME.find(s => s.id === p.id && s.season === y);
      const to = split ? { id: split.to, name: split.name ?? p.name } : same ? { id: same.is, name: p.name } : CANON.get(p.id);
      if (to) {
        if (to.id !== p.id) rename.set(p.id, to.id);
        p.id = to.id; p.name = to.name;
      }
      const role = roleFor(p.id, y);
      if (role) {
        p.role = role.role;
        const bowls = role.bowls ?? (role.role === 'SPIN' ? 'spin' : role.role === 'PACE' ? 'pace' : undefined);
        if (bowls) bowlType.set(p.id, bowls);
      }
    };

    const poolRaw = raw('pool.json'), teamsRaw = raw('teams.json'), resRaw = raw('results.json'), statsRaw = raw('stats.json');
    let pool = read<Named[]>('pool.json');
    const listed = new Map(pool.map(p => [p, p.role]));
    const teams = read<{ id: string; retained: Named[] }[]>('teams.json');
    let results = read<{ playerId: string; team: string; priceLakh: number }[]>('results.json');
    const stats = read<Record<string, Stat>>('stats.json');
    for (const p of pool) fix(p);
    // a corrected role moves him to a set of that kind; a spinner may stay in a pace set, as in most of our sources' lists
    for (const [p, was] of listed) if (p.role !== was && 'set' in p) {
      const q = p as unknown as PoolPlayer, kind = q.set.replace(/^U|\d+$/g, '');
      if (/^M\d/.test(q.set) || kind === SET_KIND[q.role] || (q.role === 'SPIN' && kind === 'FA')) continue;
      pool = toSet(pool as unknown as PoolPlayer[], q, (q.set.startsWith('U') ? 'U' : '') + SET_KIND[q.role]) as unknown as Named[];
      pool.forEach((x, i) => { (x as unknown as PoolPlayer).lot = i + 1; });
    }
    for (const t of teams) for (const p of t.retained) fix(p);
    for (const r of results) r.playerId = rename.get(r.playerId) ?? r.playerId;

    // the same player twice in one season
    const sold = new Set(results.map(r => r.playerId));
    const seen = new Map<string, Named>();
    pool = pool.filter(p => {
      const had = seen.get(p.id);
      if (!had) { seen.set(p.id, p); return true; }
      log.push(`${y}: ${p.name} listed twice in the pool, kept one`);
      return false;
    });
    // keep lots numbered 1..n after dropping one
    pool.forEach((p, i) => { if ('lot' in p) (p as Named & { lot: number }).lot = i + 1; });
    const inPool = new Set(pool.map(p => p.id));
    const kept = new Set<string>();
    for (const t of teams) t.retained = t.retained.filter(p => {
      if (inPool.has(p.id)) { log.push(`${y}: ${p.name} was retained by ${t.id} and in the auction${sold.has(p.id) ? '' : ' (unsold)'}: kept the auction entry`); return false; }
      if (kept.has(p.id)) { log.push(`${y}: ${p.name} retained twice by ${t.id}, kept one`); return false; }
      kept.add(p.id); return true;
    });
    results = results.filter((r, i) => results.findIndex(x => x.playerId === r.playerId) === i);

    const merged: Record<string, Stat> = {};
    for (const [k, v] of Object.entries(stats)) {
      // a duplicate lot's entry (SAME) goes, its twin keeps its own line
      if (SAME.some(s => s.id === k && s.season === y)) continue;
      const id = rename.get(k) ?? CANON.get(k)?.id ?? k, had = merged[id];
      if (!had || (v.m ?? 0) > (had.m ?? 0) || ((v.m ?? 0) === (had.m ?? 0) && (v.n ?? 0) > (had.n ?? 0))) merged[id] = v;
    }
    // A namesake's borrowed record: listed, or identical to the other player's line this season.
    const dropped: string[] = [];
    for (const id of Object.keys(merged)) {
      const base = id.replace(/-\d+$/, '');
      const borrowed = base !== id && merged[base] && (merged[id]!.m ?? 0) > 0 && JSON.stringify(merged[id]) === JSON.stringify(merged[base]);
      if (borrowed || NOT_HIM.some(n => n.id === id && n.season === y)) {
        delete merged[id]; dropped.push(id);
        log.push(`${y}: ${id} had a namesake's record, dropped it`);
      }
    }
    for (const [id, t] of bowlType) { const st = merged[id] as Stat & { bowlType?: string } | undefined; if (st && st.bowlType) st.bowlType = t; }
    if (existsSync(join(dir, 't20.json'))) {
      const t20Raw = raw('t20.json');
      const t20 = JSON.parse(t20Raw) as Record<string, unknown>;
      for (const [from, to] of rename) if (t20[from] && !t20[to]) { t20[to] = t20[from]; delete t20[from]; }
      for (const id of dropped) delete t20[id];
      for (const s of SAME) if (s.season === y) delete t20[s.id];
      save('t20.json', t20Raw, t20, true);
    }
    // last season's squads copy the roles, so they follow without a rebuild (build-squads.ts, which runs after a full build)
    if (existsSync(join(dir, 'squads.json'))) {
      const squadsRaw = raw('squads.json'), squads = JSON.parse(squadsRaw) as { teams: Record<string, { players: Named[] }> };
      let moved = false;
      for (const t of Object.values(squads.teams)) for (const p of t.players) { const role = roleFor(p.id, y); if (role && p.role !== role.role) { p.role = role.role; moved = true; } }
      if (moved) writeFileSync(join(dir, 'squads.json'), JSON.stringify(squads, null, 1) + '\n');
    }
    save('pool.json', poolRaw, pool);
    save('teams.json', teamsRaw, teams);
    save('results.json', resRaw, results);
    save('stats.json', statsRaw, merged, true);
  }
  return log;
}

/** Sources for the names chosen above, for the README and season notes. */
export const NAME_SOURCES = GROUPS.filter(g => g[3]).map(([id, name, , source]) => ({ id, name, source: source! }));
