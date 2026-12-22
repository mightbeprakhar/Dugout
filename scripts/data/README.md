# Season data pipeline

`build-seasons.ts` builds every past season in `data/seasons/<year>/`, the `stats.json` for every season (2027 included), and the catalog `data/seasons/index.json`. The 2027 register, retentions and results are hand-curated and are not overwritten; only its `stats.json` is. Each `stats.json` line also lists `teams`, the franchises the player played for before that season (most recent last), which feeds the "Ex-" chip and the AI's loyalty.

```bash
npm run data:seasons -- <sources-dir> [2008,2011,...]
npm run data:calibrate -- [2008,2011,...]
npm run data:countries   # player identities and countries only, no rebuild
npm run data:squads -- <sources-dir>   # last season's squads and retention rules (after any rebuild)
npm run data:seasons -- <sources-dir> draft  # only the draft's inputs: data/season-ends.json, data/peaks.json, data/rating-checklist.json
npm run data:ratings -- <sources-dir>  # only what ratings read, in place, after a change to the rating model
npm run data:draft       # the all-time draft's pools in data/draft/ (after any rebuild)
```

`build-draft.ts` turns the season folders into the all-time draft: `data/draft/peak/` (every player at his best three years of T20 cricket, from `data/peaks.json`) and `data/draft/<year>/` (everyone as he was that season). How peaks and "as of" versions are chosen is in ARCHITECTURE.md, "All-time draft".

The `draft` step also writes `data/rating-checklist.json`, the players public record puts at the top (IPL Player of the Season, Orange and Purple Caps, the all-time top ten run-scorers and wicket-takers), which `npm run fit:ratings` and `tests/rating.test.ts` check the ratings against. The rating model and its constants are in ARCHITECTURE.md, "Ratings"; after a rebuild, run `npm run fit:ratings`, paste the printed SCALE and CURVE into `src/engine/rating.ts` if they moved, then run `data:ratings` (retained players' ratings go through the curve), the `draft` step and `data:draft`.

The second step fits each season's scoring shift (`sim.json` `scoring.shift`) so the simulator's average first innings matches the real one from Cricsheet; rebuilding keeps the last fitted shift. Then run `npm test`, `npm run typecheck`, and `npm run season -- 1000 0.7 <year>` for any season you changed.

A full rebuild does not reproduce every committed register exactly: a few seasons have hand fixes the pipeline doesn't make (2017 KKR retaining Suryakumar Yadav, the lot order in some seasons without an official order, and a few seasons whose retained, sold or pool counts differ by one player). When only the rating model changed, don't rebuild: `npm run data:ratings` (`rate-lines.ts`) rewrites the rating fields of every committed line and the retained players' `ratingEstimate`s marked `byRecord`, and leaves everything else alone.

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
- `names.ts` — full names for players our sources only give as scorecard initials, each with its source (Wikidata, Wikipedia, the ledger and its alias table), merged into the display-name table; the scorecard form still finds the Cricsheet record. Players known by their initials (MS Dhoni, KL Rahul, RP Singh, JP Duminy, VVS Laxman, T Natarajan, VRV Singh) keep them. Still initials, no full name found: B Surya, BR Sharath, E Sanketh, G Aniketh Reddy, G Periyasamy, J Syed Mohammad, JJ Basson, KK Jiyas, KM Asif, LR Chethan, M Hemanth Reddy, M Venkatesh, PA Abdul, PA Reddy, R Rajkumar, R S Ambrish, R Samarth, S Ajith Ram, S Sooraj Varma, SDNV Prasad, T Ravi Teja. The 2027 files are hand-built; only their display names follow this table (ids stay).

Cricsheet data is © Cricsheet, released under the Open Data Commons Attribution License; the mirror repackages it unchanged. The auction CSVs are community-compiled from press reports; each season's `season.json` lists its sources and known gaps under `sources.notes`.

## All T20 cricket (cricsheet.org)

The all-T20 ratings read Cricsheet's own downloads (cricsheet.org/downloads), unzipped into `<sources-dir>/t20/<folder>`:

| Folder | Download | Competition | Covered from |
|---|---|---|---|
| `ipl` | `ipl_male_json.zip` | Indian Premier League | 2008 |
| `t20s` | `t20s_male_json.zip` | Men's T20 internationals (split into full members and associates) | 2005 |
| `sma` | `sma_male_json.zip` | Syed Mushtaq Ali Trophy | 2015/16 |
| `bbl` | `bbl_male_json.zip` | Big Bash League | 2011/12 |
| `psl` | `psl_male_json.zip` | Pakistan Super League | 2016 |
| `cpl` | `cpl_male_json.zip` | Caribbean Premier League | 2013 |
| `sat` | `sat_male_json.zip` | SA20 | 2023 |
| `ilt` | `ilt_male_json.zip` | International League T20 | 2023 |
| `mlc` | `mlc_male_json.zip` | Major League Cricket | 2023 |
| `ntb` | `ntb_male_json.zip` | T20 Blast | 2014 |
| `lpl` | `lpl_male_json.zip` | Lanka Premier League | 2020 |
| `bpl` | `bpl_male_json.zip` | Bangladesh Premier League | 2012 |

```bash
for c in ipl t20s sma bbl psl cpl sat ilt mlc ntb lpl bpl; do curl -sfO https://cricsheet.org/downloads/${c}_male_json.zip && unzip -qo ${c}_male_json.zip -d <sources-dir>/t20/$c; done
```

The Hundred (100-ball) and women's cricket are left out. Data © Cricsheet, Open Data Commons Attribution License. Downloaded 21 Dec 2026 (latest match 19 Dec 2026).

## How it works

- `sources.ts` — CSV reader, name normalising, Cricsheet reader (per person, per season: batting, bowling by phase, stumpings; league totals), and `matchPerson()`, which links an auction name to a Cricsheet person by name agreement plus context (seasons played, franchise).
- `sources.ts` also builds each season's card numbers per player: innings and batting position (from when he arrives at the crease), 50s/100s and high score, boundaries, dot balls, runs and balls by phase, best bowling figures, catches (caught-and-bowled counts) and stumpings.
- `skills.ts` — `sheet()` sums those into the IPL career stat sheet before the auction plus `ls`, the most recent season before it, with short keys and zeros left out (keys listed in ARCHITECTURE.md). `skillsFor()` turns the IPL record **before the auction season** into skills; it now only feeds the register estimates (`preAuction()`: base price, status and lot order where a source has none, with the midpoints they were first made with, `REGISTER_MID`, so the registers stay put). The skills the game uses come from `t20Skills()`: a player's all-T20 record from `t20.ts`, impact per ball turned into skill points (`BAT_K`, `BOWL_K`) around `BAT_MID` / `BOWL_MID` (where an IPL-average player lands), and shrunk toward a prior from role and the register (base price, status, set: `priorRating()` in `src/engine/rating.ts`, never the sale price) by sample size: half weight at 140 balls faced or 170 bowled, with balls outside the IPL counting 0.8 each. `ph` holds per-phase adjustments (±0.08 at most, shrunk at 400 balls). The constants (env overrides) were tuned so established IPL players keep about the spread they had with IPL-only skills, and the scoring shifts stay small.
- `t20.ts` — every player's T20 record across competitions as of an auction date (header comment has the full method). Per ball, batting impact = runs above the environment plus the run value of a wicket (7.5 / 6 / 3 in the powerplay, middle, death) times dismissals below it; bowling the reverse; both divided by the environment's runs per ball. The environment is the competition-season-phase average **from matches before the auction date** (`envAt`). `leagueFactors()` measures each competition's gap δ to the IPL from players with an IPL season Y and matches in that competition from 1 March of Y to the end of February of Y+1 (so the form that earned the contract isn't counted), both with 60+ balls, weighted by harmonic balls, shrunk toward `PRIOR` (worth 2,500 balls); every auction gets its own factors from pairs before its date. For ratings only (`rate.ts`), `ratingImpact()` measures a batter against the average for the phase **and the balls he has already faced** (`settledAt()`, from matches before the date) and counts a run the same in every phase. `recordAt()` sums a player's matches before the date with recency weights (`recency()`: full weight for the last 12 months, then 0.75, 0.55, …) and subtracts δ from every ball outside the IPL. T20Is between two full members are `T20I`; any other T20I is `T20IA` (its own factor). The build writes `data/league-factors.json` (method, matches per competition, and per season every factor with its raw gap, pairs, players and harmonic balls) and each season's `t20.json`.
- Matching players to Cricsheet beyond the IPL (`findT20` in build-seasons.ts): name agreement, then context before the auction: T20Is for his country, the Mushtaq Ali Trophy for an Indian (never for an overseas player unless he also played T20Is for his country, like Nikhil Chaudhary), matches in the last three years. Initials alone never settle a common Indian surname, a player we could not link to an IPL record is never matched to someone who has played the IPL (unless the full name is exactly his), and ties match nobody. `T20_ID` pins the registry id for nicknames and namesakes (Gus Atkinson is "AAP Atkinson", Kusal and Kamindu Mendis), each checked against the player's T20I side and teams.
- `build-seasons.ts` — where a source has no base price or status, `preAuction()` estimates them from the IPL record and nationality; generated sets and lot order sort by base price and record. The real buyer is only used to tell namesakes apart (identity, not quality). One config per season (`CONFIGS` for 2014, 2018 and 2022–2025, `LEDGER_CONFIGS` for the others; any config with `ledger` is built from the ledger) (purses, overseas caps, squad sizes, RTM cards, formats, sources, notes), team names and colours by era (DD → DC, KXIP → PBKS), name aliases, set generation for pools without an official order, and the writers. Seasons with partial retention lists (2009–2017) add players Cricsheet shows playing for the franchise the season before and again that season. Retained means contracted before the auction: anyone the ledger has in that auction (sold or unsold), as a replacement or as a post-auction signing is left out, matched by ledger id so namesakes stay apart. Groups are read from the real fixtures. It also writes each season's `bundle.ts` and the catalog.
- `build-squads.ts` — the retention round's data. For each season from 2009 it writes `squads.json`: every franchise's squad at the end of the season before (the previous auction's buys at their prices, plus its retained players on the contract the ledger gives for that season or the one they were already on; players traded in before the auction on their new contract; CSK and RR in 2018 from their 2015 squads, SRH in 2013 from Deccan's), each player's role, overseas flag and capped status as of the auction (`STATUS` fixes the two our sources get wrong), and what really happened (kept, released, traded, left). It writes the season's `retention` rules into `season.json` (`RULES` for the mega auctions, `MINI_CAP` for official mini caps, each with its source) and notes the gaps. Each team's working cap is its real purse plus its real retentions' cost. In mega seasons a player our sources keep with the team but without a retention price is marked `free` (not a real retention: costs nothing in the real choices).
- `identity.ts` — one id and one name per player across all seasons. Our sources spell some players differently from season to season (Pat/Patrick Cummins, Sheldon Cottrel, Mohd. Shami, K.S. Bharat, Zahir Khan Pakten), which split one player into two ids with two records. `GROUPS` lists each player's id, the name shown (his Wikipedia/ESPNcricinfo spelling, or the latest official list) and the other ids sources produced; `unifyPlayers()` renames them in pool, teams, results and stats after a build. Where a season then has him twice it keeps one: the auction entry over a retention (2011: Manoj Tiwary was in the auction, not retained by KKR), one of two retentions (2015 Abu Nechim Ahmed), one of two pool entries (2026 Yarra Prithviraj). It also gives the 2024 uncapped Mohammad Kaif his own id (he shared one with the India batter) and fixes Allah Ghazanfar's role in 2023. Five scorecard-initial names got full names from a web search: Azhar Bilakhia, Love Ablish, Krishnakant Upadhyay, Mohnish Mishra and Krishnappa Gowtham.
- `countries.ts` — real countries where a season source has none. Every pool player had a country or an "Overseas" placeholder; `fillCountries()` runs at the end of a build (and alone as `npm run data:countries`, which rewrites only the pools and notes). It takes the player's country from any other season first, then from `COUNTRIES`, a table of 185 players with the source of each: other auction lists (2022 full list, 2023, the ledger's nationality column), T20 World Cup squads 2007–2024, the IPL player table to 2017, and Wikidata for the last 22. `WRONG_NATION` corrects players a source gives the wrong nation, which also fixes their overseas flag: ten overseas players the ledger lists as Indian (Stuart Broad 2011, Owais Shah, Jerome Taylor 2009, …) and Bavanaka Sandeep, an Indian listed as overseas in 2021. Caribbean islands are shown as West Indies. Retained players get a country too (India unless overseas). A nation the player has in another season beats a source that falls back to India (Josh Philippe, Matt Kelly and Maheesh Theekshana were Indian in one season). It adds a note to each `season.json` it changed, and the season tests fail on any "Overseas" left or a country that disagrees with the overseas flag.
- `calibrate.ts` — the era scoring fit described above.
