# IPL auction simulator

A web game where friends replay any IPL auction (2008–2027), or an all-time draft of every cricketer, against smart AI franchises, then a simulation model plays out the season to rank the squads. Just for fun, but held to three bars: **efficient, great to look at, fun to play.**

Full product spec (source of truth for features): https://claude.ai/artifact/LueLS2ZsaH6KrbwXXc1muJ

The game is called **Dugout**.

## Current state

Phases 1–3 are playable: the 2027 auction solo, on a shared screen (up to 3) and in online rooms; then the season simulator plays every squad's season 1,000 times and the results screen shows title odds, finishing positions, key players, cap races and a sample season, next to the room vote and the reality check.

- `src/engine/` — the auction engine in pure TypeScript, tested. **Build the UI on top of it; don't re-implement auction rules in components.**
- `src/room/core.ts` — `RoomCore`: engine + hammer clock + AI timing + seats + votes, with an injected scheduler. **The one implementation of game flow.** It runs on the PartyKit server (`party/server.ts`) for online rooms and in the browser (`src/client/useLocalRoom.ts`) for solo/shared play. `src/room/protocol.ts` has the messages and the public view.
- `src/components/` — the UI. `Game.tsx` renders any room view (local or online) and sends intents; `Stage.tsx` is the lot under the spotlight; `Results.tsx` the end screen.
- `src/sim/` — the season simulator (phase 3), pure TypeScript:
  - `model.ts` — `SimPlayer` profiles, venues, season format. `profileFor()` turns a squad entry into batting/bowling skills; **it's the only place to change when real stats arrive.**
  - `match.ts` — ball-by-ball T20 engine, simplified DLS, super overs. Allocation-free hot path.
  - `season.ts` — fixtures in the two-group format, side selection (keeper, ≥5 bowlers, ≤4 overseas, Impact Player), injuries, overseas availability, weather, table with NRR, playoffs, tallies. `SeasonSim` runs in chunks so the UI can stream.
  - `worker.ts` + `useSeasonSim.ts` — runs it in a Web Worker and streams summaries to the results screen.
  - Seeded from the auction log, so every device in a room gets identical odds.
- `data/seasons/2027/` — real 2027 data: 10 retained squads + purses, the 282-player register in official set order, the real 16 Dec 2026 results, season rules; `venues.json` holds the simulator's grounds, format, playoff venues and its assumptions.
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
3. **Season model** — Monte Carlo, ball-by-ball, injuries, rain/DLS, super overs, title odds per squad. ✓ (runs on placeholder ratings until real stats land)
4. **Every season + all-time draft** — past auctions with era rules and defunct teams; time-accurate stats; all-time draft mode.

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
- `grade.ts` no longer ranks squads (the season simulator does); its best XI and balance notes still feed the squad card.

## Commands

- `npm run dev` — Next.js on :3000 and PartyKit on :1999 together.
- `npm test` — vitest (engine, data integrity, room flow). Keep it green; add tests for every rule change.
- `npm run typecheck`
- `npm run sim -- <realism> <runs>` — AI-only auctions vs reality (sold count, spend, real-buyer hit rate). Re-run after changing AI logic.
- `npm run season -- <runs> <realism>` — AI-only auction, then the season simulator: title odds, average first-innings score, top players, timing. Re-run after changing the match engine; keep the first-innings average near 185/6 (Impact Player era).

## Data rules

- One folder per season: `season.json` (rules + sources), `teams.json`, `pool.json`, `results.json`. Ids are name slugs.
- A player's `status` (capped/uncapped) is **as of that auction date**, never today.
- Every season.json lists its sources and known gaps under `sources.notes`. Keep that honest when adding data.
- Ball-by-ball data for stats and the season model: Cricsheet (cricsheet.org).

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
- Retained-player ratings are placeholder tiers; pool ratings are estimated from price. Replace with real stats in phase 4. The season sim inherits this: title odds mostly reflect those tiers.
- Cricsheet (cricsheet.org) wasn't reachable from the build environment, so no real stats yet. Next step: a script that downloads IPL + T20 ball-by-ball JSON and produces per-player batting/bowling numbers as of the auction date, feeding `profileFor()`; fit venue factors from the same data.
- The 2027 fixture list isn't out: fixtures are generated in the two-group format with assumed groups and playoff venues (`venues.json` notes). All-rounders' bowling type is a stable hash until real data exists.
- DLS uses the Duckworth–Lewis model form with approximate parameters, not the official Standard Edition table.
- Nahid Rana (RR, ₹15 Cr) is in reported results but not in our copy of the register.
- AI-only sims sell ~60 players for ~₹170 Cr vs the real 68 for ₹223 Cr; tune spend upward.
- Team personalities (aggressive early, bargain hunters, loyalty) from the spec aren't in the AI yet.
- Idle humans in an online room hold every lot to the full timer; they need to pass. An auto-pass option would help.
