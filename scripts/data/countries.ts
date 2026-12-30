import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CANON } from './identity';

// Countries for overseas players whose season source gives no nationality.
// Without this table they would show as "Overseas". fillCountries (below) applies it
// after a build, and first carries across a country known from any other season.
//
// Each entry names its source. Caribbean players are listed as West Indies.

export const COUNTRIES: Record<string, { country: string; source: string }> = {
  // retained players no season list gives a country for (their international careers)
  'dominic-thornely': { country: 'Australia', source: 'en.wikipedia.org/wiki/Dominic_Thornely' },
  'luke-ronchi': { country: 'Australia', source: 'en.wikipedia.org/wiki/Luke_Ronchi (played for Australia in 2008; New Zealand from 2013)' },
  'darren-lehmann': { country: 'Australia', source: 'en.wikipedia.org/wiki/Darren_Lehmann' },
  'graham-napier': { country: 'England', source: 'en.wikipedia.org/wiki/Graham_Napier' },
  'dillon-du-preez': { country: 'South Africa', source: 'en.wikipedia.org/wiki/Dillon_du_Preez' },
  'mitch-owen': { country: 'Australia', source: 'en.wikipedia.org/wiki/Mitch_Owen' },
  'lhuan-dre-pretorius': { country: 'South Africa', source: 'en.wikipedia.org/wiki/Lhuan-dre_Pretorius' },
  'aaron-finch': { country: 'Australia', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'adam-voges': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'adithya-ashok': { country: 'New Zealand', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'afif-hossain': { country: 'Bangladesh', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'aidan-cahill': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'akila-dhananjaya': { country: 'Sri Lanka', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'alex-hales': { country: 'England', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'alex-ross': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'alfonso-thomas': { country: 'South Africa', source: 'Wikidata (played one T20I for South Africa)' },
  'allah-mohammad': { country: 'Afghanistan', source: 'Wikidata Q115733297' },
  'anaru-kitchen': { country: 'New Zealand', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'andile-phehlukwayo': { country: 'South Africa', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'andrew-flintoff': { country: 'England', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'andrew-mcdonald': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'avishka-fernando': { country: 'Sri Lanka', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'azhar-mahmood': { country: 'Pakistan', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'ben-cutting': { country: 'Australia', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'benny-howell': { country: 'England', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'beyers-swanepoel': { country: 'South Africa', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'brad-haddin': { country: 'Australia', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'brad-wheal': { country: 'Scotland', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'callum-ferguson': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'cam-fletcher': { country: 'New Zealand', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'carlos-brathwaite': { country: 'West Indies', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'chamika-karunaratne': { country: 'Sri Lanka', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'charl-langeveldt': { country: 'South Africa', source: '2 of 3 sources (auction ledger, T20 World Cup squads)' },
  'chris-lynn': { country: 'Australia', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'chris-woakes': { country: 'England', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'chris-wood': { country: 'England', source: 'Wikidata Q5108514' },
  'christiaan-jonker': { country: 'South Africa', source: 'Wikidata Q20981625' },
  'christopher-barnwell': { country: 'West Indies', source: 'player_countries.csv (sahilpanchal2006/Machine-learning-project)' },
  'christopher-benjamin': { country: 'England', source: 'Wikidata Q62506829 (South African-born, plays for England counties)' },
  'clint-mckay': { country: 'Australia', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'colin-de-grandhomme': { country: 'New Zealand', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'colin-munro': { country: 'New Zealand', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'craig-overton': { country: 'England', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'curtis-campher': { country: 'Ireland', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'd-arcy-short': { country: 'Australia', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'damien-martyn': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'daniel-harris': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'danushka-gunatilaka': { country: 'Sri Lanka', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'darcy-short': { country: 'Australia', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'darren-bravo': { country: 'West Indies', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'david-willey': { country: 'England', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'davy-jacobs': { country: 'South Africa', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'dawid-malan': { country: 'England', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'dhananjaya-lakshan': { country: 'Sri Lanka', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'dhananjaya-silva': { country: 'Sri Lanka', source: 'Wikidata Q20740775' },
  'dirk-nannes': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'donavon-ferreira': { country: 'South Africa', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'doug-bollinger': { country: 'Australia', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'doug-bracewell': { country: 'New Zealand', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'dwayne-bravo': { country: 'West Indies', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'eoin-morgan': { country: 'England', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'evan-jones': { country: 'South Africa', source: 'Wikidata Q85759901' },
  'fabian-allen': { country: 'West Indies', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'fareed-ahmad': { country: 'Afghanistan', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'farhaan-behardien': { country: 'South Africa', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'fidel-edwards': { country: 'West Indies', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'gareth-delany': { country: 'Ireland', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'george-scrimshaw': { country: 'England', source: 'Wikidata Q35080055' },
  'glenton-stuurman': { country: 'South Africa', source: 'Wikidata Q26924513' },
  'hamid-hassan': { country: 'Afghanistan', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'hamish-bennett': { country: 'New Zealand', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'hashim-amla': { country: 'South Africa', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'hashmatullah-shahidi': { country: 'Afghanistan', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'hayden-kerr': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'hayden-walsh': { country: 'West Indies', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'hazratullah-zazai': { country: 'Afghanistan', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'henry-shipley': { country: 'New Zealand', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'imran-tahir': { country: 'South Africa', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'ish-sodhi': { country: 'New Zealand', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'isuru-udana': { country: 'Sri Lanka', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'izharulhuq-naveed': { country: 'Afghanistan', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'jack-prestwidge': { country: 'Australia', source: 'Wikidata Q56702375 (Queensland)' },
  'jack-wildermuth': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'jacob-lintott': { country: 'England', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'jake-weatherald': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'james-faulkner': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'james-fuller': { country: 'England', source: 'Wikidata Q6134293 (New Zealand-born, plays for Hampshire)' },
  'jimmy-neesham': { country: 'New Zealand', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'janneman-malan': { country: 'South Africa', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'jason-roy': { country: 'England', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'jason-sangha': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'jean-paul-duminy': { country: 'South Africa', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'jeevan-mendis': { country: 'Sri Lanka', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'jesse-ryder': { country: 'New Zealand', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'joe-root': { country: 'England', source: '2023 auction list (Yashmenaria1/IPL-Data-Exploration)' },
  'joel-paris': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'johan-botha': { country: 'South Africa', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'johan-van-der-wath': { country: 'South Africa', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'johan-van-dyk': { country: 'South Africa', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'johannes-smit': { country: 'Namibia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'jon-russ-jaggesar': { country: 'West Indies', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'joshua-philippe': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'justin-kemp': { country: 'South Africa', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'kane-richardson': { country: 'Australia', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'karthik-meiyappan': { country: 'UAE', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'kemar-roach': { country: 'West Indies', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'kennar-lewis': { country: 'West Indies', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'kevin-koththigoda': { country: 'Sri Lanka', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'khwezi-gumede': { country: 'South Africa', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'krismar-santokie': { country: 'West Indies', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'kurtis-patterson': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'laurie-evans': { country: 'England', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'lendl-simmons': { country: 'West Indies', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'lewis-gregory': { country: 'England', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'liam-guthrie': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'liam-hatcher': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'lorcan-tucker': { country: 'Ireland', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'luke-wright': { country: 'England', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'marchant-de-lange': { country: 'South Africa', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'mark-adnair': { country: 'Ireland', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'mark-deyal': { country: 'West Indies', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'mark-wood': { country: 'England', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'marlon-samuels': { country: 'West Indies', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'marnus-labuschagne': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'martin-guptill': { country: 'New Zealand', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'matt-kelly': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'matthew-wade': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'mckenny-clarke': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'michael-clarke': { country: 'Australia', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'michael-klinger': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'michael-lumb': { country: 'England', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'migael-pretorius': { country: 'South Africa', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'moises-henriques': { country: 'Australia', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'nathan-coulter-nile': { country: 'Australia', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'nathan-mcandrew': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'nathan-mccullum': { country: 'New Zealand', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'nathan-rimmington': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'neil-wagner': { country: 'New Zealand', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'niroshan-dickwella': { country: 'Sri Lanka', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'nivethan-radhakrishnan': { country: 'Australia', source: 'Wikidata Q107358602' },
  'nyeem-young': { country: 'West Indies', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'ollie-robinson': { country: 'England', source: 'Wikidata Q19885355' },
  'oshane-thomas': { country: 'West Indies', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'pathum-nissaanka': { country: 'Sri Lanka', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'paul-collingwood': { country: 'England', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'paul-stirling': { country: 'Ireland', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'paul-van-meekeren': { country: 'Netherlands', source: '2023 auction list (Yashmenaria1/IPL-Data-Exploration)' },
  'peter-handscomb': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'peter-hatzoglou': { country: 'Australia', source: 'Wikidata Q104144438' },
  'philip-salt': { country: 'England', source: '2023 auction list (Yashmenaria1/IPL-Data-Exploration)' },
  'prenelan-subrayen': { country: 'South Africa', source: 'Wikidata Q16225605' },
  'qais-ahamad': { country: 'Afghanistan', source: 'Wikidata Q44958349' },
  'rahkeem-cornwall': { country: 'West Indies', source: 'Wikidata Q16228071 (Antigua)' },
  'ramon-simmonds': { country: 'West Indies', source: 'Wikidata Q117795412 (Barbados)' },
  'ray-price': { country: 'Zimbabwe', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'raymon-reifer': { country: 'West Indies', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'richard-levi': { country: 'South Africa', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'robin-peterson': { country: 'South Africa', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'roelof-van-der-merwe': { country: 'South Africa', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'ruben-trumpelmann': { country: 'Namibia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'ryan-harris': { country: 'Australia', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'ryan-john': { country: 'West Indies', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'ryan-mclaren': { country: 'South Africa', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'sachithra-senanayake': { country: 'Sri Lanka', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'safyaan-sharif': { country: 'Scotland', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'samit-patel': { country: 'England', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'samuel-hain': { country: 'England', source: 'Wikidata Q16228341' },
  'sandeep-lamichhane': { country: 'Nepal', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'scott-boland': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'scott-kuggeleijn': { country: 'New Zealand', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'seekkuge-prasanna': { country: 'Sri Lanka', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'shafiqullah-ghafari': { country: 'Afghanistan', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'shamrah-brooks': { country: 'West Indies', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'shane-bond': { country: 'New Zealand', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'shaun-tait': { country: 'Australia', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'sheldon-cottrel': { country: 'West Indies', source: 'Wikidata Q16204822 (Jamaica)' },
  'sheldon-cottrell': { country: 'West Indies', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'steven-smith': { country: 'Australia', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'suraj-randiv': { country: 'Sri Lanka', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'thilan-thushara': { country: 'Sri Lanka', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'thisara-perera': { country: 'Sri Lanka', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'thomas-helm': { country: 'England', source: 'Wikidata Q16224310' },
  'tim-paine': { country: 'Australia', source: 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)' },
  'todd-astle': { country: 'New Zealand', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'tom-rogers': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'travis-birt': { country: 'Australia', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'tyron-henderson': { country: 'South Africa', source: 'IPL player table to 2017 (vinayak1998/IPL_stats, Player.csv)' },
  'usman-khawaja': { country: 'Australia', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'will-smeed': { country: 'England', source: '2023 auction list (Yashmenaria1/IPL-Data-Exploration)' },
  'william-salzmann': { country: 'Australia', source: 'Wikidata Q123314517' },
  'zahir-khan': { country: 'Afghanistan', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
  'zubayr-hamza': { country: 'South Africa', source: '2022 auction list (M-A-D-A-R-A/Sem-6, IPL_Auction_2022_FullList.csv)' },
};

/**
 * Players a season source gives the wrong nation, which also gets their overseas flag
 * wrong (and so the overseas-slot rule). The ledger lists these overseas players as
 * Indian in the seasons named (plus Chirag Suri of the UAE and Gulam Bodi), and Bavanaka Sandeep, an uncapped Indian all-rounder,
 * as overseas in 2021. Applied in every season the player appears in.
 */
const T20WC = 'T20 World Cup squads 2007-2024 (Shamsvi/Streamlit_Mens_T-20_Cricket_WorldCup_2007-2024)';
export const WRONG_NATION: Record<string, { country: string; source: string; status?: 'capped' | 'uncapped'; until?: number }> = {
  'phillip-hughes': { country: 'Australia', source: 'Cricsheet: Tests and ODIs for Australia' },
  'chemar-holder': { country: 'West Indies', source: 'en.wikipedia.org/wiki/Chemar_Holder' },
  'stephen-o-keefe': { country: 'Australia', source: 'en.wikipedia.org/wiki/Steve_O%27Keefe' },
  'robert-frylinck': { country: 'South Africa', status: 'uncapped', source: 'en.wikipedia.org/wiki/Robert_Frylinck' },
  'jonathan-vandiar': { country: 'South Africa', status: 'uncapped', source: 'en.wikipedia.org/wiki/Jonathan_Vandiar' },
  'nuwan-pradeep': { country: 'Sri Lanka', status: 'uncapped', source: 'en.wikipedia.org/wiki/Nuwan_Pradeep' },
  'james-pattinson': { country: 'Australia', status: 'uncapped', source: 'en.wikipedia.org/wiki/James_Pattinson' },
  'asela-gunaratne': { country: 'Sri Lanka', source: 'en.wikipedia.org/wiki/Asela_Gunaratne' },
  'javon-searless': { country: 'West Indies', status: 'uncapped', source: 'en.wikipedia.org/wiki/Javon_Searles' },
  'kesrick-williams': { country: 'West Indies', source: 'en.wikipedia.org/wiki/Kesrick_Williams' },
  'mohammad-mahmudullah': { country: 'Bangladesh', source: 'Cricsheet: internationals for Bangladesh' },
  'mohammad-shaifuddin': { country: 'Bangladesh', source: 'en.wikipedia.org/wiki/Mohammad_Saifuddin' },
  'shannon-gabriel': { country: 'West Indies', source: 'Cricsheet: Tests for West Indies' },
  'jacques-snyman': { country: 'South Africa', source: 'en.wikipedia.org/wiki/Jacques_Snyman (T20I debut Feb 2021)' },
  'josh-clarkson': { country: 'New Zealand', status: 'uncapped', source: 'en.wikipedia.org/wiki/Josh_Clarkson' },
  'mark-steketee': { country: 'Australia', status: 'uncapped', source: 'Cricsheet: Brisbane Heat; en.wikipedia.org/wiki/Mark_Steketee' },
  'max-bryant': { country: 'Australia', status: 'uncapped', source: 'Cricsheet: Brisbane Heat; en.wikipedia.org/wiki/Max_Bryant' },
  'brendan-doggett': { country: 'Australia', status: 'uncapped', source: 'Cricsheet: Brisbane Heat; en.wikipedia.org/wiki/Brendan_Doggett' },
  'mckenny-clarke': { country: 'West Indies', status: 'uncapped', source: 'en.wikipedia.org/wiki/McKenny_Clarke (born in Saint Lucia)' },
  'carlos-brathwaite': { country: 'West Indies', source: 'auction ledger (Akshitha133/ipl-moneyball, nationality)' },
  'unmukt-chand': { country: 'India', status: 'uncapped', until: 2021, source: 'espncricinfo.com, 13 Aug 2021: left Indian cricket for the United States' },
  'chirag-suri': { country: 'UAE', status: 'uncapped', source: 'ESPNcricinfo "UAE\'s IPL boy" (2017): first UAE player with an IPL contract, Gujarat Lions' },
  'gulam-bodi': { country: 'South Africa', source: 'en.wikipedia.org/wiki/Gulam_Bodi (Delhi Daredevils replacement, 2012)' },
  'bavanaka-sandeep': { country: 'India', source: 'Wikidata Q21622705; 2020 and 2022 auction lists' },
  'dinesh-chandimal': { country: 'Sri Lanka', source: T20WC },
  'ian-bell': { country: 'England', source: T20WC },
  'jerome-taylor': { country: 'West Indies', source: T20WC },
  'kusal-perera': { country: 'Sri Lanka', source: 'player_countries.csv (sahilpanchal2006/Machine-learning-project)' },
  'liam-plunkett': { country: 'England', source: T20WC },
  'mushfiqur-rahim': { country: 'Bangladesh', source: T20WC },
  'nuwan-kulasekara': { country: 'Sri Lanka', source: T20WC },
  'owais-shah': { country: 'England', source: T20WC },
  'stuart-broad': { country: 'England', source: T20WC },
  'tamim-iqbal': { country: 'Bangladesh', source: T20WC },
  'yusuf-abdulla': { country: 'South Africa', source: 'Cricsheet: T20I for South Africa v Australia, 29 Mar 2009' },
};

/** Island names some sources use: the team is West Indies. */
const WEST_INDIES = new Set(['Jamaica', 'Barbados', 'Trinidad and Tobago', 'Guyana', 'Saint Lucia', 'Antigua', 'Antigua and Barbuda', 'St Kitts', 'Grenada']);

/** The table entry for a player under any id our sources gave him. */
function countryOf(id: string): string | undefined {
  if (COUNTRIES[id]) return COUNTRIES[id]!.country;
  for (const [v, c] of CANON) if (c.id === id && COUNTRIES[v]) return COUNTRIES[v]!.country;
  return undefined;
}

type Pooled = { id: string; country?: string; overseas: boolean; status?: string };

/**
 * Replaces every "Overseas" placeholder in data/seasons/<year>/pool.json with a real
 * country: first one the same player has in another season, then the COUNTRIES table.
 * Returns the ids still left as "Overseas", by season.
 */
/** The sourced nation for this season: a player can change country (Unmukt Chand, India until 2021). */
export const nationFix = (id: string, season: number) => { const f = WRONG_NATION[id]; return f && season <= (f.until ?? Infinity) ? f : undefined; };

export function fillCountries(outDir: string, seasons: number[]): Record<number, string[]> {
  const read = (y: number): Pooled[] => JSON.parse(readFileSync(join(outDir, String(y), 'pool.json'), 'utf8'));
  const known = new Map<string, string>();
  // where seasons disagree, the other nation wins: sources fall back to India for players they don't know
  for (const y of seasons) for (const p of read(y)) {
    if (!p.country || p.country === 'Overseas' || WRONG_NATION[p.id]) continue;
    if (!known.has(p.id) || known.get(p.id) === 'India') known.set(p.id, WEST_INDIES.has(p.country) ? 'West Indies' : p.country);
  }
  const left: Record<number, string[]> = {};
  for (const y of seasons) {
    const path = join(outDir, String(y), 'pool.json'), before = readFileSync(path, 'utf8');
    const pool = JSON.parse(before) as Pooled[];
    for (const p of pool) {
      if (WEST_INDIES.has(p.country ?? '')) p.country = 'West Indies';
      const fix = nationFix(p.id, y);
      if (fix && p.country !== fix.country) {
        const overseas = fix.country !== 'India';
        Object.assign(p, { country: fix.country, overseas, status: fix.status ?? (overseas ? 'capped' : 'uncapped') });
      }
      // a source that says India loses to another nation from any season or from the sourced table above
      const other = [known.get(p.id), countryOf(p.id)].find(c => c && c !== 'India');
      if (!fix && p.country === 'India' && other) Object.assign(p, { country: other, overseas: true });
      if (p.country !== 'Overseas') continue;
      const c = known.get(p.id) ?? countryOf(p.id);
      if (c) p.country = c; else (left[y] ??= []).push(p.id);
    }
    const after = JSON.stringify(pool, null, 2) + '\n';
    if (after !== before) { writeFileSync(path, after); noteSources(join(outDir, String(y), 'season.json')); }

    // retained players: the same sources, and India for anyone who is not overseas
    const tPath = join(outDir, String(y), 'teams.json'), tBefore = readFileSync(tPath, 'utf8');
    const teams = JSON.parse(tBefore) as { retained: (Pooled & { name: string })[] }[];
    for (const t of teams) t.retained = t.retained.map(p => {
      // a nation the player has in any pool or the tables beats a source's overseas flag
      const sure = nationFix(p.id, y)?.country ?? known.get(p.id);
      const overseas = sure ? sure !== 'India' : p.overseas;
      const country = sure ?? (overseas ? countryOf(p.id) : 'India');
      if (!country) (left[y] ??= []).push(p.id);
      const { id, name, country: _, overseas: __, ...rest } = p;
      return { id, name, country: country ?? 'Overseas', overseas, ...rest };
    });
    const tAfter = JSON.stringify(teams, null, 2) + '\n';
    if (tAfter !== tBefore) writeFileSync(tPath, tAfter);
  }
  return left;
}

export const COUNTRY_NOTE = 'Countries: where the season source gives none for an overseas player, the country comes from the same player in another season, or from the table in scripts/data/countries.ts (other auction lists, T20 World Cup squads, Wikidata; each entry names its source). Caribbean islands are shown as West Indies.';

function noteSources(path: string) {
  const s = JSON.parse(readFileSync(path, 'utf8')) as { sources: { notes?: string[] } };
  const notes = (s.sources.notes ??= []);
  if (notes.includes(COUNTRY_NOTE)) return;
  notes.push(COUNTRY_NOTE);
  writeFileSync(path, JSON.stringify(s, null, 2) + '\n');
}
