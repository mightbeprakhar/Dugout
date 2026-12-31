# Dugout

An IPL auction night you play with friends. Replay any IPL auction from 2008 to 2027 live against AI franchises, each with that year's teams (Deccan Chargers, Kochi Tuskers, Rising Pune and the rest), purses and Right to Match rules: solo, on one shared screen, or online with everyone on their own phone.

## Play locally

```bash
npm install
npm run dev
```

That starts the web app on http://localhost:3000 and the room server (a Cloudflare Worker running PartyServer, via `wrangler dev`) on port 8787. Solo and shared-screen play work without the room server; online rooms need it.

To play online rooms with phones on the same Wi‑Fi, open `http://<your-computer's-LAN-IP>:3000` on the phones. The app looks for the room server on the same host, port 8787.

## Modes

- **Solo**: you take one franchise, the other nine are AI.
- **Pass and play**: up to three people on one screen, each with their own bid button and key (1, 2, 3).
- **Online rooms**: create a room, share the link or the 5-letter code, friends claim franchises from their phones. Unclaimed franchises are AI. The room server runs the hammer clock so everyone sees the same countdown.
- **Share your squad**: after any auction, draft or career season, "Share squad" makes a picture for WhatsApp or Instagram (or a wide one for link previews), or a short text version to paste.
  - **Private or public**: private rooms need the code; public ones are on the Live rooms list on the home page until the auction ends or every franchise is taken.
  - **Watch or play**: up to 10 players and 30 spectators. Spectators see everything live, and can claim an open franchise in the lobby or ask to take over an AI team mid-auction. The host approves, or lets anyone in without asking; the team changes hands between lots with its purse and squad.
  - **Dropping out**: a refresh or a lost connection comes back to the same seat. After 60 seconds away the AI plays for you until the lot after you return, and if you were the host, the longest-connected player takes over.
  - **Chat and reactions**: a chat panel, and quick reactions that float over the lot. Links are taken out.
  - **Host controls**: mute someone, move them to the spectators, remove them for good, or hand over the host role.

**All-time draft**: every IPL player from 2008 to 2026 in one auction, for today's ten franchises with empty squads: build the all-time XI. Each player comes at his best three years of T20 cricket ("Peak: 2016–2018") or, if the host picks a year, as he was that season ("As of 2013"); his card shows that version's record. Players who retired before the IPL began aren't in the pool yet. The host sets the squad size (12–25, default 18), overseas players in the squad (8) and in an XI (4), the purse (default ₹90 Cr) and the timer. Marquee sets come first, then capped players by role, then the rest, with an accelerated round for the unsold. The season after uses today's scoring at neutral grounds: a 14-game league and the playoffs. Pick the "All-time draft" card on the home page or in any season picker; it works solo, on one screen and online.

**Franchise career**: take a franchise in any season since 2008 and run it year after year: retentions, the auction, the season, the board's verdict, then the next year. After your first auction the timeline is yours. Two choices last the whole career:

- **Player form**: "Follow real form" rates everyone on his real record up to each year's auction (after 2027, on your own seasons); "My own timeline" uses the real ratings once, then only age and what happens in your seasons move them, four points a year at most.
- **Auction cycle**: the real mini and mega years (then a mega every third year from 2028), a mini every year, or a mega every year.

Players age and retire, and real newcomers arrive in the year they really did. After 2027 the purse grows 5% a year and made-up youngsters come through, tagged "Generated player" and always illustrated, never with a photo. Three careers are saved in the browser after every step; Export and Import move one as a .json file. It's solo only, and needs no room server.

**Fantasy** (at `/fantasy`; not linked from the home page yet: `SHOW_FANTASY` in `src/app/page.tsx`): for IPL 2027, free to play, with no money and no prizes. Three games on one points table: a team for every match, one squad for the season, or a private league of 4 to 10 friends who buy their squads in a Dugout auction. Play without signing in (a backup code brings your teams back) or with Google. Until March there is a practice season: IPL 2026 again, sixty times faster, with a hundred bots. How it works, what to set up and what it costs to run: [docs/fantasy.md](docs/fantasy.md).

**Retentions**: before the hammer, choose "As it really happened" (real squads and purses) or "Pick your own" (the default in rooms). With Pick your own, every human franchise gets last season's squad with each player's contract salary, rating and record, and decides who stays:

- **Mini auctions**: keep or release each player. Kept players stay on their contract salary, which comes off the salary cap.
- **Mega auctions** (2011, 2014, 2018, 2022, 2025): pick retentions in order. Each pick costs that season's slab (2025: ₹18 / 14 / 11 / 18 / 14 Cr capped, ₹4 Cr uncapped), within its limits, and unused retentions become Right to Match cards where the era had them.

A live panel shows the purse left, slots and overseas slots, and the screen won't let you lock in a squad that breaks the rules or can't be filled. "Real choices" puts back what the franchise really did. Online rooms run a 3-minute clock the host can extend or end; anyone not locked in when it runs out keeps their real retentions. Choices stay private until everyone's are revealed together. AI franchises keep their real retentions at realism 0.5 and up, and choose on value below that. Released players go into the auction pool; after the auction, each squad card compares your retentions with reality. 2008 has no retention round.

Every AI franchise bids in its own style, measured from its real auctions: KKR moves early and brings old faces home, Rajasthan plays Moneyball, Gujarat pays what it takes for bowlers, Punjab spends freely on stars. The style shows on each team tile and in the auction rail, and a player's last franchise shows as an "Ex-" chip on the lot.

Player cards show a real photo from around the time of the auction wherever there is a freely licensed one (or one we have permission to use; all credited on the in-game Photo credits page); everyone else gets an illustrated card in his franchise's colours and that era's kit. Teams appear as their colours and short names, never logos.

Keys on a laptop: Space bid, P pass, S skip the rest of the set, Esc pause. When a Right to Match call is yours, Space uses the card and P lets the player go.

## After the auction

The season simulator plays every squad's season 1,000 times, ball by ball, in the background (a Web Worker), with injuries, overseas players arriving late or leaving early, rain with DLS, super overs and the playoffs. You get each franchise's title, final and top-four odds, expected points, where it's likely to finish, its key players, the orange and purple cap races, and one full season played out. Players are rated from all their T20 cricket before that auction (Cricsheet ball-by-ball data for the IPL, T20 internationals, the Syed Mushtaq Ali Trophy and the big franchise leagues, each weighted by its strength against the IPL), so a new overseas signing or an uncapped domestic star has a real rating, and a 2014 replay knows nothing about 2015, and every season scores like it really did (about 150 a first innings in 2009, 196 in 2026). Everyone in an online room sees the same odds.

## Deploy

Online rooms run on your own Cloudflare account (the free Workers plan is enough): a Worker named `dugout` with one Durable Object per room and one for the Live rooms list (`party/server.ts`, configured in `wrangler.jsonc`). The hosted PartyKit platform shut down on 23 Oct 2026, so the room server uses PartyServer, its open-source successor, instead.

1. **Room server**: `npx wrangler login` (opens Cloudflare in your browser), then `npm run deploy:party` (`wrangler deploy`). Note the host it prints: `dugout.<your-subdomain>.workers.dev`.
2. **Web app**: on Vercel (or any Next.js host), set `NEXT_PUBLIC_ROOM_HOST` to that host, without `https://`. The old name `NEXT_PUBLIC_PARTYKIT_HOST` is still read if it's set.
3. **Redeploy the web app**: the host is built into the client, so changing the variable only takes effect after a new deploy.

Run `npm run deploy:party` again whenever room or fantasy code changes (`party/`, `src/room/`, `src/engine/`, `src/fantasy/`, the season data or `data/fantasy/`); pushes to the web app don't update the Worker.

## Checks

```bash
npm test          # engine + room flow
npm run test:layout # builds, then checks the auction screen (five laptop sizes) every career screen and every fantasy page (phones too) in Chromium
npm run typecheck
npm run build
npm run sim -- 0.7 50 2018     # AI-only auctions vs reality (season optional)
npm run season -- 1000 0.7 2025 # AI-only auction, then 1,000 simulated seasons
npm run sim:draft -- 40 85,90,95 # AI-only all-time drafts at each purse (₹ Cr)
npm run sim:career -- 15 2025 own # a career played by the AI: ratings by age, top ten and best youngsters each year
npm run fit:ratings              # rating fit and checks: spread per season, capped players under 60 and why, top 30, check list
```

Season data is built by `scripts/data/` (see its README); player photos by `npm run data:photos`. See `ARCHITECTURE.md` for the architecture and the rules of the codebase.
