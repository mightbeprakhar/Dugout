# IPL auction simulator

A web game where friends replay any IPL auction (2008–2027), or an all-time draft of every cricketer, against smart AI franchises, then a simulation model plays out the season to rank the squads. Just for fun, but held to three bars: **efficient, great to look at, fun to play.**

Full product spec (source of truth for features): https://claude.ai/artifact/LueLS2ZsaH6KrbwXXc1muJ

The game is called **Dugout**.

## Current state

Phases 1–3 are playable, and phase 4 has started: seven auctions (2014, 2018, 2022, 2023, 2024, 2025, 2027) can be replayed solo, on a shared screen (up to 3) and in online rooms, with each era's teams (Delhi Daredevils, Kings XI Punjab), purses, overseas caps and Right to Match. Then the season simulator plays every squad's season 1,000 times on real IPL numbers as of that auction (Cricsheet ball-by-ball) and the results screen shows title odds, finishing positions, key players, cap races and a sample season, next to the room vote and the reality check.

- `src/engine/` — the auction engine in pure TypeScript, tested. **Build the UI on top of it; don't re-implement auction rules in components.**
- `src/room/core.ts` — `RoomCore`: engine + hammer clock + AI timing + seats + votes, with an injected scheduler. **The one implementation of game flow.** It runs on the PartyKit server (`party/server.ts`) for online rooms and in the browser (`src/client/useLocalRoom.ts`) for solo/shared play. `src/room/protocol.ts` has the messages and the public view.
- `src/components/` — the UI. `Game.tsx` renders any room view (local or online) and sends intents; `Stage.tsx` is the lot under the spotlight; `Results.tsx` the end screen.
- `src/sim/` — the season simulator (phase 3), pure TypeScript:
  - `model.ts` — `SimPlayer` profiles, venues, season formats (`groups` of 5, or an 8-team `roundRobin`). `profileFor()` turns a squad entry into batting/bowling skills, from the season's `stats.json` when the player has IPL history, else from the rating.
  - `match.ts` — ball-by-ball T20 engine, simplified DLS, super overs. Allocation-free hot path.
  - `season.ts` — fixtures (two groups, round robin, or neutral venues as in 2022), side selection (keeper, ≥5 bowlers, ≤4 overseas, Impact Player), injuries, overseas availability, weather, table with NRR, playoffs, tallies. `SeasonSim` runs in chunks so the UI can stream.
  - `worker.ts` + `useSeasonSim.ts` — runs it in a Web Worker and streams summaries to the results screen.
  - Seeded from the auction log, so every device in a room gets identical odds.
- `src/data/load.ts` — seasons are loaded lazily, one chunk each (`loadSeason(year)`, then `getSeason`/`getSeasonModel`). `data/seasons/index.json` is the always-bundled catalog the pickers read. Server, scripts and tests import `src/data/all.ts`, which registers every season synchronously. In components use `useSeason(year)` (`src/client/useSeason.ts`).
- `data/seasons/<year>/` — `season.json` (rules, RTM, sources + notes), `teams.json` (retained squads, purses, RTM cards), `pool.json`, `results.json` (real buyers/prices), `sim.json` (format, home grounds, playoff venues, Impact Player), `stats.json` (per-player IPL record and skills before that auction), `bundle.ts` (imports them for the lazy chunk). 2027 is the real register in official set order; others are built by the data pipeline. `data/venues.json` holds every ground.
- `scripts/data/` — the pipeline that builds past seasons and every `stats.json` from public mirrors (see `scripts/data/README.md`). Re-run with `npm run data:seasons -- <sources-dir>`.
- `docs/prototype/index.html` — the original single-file prototype, kept for reference.

## Room model

- Clients only send intents (`ClientMsg`). The room validates them (franchise ownership, host-only controls) and broadcasts a `RoomView`.
- The view never contains AI limits, market values or the RNG state. Squads are rebuilt on the client from season data + the log (`src/lib/squads.ts`).
- The heavy part of the view (`auction`) is only sent when `auctionRev` changes; bids send just the lot and clock.
- Bids carry the amount the client saw; a stale amount is refused, so two people pressing at once don't push the price up twice.
- When no human can still bid on a lot (all passed, away, or can't afford it) and no human leads, the lot is settled among the AI at once.
- Members have a stable id per device (localStorage), so a dropped connection rejoins as the same person. The host role moves to another online member if the host leaves.
- Snapshots: online rooms save to PartyKit storage; solo saves to localStorage. A restored auction comes back paused.

## Build phases (from the spec)

1. **The 2027 auction, solo vs AI** — broadcast-quality visuals, motion and sound. ✓
2. **Play together** — online rooms (PartyKit), shared-screen play for up to 3, voting, results cards. ✓
3. **Season model** — Monte Carlo, ball-by-ball, injuries, rain/DLS, super overs, title odds per squad. ✓
4. **Every season + all-time draft** — past auctions with era rules and defunct teams; time-accurate stats; all-time draft mode. *In progress: 7 seasons, RTM, real stats done; 2008–13, 2015–17, 2019–21, 2026 and the all-time draft to do.*

## Stack

Next.js (App Router) + TypeScript + Tailwind + Framer Motion; Canvas/WebGL for backgrounds; Web Audio for sound; PartyKit for rooms (phase 2); season sim in a Web Worker (phase 3); Vercel hosting.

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
- `settings.realism` (0–1): 1 = AI franchises chase what they really bought at about the real price (≈77% of real buys land with the real team in sims); 0 = free market. If a human takes a real target, the AI looks for a replacement in the same role.
- **Right to Match**: when a lot is hammered and the player's `prevTeam` has RTM cards left, `closeLot()` puts the lot in status `rtm` instead of selling. Stages: `claim` (previous team says yes/no) → `raise` (2025 rules, `rules.rtm.finalRaise`: the winning bidder may raise once) → `match`. Drive it with `rtmActor()`/`rtmDecide()`, `aiRtmAction()` for AI teams, or `settleRtm()` to resolve automatically. `nextLot()` refuses while a lot is `open` or `rtm`. RoomCore gives a human `RTM_MS` to decide and defaults to no.
- `grade.ts` no longer ranks squads (the season simulator does); its best XI and balance notes still feed the squad card.

## Commands

- `npm run dev` — Next.js on :3000 and PartyKit on :1999 together.
- `npm test` — vitest (engine, data integrity, room flow). Keep it green; add tests for every rule change.
- `npm run typecheck`
- `npm run sim -- <realism> <runs> [season]` — AI-only auctions vs reality (sold count, spend, real-buyer hit rate). Re-run after changing AI logic.
- `npm run season -- <runs> <realism> [season]` — AI-only auction, then the season simulator: title odds, average first-innings score, top players, timing. Re-run after changing the match engine; keep the first-innings average near 185/6 for 2025/2027 (Impact Player era); older seasons land around 172–176.
- `npm run data:seasons -- <sources-dir>` — rebuild past seasons, `stats.json` files and the catalog from the source mirrors.

## Data rules

- One folder per season: `season.json` (rules + sources), `teams.json`, `pool.json`, `results.json`, `sim.json`, `stats.json`, `bundle.ts`; add the year to `loaders` in `src/data/load.ts`, to `src/data/all.ts` and to the catalog. Ids are name slugs.
- Stats must only use matches **before** the auction season (`stats.json` `last < season`; a test enforces it).
- A player's `status` (capped/uncapped) is **as of that auction date**, never today.
- Every season.json lists its sources and known gaps under `sources.notes`. Keep that honest when adding data.
- Ball-by-ball data for stats and the season model: Cricsheet, via a public GitHub mirror (cricsheet.org itself isn't reachable from the build environment).

## Hard constraints

- **No real player photos or team logos** scraped from the web — they're owned by the IPL/BCCI/agencies. Use our own illustrated player cards; team colours + short names instead of logos.
- Must be smooth on a mid-range Android phone: 60 fps animations, first screen < 2 s on mobile data, respect `prefers-reduced-motion`.
- Big touch targets on phones; keyboard shortcuts on desktop (Space = bid, P = pass, S = sim set, Esc = pause).

## Look and feel

Indigo night hall, brass for money, floodlight cream for the spotlight, ball red for the hammer (tokens in `src/app/globals.css`). Big Shoulders Display for names and numbers, Onest for text. The auction paddle (`Paddle` in `src/components/ui.tsx`) is the signature shape. The canvas backdrop (`Backdrop.tsx`) is tinted by the leading team. All sound is synthesised in `src/lib/sound.ts`.

## Season model calibration

`D0`, the ball weights and the phase multipliers in `src/sim/match.ts` are tuned so an average first innings is ~186/6 and top batters land around 550–650 runs. `FORM` adds day-to-day variance so favourites win ~60% of games, not more. Change them only with `npm run season` before and after, and keep `tests/sim.test.ts` green.

## Known gaps

- `bidSteps` in 2027 `season.json` are approximate — verify against official rules.
- Stats use IPL matches only (no other T20 leagues), so players new to the IPL fall back to a rating estimated from price. Skills are era-relative (scaled to each season's league averages). Venue factors are still hand-set, not fitted.
- Past pools: 2014, 2018 and 2024 contain only the players who were sold, with estimated base prices and generated sets; 2022 and 2023 hold players who went under the hammer, not the full register. 2024 retentions are derived from who played for each team. 2014/2018 RTM card counts are approximate.
- Missing seasons: 2008–2013 and 2015–2017 (Deccan Chargers, Kochi, Pune Warriors, Gujarat Lions, Rising Pune), 2019–2021, and the 2026 auction (no results source found).
- Fixture lists are generated: assumed groups and playoff venues for group seasons (`sim.json` notes). All-rounders without stats get a stable hash for bowling type.
- DLS uses the Duckworth–Lewis model form with approximate parameters, not the official Standard Edition table.
- Nahid Rana (RR, ₹15 Cr) is in reported results but not in our copy of the register.
- AI-only sims sell ~60 players for ~₹170 Cr vs the real 68 for ₹223 Cr; tune spend upward.
- Team personalities (aggressive early, bargain hunters, loyalty) from the spec aren't in the AI yet.
- Idle humans in an online room hold every lot to the full timer; they need to pass. An auto-pass option would help.
