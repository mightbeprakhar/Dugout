# Dugout Fantasy: where the scores come from

Two sources, read only by the Worker's `Feed` Durable Object (`party/fantasy.ts`, `src/fantasy/feed.ts`). Browsers never talk to either.

| | CricketData.org | Cricsheet |
|---|---|---|
| Used for | live scores, XIs, the schedule | the final score of every match |
| State | **switched off** | on |
| Licence | their terms, below | Open Data Commons Attribution: credited on the site |

## CricketData.org's terms (read on 31 December 2026)

From cricketdata.org's Terms of Use and its pricing and Fantasy API pages. This is our reading, not legal advice.

- The terms give a licence for **personal, non-commercial** use. Nothing on the site may be republished, displayed or used on another web site or service **without their written permission**.
- Another of their pages says the Fantasy API is "designed for you to be able to run a Fantasy Cricket PLATFORM". The two don't agree, and the terms are what binds, so we need their yes in writing.
- The Fantasy endpoints this feed needs (scorecard, squad) are described as **paid-plan only**. An older notice says one costs 10 of the free plan's 100 daily credits, and 1 on a paid plan.
- Forbidden outright: several accounts for more free credits, and calling from many addresses. There is a "fair use" policy.
- Nothing is said about caching, or about how long data may be kept.

**So the live feed stays off** until both of these are true:

1. CricketData.org (contact@cricketdata.org) has said yes in writing to: a free, public fantasy game, showing scores and points from their data, cached on our server.
2. There is a paid plan.

### Switching it on

1. Keep their answer somewhere safe, and note its date here.
2. `npx wrangler secret put CRICKETDATA_KEY`
3. In `wrangler.jsonc` set `"CRICKETDATA": "on"`. The key alone does nothing: the Worker needs both.
4. `npm run deploy:party`
5. On `/fantasy/admin` set the plan and the IPL 2027 series id.
6. **Before the season, check one real answer of each kind against `src/fantasy/cricketdata.ts`.** Nothing in it has ever been run against the real API: the shapes come from their published samples, and the tests use made-up answers.

### Without it

Everything works except scores during a match: teams still lock at the start, and points arrive when Cricsheet publishes the match. An admin can enter XIs and scorecards by hand on `/fantasy/admin`. Fixtures are pasted in on the same page (the IPL hadn't announced them when this was written).

## The call budget (`src/fantasy/budget.ts`)

The limit is a setting: 100, 2,000 or 10,000 calls a day, counted from midnight UTC. Ten are kept for retries. The rest of a day goes: one for the schedule, one or two a match for the XIs around the toss, and everything left as scorecard calls, shared evenly over the match time still to come. Every call is counted and saved *before* it is made, so a crash can only make us spend less.

| Plan | Scorecard costs | One match | Double-header |
|---|---|---|---|
| 100 | 10 | about 7 looks | about 6 looks between the two |
| 100 | 1 (if the fantasy calls ever cost 1) | every 2 to 3 min | every 5 min each |
| 2,000 | 1 | every 30 s | every 30 s |
| 10,000 | 1 | every 15 s | every 15 s |

## Cricsheet

Once a day, and every three hours on match days or while a match is waiting for its ball-by-ball, the feed asks for `recently_added_7_male_json.zip` (0.3 MB, conditional request) and takes the IPL matches in it. Each one replaces the live card. If the points differ, the old card is kept and the match says "Points corrected after the match". Cricsheet makes no promise about how soon a match appears.

## Players

`data/fantasy/players-<year>.json` (built by `npm run data:fantasy`) has every player of the season's real squads with his Cricsheet id. CricketData's ids can't be known without calling it, so its players are matched by name within their side (`src/fantasy/names.ts`, other spellings in `data/fantasy/names.json`) and the id is remembered. A name that fits nobody, or two people, is never guessed at: it waits on `/fantasy/admin`.
