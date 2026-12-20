# Season data pipeline

`build-seasons.ts` builds every past season in `data/seasons/<year>/`, the `stats.json` for every season (2027 included), and the catalog `data/seasons/index.json`. The 2027 register, retentions and results are hand-curated and are not overwritten; only its `stats.json` is. Each `stats.json` line also lists `teams`, the franchises the player played for before that season (most recent last), which feeds the "Ex-" chip and the AI's loyalty.

```bash
npm run data:seasons -- <sources-dir> [2008,2011,...]
npm run data:calibrate -- [2008,2011,...]
npm run data:countries
```

The second step fits each season's scoring shift (`sim.json` `scoring.shift`) so the simulator's average first innings matches the real one from Cricsheet; rebuilding keeps the last fitted shift. Then run `npm test`, `npm run typecheck`, and `npm run season -- 1000 0.7 <year>` for any season you changed.

## Sources

Clone each repository into `<sources-dir>` under the folder name shown. They are public GitHub repositories. We only read their data files; never run their code. A shallow, blobless clone is enough:

```bash
git clone --depth 1 --filter=blob:none --no-checkout https://github.com/<owner>/<repo> <folder>
git -C <folder> checkout HEAD -- <path>
```

| Folder | Repository | File(s) | Used for |
|---|---|---|---|
| `cs/` | [ritesh-ojha/IPL-DATASET](https://github.com/ritesh-ojha/IPL-DATASET) | `zip/ipl_json.zip`, unzipped into `cs/` | Cricsheet ball-by-ball JSON for every IPL match 2008–2026: player stats, skills, bowling phases |
| `ritesh-ojha_IPL-DATASET` | same | `csv/2024_players_details.csv` | Bowling styles (pace/spin) |
| `Akshitha133_ipl-moneyball` | [Akshitha133/ipl-moneyball](https://github.com/Akshitha133/ipl-moneyball) | `data/ipl_auction_cleaned_v2.csv` | The auction ledger 2008–2026: sold, unsold, retained, drafted and traded players with base and final prices (USD before 2014). Its `documentation/data_sources.md` lists the iplt20.com and Wikipedia pages behind each season. Every season except 2014, 2018, 2022 and 2025 is built from it |
| `vinayak1998_IPL_stats` | [vinayak1998/IPL_stats](https://github.com/vinayak1998/IPL_stats) | `Project/ipl-data-till-2017/Player.csv` | Country and bowling style by scorecard name for players up to 2017 (the Kaggle IPL SQLite players table): overseas status and pace/spin in the early seasons |
| `IPLAuctionData` | [kalilurrahman/IPLAuctionData](https://github.com/kalilurrahman/IPLAuctionData) | `IPLPlayerAuctionData.csv` | Sold players and prices 2013–2022 (2014, 2018 pools) |
| `jprakashkce_IPL_2022-AuctionAnalysis` | [jprakashkce/IPL_2022-AuctionAnalysis](https://github.com/jprakashkce/IPL_2022-AuctionAnalysis) | `ipl_2022_dataset.csv` | 2022 auction: base prices, buyers, retentions |
| `souvik1053_IPL-2025-Mega-Auction-Dataset` | [souvik1053/IPL-2025-Mega-Auction-Dataset](https://github.com/souvik1053/IPL-2025-Mega-Auction-Dataset) | `IPL 2025 Mega Auction Dataset/ipl_2025_auction_players.csv` | 2025 auction results |
| `Venu200723_ipl-auction` | [Venu200723/ipl-auction](https://github.com/Venu200723/ipl-auction) | `data/ipl2025.json`, `data/ipl2026.json` | 2025 and 2026 official lists (set order, base prices), retentions, purses, RTM cards |

Two hand-curated files sit next to the CSVs:

- `unsold.ts` — unsold players at the 2008–2020 auctions beyond the ledger's UNSOLD rows, each list with the Wikipedia page it comes from (`List_of_<year>_Indian_Premier_League_personnel_changes`). Where a season's page says replacements had to come from the unsold pool (2011, 2012, 2014, 2015, 2018), that season's ledger replacements count as unsold too. Not covered: the full unsold lists on iplt20.com and in the ESPNcricinfo "sold and unsold" articles those pages cite (not reachable from the build machine), so 2009, 2010, 2013, 2016 and 2017 have no unsold players and the others only the named ones. `season.json` `sources.unsold` and `sources.notes` say which, per season.
- `names.ts` — full names for players our sources only give as scorecard initials, each with its source (Wikidata, Wikipedia, the ledger and its alias table), merged into the display-name table; the scorecard form still finds the Cricsheet record. Players known by their initials (MS Dhoni, KL Rahul, RP Singh, JP Duminy, VVS Laxman, T Natarajan, VRV Singh) keep them. Still initials, no full name found: AA Bilakhia, B Surya, BR Sharath, E Sanketh, G Aniketh Reddy, G Periyasamy, J Syed Mohammad, JJ Basson, K Upadhyay, KK Jiyas, KM Asif, L Ablish, LR Chethan, M Hemanth Reddy, M Venkatesh, MD Mishra, PA Abdul, PA Reddy, R Rajkumar, R S Ambrish, R Samarth, S Ajith Ram, S Sooraj Varma, SDNV Prasad, T Ravi Teja. The 2027 files are hand-built; only their display names follow this table (ids stay).

Cricsheet data is © Cricsheet, released under the Open Data Commons Attribution License; the mirror repackages it unchanged. The auction CSVs are community-compiled from press reports; each season's `season.json` lists its sources and known gaps under `sources.notes`.

## How it works

- `sources.ts` — CSV reader, name normalising, Cricsheet reader (per person, per season: batting, bowling by phase, stumpings; league totals), and `matchPerson()`, which links an auction name to a Cricsheet person by name agreement plus context (seasons played, franchise).
- `sources.ts` also builds each season's card numbers per player: innings and batting position (from when he arrives at the crease), 50s/100s and high score, boundaries, dot balls, runs and balls by phase, best bowling figures, catches (caught-and-bowled counts) and stumpings.
- `skills.ts` — `sheet()` sums those into the career stat sheet before the auction plus `ls`, the most recent season before it, with short keys and zeros left out (keys listed in ARCHITECTURE.md). `skillsFor()` turns a player's IPL record **before the auction season** into batting and bowling skills: recent seasons weigh more (`WEIGHTS`), indices are relative to that season's league averages, and small samples shrink toward a prior from role and the register (base price, status, set: `priorRating()` in `src/engine/rating.ts`), never the sale price. `BAT_MID` / `BOWL_MID` (env overrides) set where an average player lands; they were tuned so 2025/2027 seasons average ~186/6 in the first innings.
- `build-seasons.ts` — where a source has no base price or status, `preAuction()` estimates them from the IPL record and nationality; generated sets and lot order sort by base price and record. The real buyer is only used to tell namesakes apart (identity, not quality). One config per season (`CONFIGS` for 2014, 2018 and 2022–2025, `LEDGER_CONFIGS` for the others; any config with `ledger` is built from the ledger) (purses, overseas caps, squad sizes, RTM cards, formats, sources, notes), team names and colours by era (DD → DC, KXIP → PBKS), name aliases, set generation for pools without an official order, and the writers. Seasons with partial retention lists (2009–2017) add players Cricsheet shows playing for the franchise the season before and again that season. Retained means contracted before the auction: anyone the ledger has in that auction (sold or unsold), as a replacement or as a post-auction signing is left out, matched by ledger id so namesakes stay apart. Groups are read from the real fixtures. It also writes each season's `bundle.ts` and the catalog.
- `countries.ts` — real countries where a season source has none. Every pool player had a country or an "Overseas" placeholder; `fillCountries()` runs at the end of a build (and alone as `npm run data:countries`, which rewrites only the pools and notes). It takes the player's country from any other season first, then from `COUNTRIES`, a table of 185 players with the source of each: other auction lists (2022 full list, 2023, the ledger's nationality column), T20 World Cup squads 2007–2024, the IPL player table to 2017, and Wikidata for the last 22. `WRONG_NATION` corrects players a source gives the wrong nation, which also fixes their overseas flag: ten overseas players the ledger lists as Indian (Stuart Broad 2011, Owais Shah, Jerome Taylor 2009, …) and Bavanaka Sandeep, an Indian listed as overseas in 2021. Caribbean islands are shown as West Indies. It adds a note to each `season.json` it changed, and the season tests fail on any "Overseas" left or a country that disagrees with the overseas flag.
- `calibrate.ts` — the era scoring fit described above.
