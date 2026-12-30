import { existsSync, readFileSync } from 'node:fs';
import type { Role } from '../../src/engine/types';
import { CANON } from './identity';
import { alike, norm, slug } from './sources';

// Whose Cricsheet record a player gets, where names alone can't say.
//
// Cricsheet's scorecards mostly give initials ("DJ Bravo"), and Indian domestic cricket has many players with
// the same name, so a name match can land on a namesake. Two things guard against it:
//   1. clash(): a player is never matched to someone whose full name, on his scorecards or in Cricsheet's name
//      register (names.csv), has another first name. Dwayne Bravo's record can't go to Darren.
//   2. PINS: players checked by hand against something other than the name: the state association, age and
//      bowling style in the official 2022 and 2026 auction lists, the role, or the teams on their scorecards.
// `npm run data:ratings` runs clash() over every line of every season and reports any it finds.

/** A name with a first name in it: not scorecard initials ("DJ Bravo"), not one word ("Bravo"). */
const spelled = (n: string) => { const w = n.trim().split(/\s+/); return w.length > 1 && !/^[A-Z]{1,5}$/.test(w[0]!) && norm(n).split(' ').filter(x => x.length > 1).length > 1; };

/** Is this person someone else: his name is spelled out somewhere, and no spelling of it fits the player's? */
export function clash(fullName: string, names: Iterable<string>): boolean {
  const F = norm(fullName).split(' ');
  if (F.length < 2 || F[0]!.length < 3) return false; // "KL Rahul", "R Vivek": nothing to compare
  let any = false;
  for (const n of names) {
    const C = norm(n).split(' ');
    if (C.join('') === F.join('')) return false;
    if (!spelled(n)) continue;
    any = true;
    const left = C.slice();
    let hits = 0;
    for (const f of F) { const i = left.findIndex(c => alike(f, c)); if (i >= 0) { left.splice(i, 1); hits++; } }
    if (hits >= 2) return false;
  }
  return any;
}

/** Cricsheet's register of the names each person goes by: https://cricsheet.org/register/names.csv (identifier,name). */
export function readNames(file: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!existsSync(file)) { console.warn(`no name register at ${file}: namesakes are only told apart by their scorecard names`); return out; }
  for (const line of readFileSync(file, 'utf8').split('\n').slice(1)) {
    const i = line.indexOf(',');
    if (i < 0) continue;
    const id = line.slice(0, i), name = line.slice(i + 1).trim().replace(/^"|"$/g, '');
    const a = out.get(id);
    if (a) a.push(name); else out.set(id, [name]);
  }
  return out;
}

/** `cs`: the Cricsheet id, or null for nobody (no record of his before that auction, or no way to tell which is his). */
interface Pin { id: string; seasons?: number[]; role?: Role; cs: string | null; why: string }
const PINS: Pin[] = [
  // The name fits someone else as well or better; he is the other one
  { id: 'harpreet-bhatia', cs: '28c78fb3', why: 'Harpreet Singh Bhatia, "H Singh" on IPL scorecards (KKR 2010, Pune Warriors 2011-12)' },
  { id: 'amit-singh', cs: '5b040b81', why: '"A Singh": right-arm medium-fast, Rajasthan Royals 2009-12' },
  { id: 'harmeet-singh-bansal', cs: '2a72fd4f', why: 'Harmeet Singh Bansal, Deccan Chargers 2009-10 and Kings XI Punjab' },
  { id: 'harmeet-singh', seasons: [2010, 2011, 2012], cs: '2a72fd4f', why: 'Harmeet Singh Bansal, before identity.ts renames him' },
  { id: 'harmeet-singh', cs: '0bf15e52', why: 'the left-arm spinner (Rajasthan Royals 2013, later the USA)' },
  { id: 'himmat-singh', seasons: [2012], cs: '28c78fb3', why: 'Harpreet Singh Bhatia, before identity.ts renames him' },
  { id: 'akash-singh', seasons: [2012], cs: '5b040b81', why: 'Amit Singh, before identity.ts renames him' },
  { id: 'rahul-sharma', cs: '5d9a1a73', why: 'the India leg-spinner, "R Sharma" (Punjab, 35 in the 2022 list); not Rahul Sharma of Nagaland' },
  { id: 'navdeep-saini', cs: '21d4e29b', why: 'the Delhi fast bowler; "N Saini" of Kings XI Punjab is Nitin Saini, a keeper' },
  { id: 'azim-kazi', cs: 'ccae927b', why: 'Maharashtra (2022 list); not Abrar Kazi of Nagaland, RCB 2011' },
  { id: 'chris-green', cs: '19b9f399', why: 'CJ Green, the off-spinner; not Cameron' },
  { id: 'kusal-perera', cs: 'f21043a5', why: 'MDKJ Perera; not KKV Perera' },
  { id: 'avishka-fernando', cs: '9550470d', why: 'WIA Fernando, the opener; not Asitha, a bowler' },
  { id: 'anirudha-joshi', cs: '40c1eeeb', why: 'Karnataka (2022 list); not Ashish Joshi of Uttarakhand' },
  { id: 'karan-sharma', cs: '39ed0d2f', why: 'Uttar Pradesh (2022 list), "KS Sharma"' },
  { id: 'aman-khan', cs: '378daa89', why: 'Aman Hakim Khan (born 23 Nov 1996, Mumbai then Puducherry in the 2022 and 2026 lists)' },
  { id: 'nitish-kumar-reddy', cs: 'aad0c365', why: 'Nithish Kumar Reddy; not Naren Reddy, also of Andhra' },
  { id: 'shivam-chauhan', cs: 'c6272773', why: 'Haryana (2022 list); not Saurav Chauhan of Gujarat' },
  { id: 'shubham-singh-rohilla', cs: 'e5e42c6b', why: 'Haryana (2022 list), "SG Rohilla"; not Shubham Singh of Chhattisgarh' },
  { id: 'shubham-sharma', seasons: [2022], cs: '3b892965', why: 'Rajasthan (2022 list), Shubham Kamal Sharma; not Shubham Sharma of Madhya Pradesh' },
  { id: 'shubham-singh', role: 'PACE', cs: '65654ac9', why: 'Jharkhand, a seamer (2022 list), Shubham Kumar Singh' },
  { id: 'shubham-singh', role: 'AR', cs: 'dd6f4040', why: 'Chhattisgarh, a leg-spinning all-rounder (2022 list)' },
  { id: 'ravi-thakur', cs: '12ac8ca5', why: 'the Himachal batter; Rakesh is of Madhya Pradesh, Ravikumar a bowler' },
  { id: 'salman-khan', cs: '25986786', why: 'the Rajasthan batter, "SF Khan"' },
  { id: 'kanwar-singh', cs: '7c2e7c17', why: 'Kanwar Abhinay Singh, the Himachal fast bowler, "KD Singh"' },
  { id: 'rishabh-chauhan', cs: 'a64608ec', why: 'Rishabh Chouhan of Madhya Pradesh (2026 list)' },
  { id: 'chintal-gandhi', cs: 'c5eff91b', why: 'the Baroda leg-spinner (2022 and 2026 lists); not Chirag Gandhi of Gujarat' },
  { id: 'shivalik-sharma', cs: '0ebaa16a', why: 'Baroda (2026 list), "SS Sharma"' },
  { id: 'aditya-sarvate', cs: '8996a9a0', why: 'the Vidarbha left-arm spinner, "AA Sarwate"' },
  { id: 'sagar-trivedi', cs: '8da6dbf1', why: 'Mumbai then Puducherry, from January 2016; "SK Trivedi" is Siddharth' },
  { id: 'abhilash-shetty', cs: '6b3fb8f8', why: 'Karnataka, from November 2026; "AR Shetty" is Adhitya, of Lancashire' },
  { id: 'r-rajkumar', cs: 'bf944ed9', why: 'Tamil Nadu (2026 list), from November 2026; Rex Rajkumar is of Manipur' },
  // The right man, under a name in Cricsheet that reads like someone else's
  { id: 'asela-gunaratne', cs: '770494eb', why: 'DAS Gunaratne (Downdegedara Asela Sampath), Sri Lanka' },
  { id: 'james-pattinson', cs: 'f752db61', why: 'JL Pattinson, Australia; Mumbai Indians 2020' },
  { id: 'jacques-snyman', cs: 'a3ae63f4', why: 'GJ Snyman (Gerrit Jacques), South Africa' },
  { id: 'javon-searless', cs: '99ed60f8', why: 'JPR Scantlebury-Searles (Javon Philip Ramon), Kolkata Knight Riders 2018' },
  { id: 'mohammad-mahmudullah', cs: 'bf1d7d3e', why: '"Mahmudullah", Bangladesh' },
  { id: 'mohammad-shaifuddin', cs: 'b3a28446', why: 'Mohammad Saifuddin, Bangladesh' },
  { id: 'carlos-brathwaite', cs: 'e342e5fb', why: 'CR Brathwaite, West Indies' },
  { id: 'hardus-viljoen', cs: 'a316d663', why: 'GC Viljoen (Gerhardus), Kings XI Punjab 2019' },
  { id: 'jimmy-neesham', cs: '9219eff0', why: 'James Neesham' },
  { id: 'jamie-overton', cs: '59559bc2', why: '"J Overton"; the register also lists his twin\'s name here' },
  { id: 'manpreet-gony', cs: 'ae78bc32', why: '"MS Gony", Manpreet Singh Grewal in the register' },
  { id: 'asad-pathan', cs: '3ae3f034', why: '"AUK Pathan", Asadulla Khan in the register' },
  { id: 'sarabjit-ladda', cs: 'fb693839', why: 'Sarbjeet Ladda' },
  { id: 'mehidy-hasan-miraz', cs: 'c58b0108', why: 'Mehedi Hasan Miraz' },
  { id: 'muhammed-sharafuddeen', cs: '518d090c', why: 'the Kerala all-rounder, just "Sharafuddeen"' },
  { id: 'tom-balkin', cs: '61c4f340', why: 'Thomas Balkin' },
  { id: 'aniket-choudhary', cs: '18e6906e', why: 'the Rajasthan left-arm seamer, "A V Choudhary" (RCB 2017)' },
  { id: 'axar-patel', cs: '2e171977', why: 'spelled Akshar Rajesh Patel in the 2015 squads' },
  // No record before the auction: the only namesakes in it are other people
  { id: 'finn-allen', seasons: [2021], cs: null, why: 'his first T20 on Cricsheet is a month after the auction; "FA Allen" is Fabian' },
  { id: 'mayank-rawat', seasons: [2022], cs: null, why: 'Delhi, 22 (2022 list), first match December 2024; "M Rawat" is Mahesh' },
  { id: 'saurabh-dubey', seasons: [2021, 2022, 2023, 2024, 2025], cs: null, why: 'the Vidarbha left-arm seamer (2022 list), first match May 2026; Saurabh Dubey of Uttar Pradesh played in 2016, Shubham Dubey bats' },
  { id: 'anshuman-hooda', cs: null, why: '"AH Hooda" is Ashish Hooda' },
  { id: 'himanshu-singh', seasons: [2025], cs: null, why: 'two spinners of that name in the list, neither with a match by then' },
  { id: 'ramesh-kumar', cs: null, why: 'no match of his; Rohit Kumar is of Himachal' },
  { id: 'amit-kumar', seasons: [2026], cs: null, why: 'Jharkhand leg-spinner, born 2002 (2026 list), first match November 2026; the others bat for Himachal or played in Bangladesh in 2013' },
  { id: 'aniketh-reddy', cs: null, why: 'Girinath Reddy and "AM Reddy" are of Andhra' },
  { id: 'abhay-choudhary', cs: null, why: '"A Choudhary" is Aniket' },
  { id: 'anirudh-singh', seasons: [2027], cs: null, why: 'a Rajasthan batter (2027 list); "Anirudh Singh" in Cricsheet is Hyderabad\'s, born 1980, Deccan Chargers 2010 and since retired' },
  { id: 'k-ajay-singh', cs: null, why: 'Kangabam Singh of Manipur is Priyojit, not Ajay' },
  // Two players of the same name fit, and nothing we have says which
  { id: 'shivam-sharma', seasons: [2023, 2024], cs: null, why: 'Delhi\'s off-spinner (Kings XI Punjab 2014) or Uttar Pradesh\'s left-arm spinner: both were in the 2022 list' },
  { id: 'ankit-kumar', cs: null, why: 'Haryana\'s, or Delhi\'s (2026 list), who has no record' },
  { id: 'shubham-sharma', seasons: [2023], cs: null, why: 'Rajasthan\'s or Madhya Pradesh\'s' },
];

/** The pin for a player going into season S: a Cricsheet id, null for nobody, undefined when his name may be matched. */
export function pinned(name: string, S: number, role?: Role): string | null | undefined {
  const id = CANON.get(slug(name))?.id ?? slug(name);
  const his = PINS.filter(p => p.id === id && (!p.role || p.role === role));
  const pin = his.find(p => p.seasons?.includes(S)) ?? his.find(p => !p.seasons);
  return pin && pin.cs;
}
