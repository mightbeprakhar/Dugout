# IPL auction simulator

A web game where friends replay any IPL auction (2008–2027), or an all-time draft of every cricketer, against smart AI franchises, then a simulation model plays out the season to rank the squads. Just for fun, but held to three bars: **efficient, great to look at, fun to play.**

The game is called **Dugout**.

## Current state

Phases 1–3 are playable, and phase 4 is mostly done: every IPL auction from 2008 to 2027 can be replayed solo, on a shared screen (up to 3) and in online rooms, with each era's teams (Deccan Chargers, Kochi Tuskers, Pune Warriors, Gujarat Lions, Rising Pune, Delhi Daredevils, Kings XI Punjab), purses (dollar auctions converted to rupees), overseas caps and Right to Match. Then the season simulator plays every squad's season 1,000 times on real IPL numbers as of that auction (Cricsheet ball-by-ball), in that season's format (8, 9 or 10 teams; semi-finals up to 2010; South Africa 2009, UAE 2020) and scoring like that season really did and the results screen shows title odds, finishing positions, key players, cap races and a sample season, next to the room vote and the reality check.

- `src/engine/` — the auction engine in pure TypeScript, tested. **Build the UI on top of it; don't re-implement auction rules in components.**
- `src/engine/personality.ts` — each franchise's bidding style (tempo, stars, loyalty to former players, youth, overseas, thrift, favourite roles, pace), measured from what it really did in every auction since 2008. `taste()` scales the AI's free-market valuation; `hesitation()` and `reaction()` set how readily it walks away and how fast it bids. Defunct names map to their franchise (DD→DC, KXIP→PBKS). Former teams come from `stats.json` `teams` as `PoolPlayer.played`.
- `src/room/core.ts` — `RoomCore`: engine + hammer clock + AI timing + seats + votes, with an injected scheduler. **The one implementation of game flow.** It runs on the room server (`party/server.ts`: a PartyServer `Server` subclass, one Cloudflare Durable Object per room code, routed by `routePartykitRequest` at `/parties/auction-room/<code>`; config in `wrangler.jsonc`) for online rooms and in the browser (`src/client/useLocalRoom.ts`) for solo/shared play. `src/room/protocol.ts` has the messages and the public view.
- `src/engine/retention.ts` — the retention round. `SeasonData.retention` holds the season's rules (`RetentionRules` from `season.json` `retention`) and last season's squads (`squads.json`, one `TeamSquad` per franchise with contract salaries and what really happened to each player). `checkRetention()` prices a list of kept players (mini: contract salaries; mega: `pickCosts()`, the slabs in pick order, keyed by players retained or capped players retained, with `cost` saying whether a real retention costs his slab, the higher of slab and real price, or his real price) and returns purse, slots, overseas, RTM cards and rule errors; the exact real list is always allowed. Each team's `capLakh` is its real purse plus its real retentions' cost, so real choices give the real purse. `aiRetention()` is the AI's choice (real at realism ≥ 0.5, else on value). `applyRetentions(base, choices)` returns the season the auction runs on: new retained lists, purses and RTM cards; really-kept players who were released join the pool in a set for their role and status, with a base price from players of their status and rating (`fresh`); kept players leave the pool and the results, and their real buyers' roles go into `realGone` so the AI looks for a replacement. It is memoised, so `auctionData(base, state)` (in `auction.ts`) is cheap: **every engine call after the retention round takes the effective season, never the base one.** `createAuction(base, settings, seed, retentions?)` stores the choices in `AuctionState.retentions` (and `PublicAuction.retentions`, so clients rebuild the same season).
- `src/engine/rating.ts` — a player's rating as of the auction: `ratingFromSkills()` from his IPL record (`stats.json` `bat`/`bowl`, attached to the pool as `PoolPlayer.skill`), else `priorRating()` from what the register says (base price, capped/uncapped, role, marquee set). `freeMarketValue()` turns a rating into the AI's free-market price; `marketScale()` fits that curve to the season's purses and open slots.
- `src/components/` — the UI. `Game.tsx` renders any room view (local or online) and sends intents; `Stage.tsx` is the lot under the spotlight; `Results.tsx` the end screen (its Likely XI is in batting order: `src/lib/battingOrder.ts` uses each player's usual batting position from `stats.json`, blended toward a role default when he has few innings). `PlayerSheet.tsx` is the full player card (bottom sheet on phones, side panel from `lg`), opened with `usePlayerCard()(id)` from the lot card's "Full card" button, the `I` key, and every player row in Up next, Squad, Hammer log and Results. What it shows comes from `cardFor()` in `src/lib/playerCard.ts`: rating, the role's headline numbers (the line under the lot's name), batting, bowling, fielding and last-season form, and the "Ex-" teams.
- `src/sim/` — the season simulator (phase 3), pure TypeScript:
  - `model.ts` — `SimPlayer` profiles, venues, season formats (`groups` of 5, or an 8-team `roundRobin`). `profileFor()` turns a squad entry into batting/bowling skills, from the season's `stats.json` when the player has IPL history, else from the rating.
  - `match.ts` — ball-by-ball T20 engine, simplified DLS, super overs. Allocation-free hot path.
  - `season.ts` — fixtures (two groups, round robin of 8 or 9, or neutral venues as in 2009, 2020–22), playoffs (semis or qualifiers), side selection (keeper, ≥5 bowlers, ≤4 overseas, Impact Player), injuries, overseas availability, weather, table with NRR, playoffs, tallies. `SeasonSim` runs in chunks so the UI can stream.
  - `worker.ts` + `useSeasonSim.ts` — runs it in a Web Worker and streams summaries to the results screen.
  - Seeded from the auction log, so every device in a room gets identical odds.
- `src/data/load.ts` — seasons are loaded lazily, one chunk each (`loadSeason(year)`, then `getSeason`/`getSeasonModel`). `data/seasons/index.json` is the always-bundled catalog the pickers read. Server, scripts and tests import `src/data/all.ts`, which registers every season synchronously. In components use `useSeason(year)` (`src/client/useSeason.ts`).
- `data/seasons/<year>/` — `season.json` (rules, RTM, retention rules, sources + notes), `squads.json` (last season's squads for the retention round, from `npm run data:squads -- <sources-dir>`; empty for 2008), `teams.json` (retained squads, purses, RTM cards), `pool.json`, `results.json` (real buyers/prices), `sim.json` (format, home grounds, playoff venues, Impact Player), `stats.json` (per-player IPL record and skills before that auction), `bundle.ts` (imports them for the lazy chunk). 2027 is the real register in official set order; others are built by the data pipeline. `data/venues.json` holds every ground.
- `scripts/data/` — the pipeline that builds past seasons and every `stats.json` from public mirrors (see `scripts/data/README.md`). Re-run with `npm run data:seasons -- <sources-dir> [years]`, then `npm run data:calibrate`.
- `data/photos/` — `ids.json` (players with a photo, bundled with the portrait), `credits.json` (photographer, licence, source; only the credits page loads it), `overrides.json` (fix a wrong match: `qid`, `file`, `skip`, or `top` for the crop).
- `docs/prototype/index.html` — the original single-file prototype, kept for reference.

## Room model

- Clients only send intents (`ClientMsg`). The room validates them (franchise ownership, host-only controls) and broadcasts a `RoomView`.
- The view never contains AI limits, market values or the RNG state. Squads are rebuilt on the client from season data + the log (`src/lib/squads.ts`).
- The heavy part of the view (`auction`) is only sent when `auctionRev` changes; bids send just the lot and clock.
- Bids carry the amount the client saw; a stale amount is refused, so two people pressing at once don't push the price up twice.
- When no human can still bid on a lot (all passed, away, or can't afford it) and no human leads, the lot is settled among the AI at once.
- Members have a stable id per device (localStorage), so a dropped connection rejoins as the same person. The host role moves to another online member if the host leaves.
- Auto-pass (online only, never on a shared screen): a player can switch it on from the menu; it passes on every lot unless the player is starred (★ in Up next, kept on that device and sent to the room, never in the view) or the team still needs the role (`needsRole`, under `ROLE_MIN`). A player who neither bids nor passes for `AWAY_LOTS` (3) lots in a row goes on away auto-pass, which passes on everything until they act again. Both show on the team's board row; the player gets a bar with Stop / I’m back. A team that leads the lot is never auto-passed.
- Skipping ahead asks first with an in-app dialog: "Skip to the results" always, "Skip the rest of this set" only when a human team is below the squad minimum (`src/lib/skip.ts`).
- Retention round (`settings.retentions === 'pick'`, the room default): `start()` goes to stage `retention`, with each human franchise's real choices as its draft. `retain` and `lock` are validated on the server (franchise ownership, players on its books, `checkRetention` errors). Online rooms get `RETENTION_MS` (3 min); the host can add time (`retentionClock`, up to 15 min) or end it. When everyone locks or time runs out, unlocked franchises get their real choices, AI franchises `aiRetention()` (seeded from the auction seed, so repeatable), and the room moves to `reveal` with every team's final choices in `RoomView.retention.final`. The host's `begin` starts lot 1. Drafts are private: `view(includeAuction, memberId)` puts only that member's franchise's draft in `retention.drafts` (a shared screen sees all its franchises), and `party/server.ts` sends each connection its own view during the round.
- Snapshots: online rooms save to the Durable Object's storage (`this.ctx.storage`); solo saves to localStorage. A restored auction comes back paused.

## Build phases (from the spec)

1. **The 2027 auction, solo vs AI** — broadcast-quality visuals, motion and sound. ✓
2. **Play together** — online rooms (PartyServer on Cloudflare), shared-screen play for up to 3, voting, results cards. ✓
3. **Season model** — Monte Carlo, ball-by-ball, injuries, rain/DLS, super overs, title odds per squad. ✓
4. **Every season + all-time draft** — past auctions with era rules and defunct teams; time-accurate stats; all-time draft mode. *Done: all 20 seasons, RTM, real stats, era scoring. To do: the all-time draft.*

## Stack

Next.js (App Router) + TypeScript + Tailwind + Framer Motion; Canvas/WebGL for backgrounds; Web Audio for sound; PartyServer on Cloudflare Workers + Durable Objects for rooms, `partysocket` on the client; season sim in a Web Worker (phase 3); Vercel hosting.

## Engine contract (read before touching gameplay)

- `createAuction(data, settings, seed)` → `AuctionState`. State is **plain JSON**: persist it, send it over the network, resume it.
- The engine **mutates** the state you pass. In React, keep it in a ref or reducer and clone (`structuredClone`) before setting state.
- The engine has **no clock**. The caller owns timing:
  - On each bid, reset the hammer timer (suggested 5 s normal / 3 s fast / 1.6 s turbo; 0.6× in the accelerated round).
  - While `aiWantsToBid()` is true, call `aiStep()` after a random 0.2–0.7× timer delay so AI bids feel human.
  - When the timer runs out, call `closeLot()`, show SOLD/UNSOLD, then `nextLot()`.
  - Skip-ahead buttons use `simulateLot()` / `simulateUntil(stop)`.
- In multiplayer the **room server** runs the engine and the clock; clients only send "bid" intents. All randomness comes from the seeded RNG in state, so replays are deterministic.
- Money is **integer lakh** everywhere (100 lakh = 1 crore). Format for display only.
- **No hindsight.** `results.json` (what really happened at the auction) feeds only the AI's realism anchoring in `aiLimitsFor()` (who chases whom, near what price), plus the explicit reality features: the opt-in "what really happened" line on the lot card (off by default, menu toggle), the results screen's steal/overpay check, the RTM AI's sense of worth and the "missed real targets" replacement logic, each weighted by realism. It must never feed ratings (`estimateRating`), sim profiles (`profileFor`), the player card or anything else on screen, the free-market value or interest at realism 0, or the pipeline's base prices, statuses, set order and skill priors. At realism 0 the auction is identical with or without `results.json`; `tests/hindsight.test.ts` empties it and checks every rating, profile, card and realism-0 auction.
- `settings.realism` (0–1): 1 = AI franchises chase what they really bought at about the real price (≈65–75% of real buys land with the real team in sims); 0 = free market from pre-auction ratings only. If a human takes a real target, the AI looks for a replacement in the same role. Each franchise's personality (`personality.ts`) tilts the market part of its valuations and its bid timing.
- How realism works in `aiLimitsFor()`: realism counts for more on lots that were real bidding wars (`war`, from the real price over the base price), so a ₹20 Cr sale is chased hard while a base-price sale stays mostly free market. On a real bidding war an underbidder (a rival with the purse for it) values the player just under the real price, so the real buyer has to pay near it. Both are firm bidders on those lots (`lot.aiFirm`, no hesitation). In round 1 a franchise keeps slots, overseas places and part of its purse (`PURSE_KEEP`) for its upcoming real targets instead of filling up on early lots. All of it scales with realism and is off at 0. `MARKET_SHARE` (0.6) is the share of the season's open purse the free-market curve spends. At 0.7, `npm run sim -- 0.7 20` lands within ~10% of the real sold count and spend in every season (2027: 64 of 67 sold, ₹188 Cr of ₹208 Cr).
- **Right to Match**: when a lot is hammered and the player's `prevTeam` has RTM cards left, `closeLot()` puts the lot in status `rtm` instead of selling. Stages: `claim` (previous team says yes/no) → `raise` (2025 rules, `rules.rtm.finalRaise`: the winning bidder may raise once) → `match`. Drive it with `rtmActor()`/`rtmDecide()`, `aiRtmAction()` for AI teams, or `settleRtm()` to resolve automatically. `nextLot()` refuses while a lot is `open` or `rtm`. RoomCore gives a human `RTM_MS` to decide and defaults to no.
- `grade.ts` no longer ranks squads (the season simulator does); its best XI and balance notes still feed the squad card.

## Commands

- `npm run dev` — Next.js on :3000 and the room server (`wrangler dev`) on :8787 together. The client finds the room server at `NEXT_PUBLIC_ROOM_HOST`, else `<page host>:8787`.
- `npm run typecheck` checks the app and, with Workers types, the room server (`party/tsconfig.json`).
- `npm test` — vitest (engine, data integrity, room flow). Keep it green; add tests for every rule change.
- `npm run typecheck`
- `npm run sim -- <realism> <runs> [season]` — AI-only auctions vs reality (sold count, spend, real-buyer hit rate). Re-run after changing AI logic.
- `npm run season -- <runs> <realism> [season]` — AI-only auction, then the season simulator: title odds, average first-innings score, top players, timing. Re-run after changing the match engine; each season should land near its real average first innings (`sim.json` `scoring.firstInnings`).
- `npm run data:seasons -- <sources-dir> [years]` — rebuild past seasons, `stats.json` files and the catalog from the source mirrors.
- `npm run data:photos -- [--only id,id]` — find freely licensed player photos on Wikimedia Commons (needs commons/upload.wikimedia.org, www.wikidata.org and en.wikipedia.org); cached in `.cache/photos`, misses listed in `.cache/photos/misses.txt`; `--offline` rebuilds from the cache only. Photos are cropped around the face (face-api in headless Chromium via Playwright); no clear face, a tiny one or a group shot means no photo. Wikimedia's image server rate-limits hard: run it from a home connection if it blocks you.
- `npm run data:calibrate -- [years]` — fit each season's scoring shift so its simulated first innings matches the real one. Re-run after rebuilding data or changing the match engine.

## Data rules

- One folder per season: `season.json` (rules + sources), `teams.json`, `pool.json`, `results.json`, `sim.json`, `stats.json`, `bundle.ts`; add the year to `loaders` in `src/data/load.ts`, to `src/data/all.ts` and to the catalog. Ids are name slugs.
- Stats must only use matches **before** the auction season (`stats.json` `last < season`; a test enforces it).
- `stats.json` keys are short and left out when zero: `m` matches, `i` innings, `r` runs, `bf` balls faced, `o` outs, `hs` high score, `h50`/`h100`, `f4`/`s6`, `df` dot balls faced, `bp` [runs, balls] in powerplay, middle and death, `pos` average batting position, `bb` balls bowled, `rc` runs conceded, `w` wickets, `db` dot balls bowled, `bw`/`br` best figures, `wp` [runs, balls] conceded by phase, `ct` catches, `st` stumpings, `ls` the last season's headline numbers (`y` year), plus the model's `bat`/`bowl`/`bowlType`/`keeper`/`teams`.
- `results.json` is read by the engine's realism code and the reality features only (see "No hindsight" above). Where the pipeline has to estimate something the register doesn't give (an old base price, capped status), it estimates it from the IPL record and nationality, never from the sale price.
- A player's `status` (capped/uncapped) is **as of that auction date**, never today.
- Every season.json lists its sources and known gaps under `sources.notes`. Keep that honest when adding data.
- Ball-by-ball data for stats and the season model: Cricsheet, via a public GitHub mirror (cricsheet.org itself isn't reachable from the build environment).

## Hard constraints

- **Player photos only from Wikimedia Commons under free licences** (CC0, CC BY, CC BY-SA, public domain, GODL-India), fetched by `npm run data:photos` (`scripts/data/photos.ts`) into `public/players/<id>.webp`, with every photographer and licence in `data/photos/credits.json`, listed on `/credits`. Never agency, IPL or BCCI photos. Players without a free photo keep our illustrated card (`Portrait.tsx`). A test checks every photo is credited and freely licensed.
- **No team logos**: they're the franchises' trademarks. Team colours + short names instead.
- Must be smooth on a mid-range Android phone: 60 fps animations, first screen < 2 s on mobile data, respect `prefers-reduced-motion`.
- Big touch targets on phones; keyboard shortcuts on desktop (Space = bid, P = pass, S = sim set, I = full player card, Esc = pause / close the card or dialog).
- No layout shift when a lot changes: the name block reserves two lines and the record table keeps one height.

## Look and feel

A broadcast-graphics look in the style of mid-2010s TV cricket graphics: dark, techy and restrained. It is our own design, with no league, sponsor or broadcaster logos. The reference mockups are `docs/design/auction-laptop.dc.html` (1440×900) and `docs/design/auction-phone.dc.html` (390×844).

**Tokens** (`@theme` in `src/app/globals.css`)
- Page: `linear-gradient(180deg, #070b26 0%, #050819 45%, #020309 100%)`, two faint floodlight glows (rgba(110,140,255,.14) at 22% 0, .10 at 80% 4%) and scan lines on the lower third. `Backdrop.tsx` draws it as one fixed CSS layer, with no canvas and no animation.
- Text `fg` #ffffff, `fg-2` #c4d6ff (secondary), `muted` #8fb0e8.
- `cyan` #29b6ff: labels, sub-labels, frame lines, the timer.
- `amber` #e8b53a: only "Going once / Going twice", warnings (a role below its squad minimum, an overpay) and the table end brackets.
- `blue` #1f74d6: primary buttons and selected states. `good` #6fe3b4: a steal, an online player.
- Surfaces: `panel` rgba(10,18,58,.78), `row` rgba(24,36,96,.72), `rule` rgba(120,170,255,.18), `frame` rgba(41,182,255,.6), `slot` #0b1240.
- Type: Rajdhani 500/600/700 (`@fontsource/rajdhani`) everywhere. The body is uppercase with 0.04em letter spacing and tabular numbers; long helper text uses the `.copy` class (sentence case).
- Corners are square. The only cuts are the chamfers: `--cut` (18px on laptops, 14px on phones) for panels, `--cut-btn` (16px / 12px) for primary buttons. There is no gloss, glow, pill or gradient on money.
- Contrast: all text reaches 4.5:1. `src/lib/teamInk.ts` lightens dark franchise colours for text on dark rows (`teamInk`, e.g. DC → #7d9dff, KKR → #b48cff) and picks readable text for team-coloured blocks (`teamFill`); `tests/look.test.ts` checks every franchise of every season.

**Components** (`src/components/ui.tsx`; the CSS classes live in `@layer components` so Tailwind utilities can override them)
- `FramePanel` / `.frame`: the panel with the cyan frame line and chamfered top-right and bottom-left corners. An `::after` draws the diagonal edges.
- `BTable` + `BRow` / `.btable .bhead .brow`: a broadcast table with a blue gradient header row, translucent body rows and 3px amber end brackets. `cols` sets one grid template for the header and every row. `BRow fill` paints a row in a team colour (the leader on the purse board, the latest bid); rows sharing a `slide` id slide the fill between them. `BRow mine` adds the inset 3px left edge in your team colour.
- `Button`: `primary` (blue, chamfered), `secondary` (1.5px cyan border), `quiet`. `IconButton`: a 44px square with a cyan border. All touch targets are at least 44px.
- `PhotoFrame`: 2px cyan corner brackets, top-left and bottom-right, 6px outside the photo. Portraits are 4:5 with square corners.
- `HeaderBar` + `Wordmark`: "DUGOUT" at 34px/700 with 0.14em spacing, a two-line cyan sub-label, a right-hand slot, and `FadeRule` (the 2px cyan line that fades in the middle). `Footer`: a thin cyan rule and a small wordmark. `SectionTitle`: a 26px title with a cyan sub-label. `BottomBar`: the fixed start bar on the setup and lobby screens.
- The hammer timer (`HammerTimer` in `Stage.tsx`) is a segmented bar: 30 segments on laptops, 20 on phones, 3px gaps. It is repainted from `requestAnimationFrame` without React renders.

**Auction screen**
- Laptop: three columns, 330px | 1fr | 300px with a 24px gap and 32px page padding.
  - Left: the purse board.
  - Centre: the set line, the lot card with the role's record table (`recordFor` in `src/lib/playerCard.ts`), the current-bid panel, the timer, Bid and Pass, and your squad's role counts.
  - Right: the bidding war (7 rows), then the tabs for Up next, squads and the hammer log.
- Phone: the same pieces stacked: the lot card, a four-column record table, the bid panel, the timer, the last 3 bids, and a purse table showing your team and the two most relevant others. Bid and Pass are fixed at the bottom.
- SOLD / UNSOLD is a FramePanel stamp in the buyer's colour (grey when unsold) that fades in over the lot card.

**Motion** is light: the leader highlight slides, numbers change with a short fade, and lots slide in. `MotionConfig reducedMotion="user"` (`Providers.tsx`) and a CSS rule turn movement off under prefers-reduced-motion. All sound is synthesised in `src/lib/sound.ts`.

## Season model calibration

`D0`, the ball weights and the phase multipliers in `src/sim/match.ts` set the shape of an innings (tuned to ~186/6 with top batters around 550–650 runs). On top of that each season has an era shift (`sim.json` `scoring.shift`, added to batter-minus-bowler on every ball) fitted by `npm run data:calibrate` to that season's real average first innings: from ~150 in 2009 to ~196 in 2026 (2027 uses 2026's). `FORM` adds day-to-day variance so favourites win ~60% of games, not more. Change them only with `npm run season` before and after, and keep `tests/sim.test.ts` green.

## Known gaps

- `bidSteps` in 2027 `season.json` are approximate — verify against official rules.
- Stats use IPL matches only (no other T20 leagues), so players new to the IPL get the register prior (base price, status, role, set), which can't tell a breakout domestic star from a squad filler; 2008 has no earlier IPL, so every 2008 rating is that prior. We have no ages. Skills are era-relative (scaled to each season's league averages). Venue factors are still hand-set, not fitted.
- Pools: only 2025 and 2026 have the official list with sets and lot order. 2021–2024 have every player who went under the hammer. 2008–2020 have the sold players plus the unsold players our sources name (`scripts/data/unsold.ts`): the ledger's UNSOLD rows (all of 2008), Wikipedia's named unsold players, and, where Wikipedia says replacements had to come from the unsold pool (2011, 2012, 2014, 2015, 2018), that season's replacements. 2009, 2010, 2013, 2016 and 2017 still have no unsold players; the full lists are on iplt20.com and in ESPNcricinfo articles, which this pipeline can't reach. Base prices are estimated where missing. Sets and order are generated for all but 2025–2027.
- Retentions: 2009–2013 and 2015–2017 combine the ledger with players Cricsheet shows playing for the franchise the season before and after (so under contract at the auction). Anyone the ledger lists in that auction, as a replacement or as a post-auction signing is left out (2011: Gayle and Ganguly are unsold in the pool, not retained). Retained players who never played are missing there, and so are uncapped players who joined a new franchise outside the auction without a ledger entry (most of 2011's Kochi and Pune signings).
- Purses: 2009–2010, 2012–2013 and 2015–2017 are estimates (real spend plus headroom); 2008 gives everyone ₹24 Cr; 2011 is the $9M cap less retentions. 2014 RTM cards follow Wikipedia; 2018's follow the rule (five retentions and RTMs combined).
- Retention round: contract salaries come from the previous auction and the ledger's retention and trade prices; 274 salaries across 2009–2014 (mostly uncapped players in the derived squads) are missing and set at the minimum price, and capped/uncapped status is guessed from salary for players with no auction listing near that season (most in 2026–2027, where later lists don't exist yet). Working caps differ from the official cap where our salaries are incomplete or a team made in-season signings (listed in each `season.json` note); 2023 and 2027 have no verified official cap. 2025 uses each real retention's agreed price, which fits eight teams exactly; Delhi and Kolkata's real purses imply slab deductions. Ages aren't in our sources, so the AI's own retention choices ignore age. A player who left the IPL can't be released into the pool. Squad and overseas limits for old seasons are widened to fit what really happened.
- Fixture lists are generated. Groups are read from the real fixtures (2011 had no closed groups, so it's approximated). All-rounders without stats get a stable hash for bowling type. Scorecard initials are replaced by full names from `scripts/data/names.ts` (Wikidata, Wikipedia, the ledger); 25 lesser-known domestic players still show initials because no reachable source gives their full name (listed in `scripts/data/README.md`), and a few players known by their initials keep them (MS Dhoni, KL Rahul).
- Players: one id and one name across seasons (`scripts/data/identity.ts`); every pool and retained player has a real country (`scripts/data/countries.ts`, sourced per player). Players with the same name who are different people keep separate ids (`-2`); a few same-name pairs in different eras (Ravi Teja 2021/2024, Prince Rai 2026) are kept apart because no source says they are one man. Only nations our sources disagree on were checked by hand, so a namesake mix-up in a source's nationality column could still slip through.
- DLS uses the Duckworth–Lewis model form with approximate parameters, not the official Standard Edition table.
- Nahid Rana (RR, ₹15 Cr) is in reported results but not in our copy of the register.
- `ratingFromSkills()` is generous to all-rounders and ignores form (2025: Moeen Ali 88, Maxwell 86 vs Buttler 76), so free-market AI overpays veteran all-rounders. Worth refitting against real prices of players with records (fit, not feed).
- At realism 0.7 the mini auctions with the wildest prices still land a little under real spend (2021, 2024, 2026, 2027 at 87–90%): the biggest real prices (Siddharth Joon ₹19.75 Cr with no IPL games) are far above anything the pre-auction record supports, so only the real buyer and the underbidder chase them. 2014 and 2018 sell ~90% of the real count.
- Personalities only shape the free-market part of AI valuations, so at realism 1 they show mostly in rivalries and timing; at realism 0 every team still spends most of its purse in the first third of lots.
