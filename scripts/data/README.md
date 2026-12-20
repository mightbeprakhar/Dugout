# Season data pipeline

`build-seasons.ts` builds every past season in `data/seasons/<year>/`, the `stats.json` for every season (2027 included), and the catalog `data/seasons/index.json`. The 2027 register, retentions and results are hand-curated and are not overwritten; only its `stats.json` is. Each `stats.json` line also lists `teams`, the franchises the player played for before that season (most recent last), which feeds the "Ex-" chip and the AI's loyalty.

```bash
npm run data:seasons -- <sources-dir> [2008,2011,...]
npm run data:calibrate -- [2008,2011,...]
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

Cricsheet data is © Cricsheet, released under the Open Data Commons Attribution License; the mirror repackages it unchanged. The auction CSVs are community-compiled from press reports; each season's `season.json` lists its sources and known gaps under `sources.notes`.

## How it works

- `sources.ts` — CSV reader, name normalising, Cricsheet reader (per person, per season: batting, bowling by phase, stumpings; league totals), and `matchPerson()`, which links an auction name to a Cricsheet person by name agreement plus context (seasons played, franchise).
- `sources.ts` also builds each season's card numbers per player: innings and batting position (from when he arrives at the crease), 50s/100s and high score, boundaries, dot balls, runs and balls by phase, best bowling figures, catches (caught-and-bowled counts) and stumpings.
- `skills.ts` — `sheet()` sums those into the career stat sheet before the auction plus `ls`, the most recent season before it, with short keys and zeros left out (keys listed in ARCHITECTURE.md). `skillsFor()` turns a player's IPL record **before the auction season** into batting and bowling skills: recent seasons weigh more (`WEIGHTS`), indices are relative to that season's league averages, and small samples shrink toward a prior from role and the register (base price, status, set: `priorRating()` in `src/engine/rating.ts`), never the sale price. `BAT_MID` / `BOWL_MID` (env overrides) set where an average player lands; they were tuned so 2025/2027 seasons average ~186/6 in the first innings.
- `build-seasons.ts` — where a source has no base price or status, `preAuction()` estimates them from the IPL record and nationality; generated sets and lot order sort by base price and record. The real buyer is only used to tell namesakes apart (identity, not quality). One config per season (`CONFIGS` for 2014, 2018 and 2022–2025, `LEDGER_CONFIGS` for the others; any config with `ledger` is built from the ledger) (purses, overseas caps, squad sizes, RTM cards, formats, sources, notes), team names and colours by era (DD → DC, KXIP → PBKS), name aliases, set generation for pools without an official order, and the writers. Seasons with partial retention lists add players Cricsheet shows playing for the franchise either side of the auction. Groups are read from the real fixtures. It also writes each season's `bundle.ts` and the catalog.
- `calibrate.ts` — the era scoring fit described above.
