# Dugout Fantasy

Free to play: no money, no prizes. Rules for players are on `/fantasy/rules`, which reads them from the same numbers the server uses. Where the scores come from, and why the live feed is off, is in [fantasy-feed.md](fantasy-feed.md).

## The practice season

`/fantasy?mode=practice` plays IPL 2026 again from Cricsheet, sixty times faster, through the same feed, call budget, corrections, locks and tables as the real thing. An hour of the season is a minute, so a match is over in about four and a match day comes round every 24. A hundred bots play along with random teams that keep every rule.

- Everyone shares one season. Accounts are the real ones; teams, leagues and tables are separate.
- It stands still when nobody has had it open for ten minutes, and carries on from the same moment.
- Two season days after the final (about 48 minutes) it starts over: teams and leagues go, names stay. The admin page can start it over too.
- An auction league can start with fewer than four people there: computer clubs fill the empty places.
- It closes by itself on the day in `"PRACTICE"` in `wrangler.jsonc` (27 March 2027), because it shares one free allowance with the real season. `"off"` closes it now.

`tests/fantasy-practice.test.ts` runs the whole of it in about ten seconds: all 74 matches, a hundred bots, twelve people using the site's own requests, and an auction league with a trade and a pickup. It checks that every point is Cricsheet's after correction, that a save is accepted one millisecond before the start and refused at it, that no day goes over the call budget, and that every table matches one worked out separately from the ball-by-ball.

## Does it fit the free plans?

For 5,000 people a day on a day with two matches. Limits are from Cloudflare's pages for [Workers](https://developers.cloudflare.com/workers/platform/limits/) and [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/), read in December 2026. Rows were measured by running such a day on the real code; requests are counted from what the pages ask for, and depend on how people behave.

| A day | Allowed free | Used | How |
|---|---|---|---|
| Worker requests | 100,000 | about 70,000 | 14 each: two sockets, own teams and saves, prices, tables |
| Durable Object requests | 100,000 | about 40,000 | 8 each: tables and prices are cached for everyone, and pings don't count |
| Rows written | 100,000 | about 11,000 | one a saved team, about 400 for scores. The day everyone joins: about 21,000 |
| Rows read | 5,000,000 | under 150,000 | |
| Object time | 13,000 GB-s | about 10,000 | the game awake most of the day, the feed about six hours |
| Vercel | 100 GB a month | about 2 GB for first visits | 400 KB each, then cached; scores never touch Vercel |

Two of these matter:

- **Worker requests** run out first, at about 7,000 people a day.
- **Object time** is shared with auction rooms. A busy evening of both could reach it.

If a limit is hit, Cloudflare refuses requests until midnight UTC, auction rooms included. The $5 a month Workers plan raises all of them well past this. Watch the numbers on the Cloudflare dashboard in the first week.

The practice season on its own, with somebody there all day: about 32,000 rows written and 4,900 GB-s.

What keeps it small: scores go out over one sleeping WebSocket rather than by polling; tables are read again at most every five minutes, spread out; rows already read stay in memory.

## Accounts

- Without signing in: a name, a secret kept on the device, and a 16-character backup code shown once.
- Google sign-in (optional) shows only when it is set up: `GOOGLE_CLIENT_ID` on the Worker (`npx wrangler secret put GOOGLE_CLIENT_ID`), the same id as `NEXT_PUBLIC_GOOGLE_CLIENT_ID` on Vercel, and the site's address as an authorised JavaScript origin in Google's console. Only a hash of the Google account number is kept: no email, no name, no picture.
- Reported names wait on `/fantasy/admin`.

## Before the season

1. `npx wrangler secret put FANTASY_ADMIN_KEY` (12 characters or more), and `PHOTO_REVIEW_KEY` on Vercel: `/fantasy/admin?key=…` needs both.
2. `npm run deploy:party`
3. Paste the fixtures on `/fantasy/admin` once the IPL has announced them.
4. `npm run data:fantasy` if squads have changed, then commit and deploy both again.
5. For live scores: the steps in [fantasy-feed.md](fantasy-feed.md). Without them, points arrive after each match.
