# Season data pipeline

`build-seasons.ts` builds every past season in `data/seasons/<year>/`, the `stats.json` for every season (2027 included), and the catalog `data/seasons/index.json`. The 2027 register, retentions and results are hand-curated and are not overwritten; only its `stats.json` is.

```bash
npm run data:seasons -- <sources-dir>
```

Then run `npm test`, `npm run typecheck`, and `npm run season -- 1000 0.7 <year>` for any season you changed.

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
| `IPLAuctionData` | [kalilurrahman/IPLAuctionData](https://github.com/kalilurrahman/IPLAuctionData) | `IPLPlayerAuctionData.csv` | Sold players and prices 2013–2022 (2014, 2018 pools) |
| `jprakashkce_IPL_2022-AuctionAnalysis` | [jprakashkce/IPL_2022-AuctionAnalysis](https://github.com/jprakashkce/IPL_2022-AuctionAnalysis) | `ipl_2022_dataset.csv` | 2022 auction: base prices, buyers, retentions |
| `Yashmenaria1_IPL-Data-Exploration` | [Yashmenaria1/IPL-Data-Exploration](https://github.com/Yashmenaria1/IPL-Data-Exploration) | `iplauction2023.csv` | 2023 auction |
| `kumawatmanish05_IplAuction_2024Analysis` | [kumawatmanish05/IplAuction_2024Analysis](https://github.com/kumawatmanish05/IplAuction_2024Analysis) | `Auction2024.csv` | 2024 auction (sold players only) |
| `souvik1053_IPL-2025-Mega-Auction-Dataset` | [souvik1053/IPL-2025-Mega-Auction-Dataset](https://github.com/souvik1053/IPL-2025-Mega-Auction-Dataset) | `IPL 2025 Mega Auction Dataset/ipl_2025_auction_players.csv` | 2025 auction results |
| `Venu200723_ipl-auction` | [Venu200723/ipl-auction](https://github.com/Venu200723/ipl-auction) | `data/ipl2025.json`, `data/ipl2026.json` | 2025 register order, base prices, retentions, purses, RTM cards |

Cricsheet data is © Cricsheet, released under the Open Data Commons Attribution License; the mirror repackages it unchanged. The auction CSVs are community-compiled from press reports; each season's `season.json` lists its sources and known gaps under `sources.notes`.

## How it works

- `sources.ts` — CSV reader, name normalising, Cricsheet reader (per person, per season: batting, bowling by phase, stumpings; league totals), and `matchPerson()`, which links an auction name to a Cricsheet person by name agreement plus context (seasons played, franchise).
- `skills.ts` — `skillsFor()` turns a player's IPL record **before the auction season** into batting and bowling skills: recent seasons weigh more (`WEIGHTS`), indices are relative to that season's league averages, and small samples shrink toward a prior from role and rating. `BAT_MID` / `BOWL_MID` (env overrides) set where an average player lands; they were tuned so 2025/2027 seasons average ~186/6 in the first innings.
- `build-seasons.ts` — one config per season (purses, overseas caps, squad sizes, RTM cards, formats, sources, notes), team names and colours by era (DD → DC, KXIP → PBKS), name aliases, set generation for pools without an official order, and the writers.
