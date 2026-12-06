# Warcrown

The classic card game of War, online for family play on a 3D card table. Everyone flips at once, the high card takes
the pile, and a tie means war. Two to four players, with bots to fill empty seats. Works on phones (sideways or
upright), tablets and computers.

The name, logo and artwork are original. War is a traditional public-domain card game; the rules follow the standard
rules as written up on pagat.com.

## The rules

* One 52-card deck (or 54 with 2 jokers as a table option) is shuffled and dealt out face down, as evenly as possible.
  Ace is high; suits don't matter.
* Everyone flips their top card at the same time. The highest card takes all the flipped cards to the bottom of their
  deck.
* A tie means **war**: each tied player lays 3 cards face down (1 as a table option), then 1 face up. The highest new
  card takes the whole pile. Another tie means another war.
* With 3 or 4 players, **everyone joins the war**, not just the tied players.
* Short of cards in a war? By default your last card is turned up and fights the rest of that war. Table option: you
  lose the war and are out.
* The last player holding cards wins. If every remaining last card ties, those players share the win.

## The three modes

Each mode has its own ranked ladder. Ranks run Private, Sergeant, Captain, Major, General.

| Mode | Players | What's different |
| --- | --- | --- |
| **Classic War** | 2 | Head to head. Win every card to take the crown. |
| **Battle Royale** | 3–4 | Everyone joins every war. Players drop out as they run out; last one holding cards wins. |
| **Blitz** | 2–4 | A 10-minute clock (15 as a casual option). Most cards when time runs out wins. |

A table is ranked only when it uses that mode's standard rules (3 face down, last card plays face up, no jokers,
10-minute Blitz clock). Changed rules play casual.

There are no choices to make in War, so there are no bot levels and no turn timers. Bots flip on their own, and any
player can turn on **Auto-flip** to let the table flip for them.

## What's in the repo

The layout follows Skyline Syndicate (Clasic-Board-Games/Acquire) and Iron Horizon, so all games deploy and talk to
the launcher the same way.

| Package | What it is |
| --- | --- |
| `packages/rules` | The whole game as one pure TypeScript module: deck, flips, wars, Battle Royale, Blitz clock, places, ranked-preset matching, and what each player may see (face-down cards and decks stay hidden). |
| `packages/server` | The game server (Node.js + [Colyseus](https://colyseus.io) 0.16): lobby with live table list and chat, tables with bots, Auto-flip, reconnects, spectators, host kick, reports. Sends signed match results to the launcher and hands out LiveKit voice tokens. |
| `packages/client` | The web client (Vite + plain TypeScript): lobby with quick match per mode, create-table screen, the 3D felt with flip, war and collect animations, results, rankings and profile. Installs as a web app. |
| `packages/launcher-mock` | A stand-in for the Game Launcher, for local play. It implements the launcher side of the contract, including OpenSkill ratings. |
| `docs/launcher-sync.md` | **The contract between this game and the Game Launcher**: player tokens, settings, stats, match results, reports. |
| `deploy/` | One Dockerfile for game server plus client, and a LiveKit config for self-hosting voice. |

## Run it locally

You need Node.js 20 or newer.

```bash
npm install
npm run dev
```

This starts the dev launcher on :4000, the game server on :2567 and the client on http://localhost:5173. Type a name
to sign in through the dev launcher, then pick a mode under Quick match and press Deal the cards. Open a private window
with another name to play against yourself. Bots fill any empty seats.

The game server reads its dev defaults from `packages/server/dev.env` (they match the dev launcher). Copy
`packages/server/.env.example` to `packages/server/.env` to change them (`FLIP_DELAY_MS` sets how fast bots flip).
Voice needs a LiveKit server; without one the game runs fine and the mic button stays hidden.

## Test

```bash
npm run build
npm test
```

The rules tests play full games with every rule combination at 2, 3 and 4 players and check that no card is ever lost
or duplicated, plus wars, double wars, short-player wars under both rules, draws, Battle Royale drop-outs, the Blitz
clock and that no one can see a face-down card. The server test plays a ranked Battle Royale quick match with two
people and two bots and checks the signed result reaches the launcher.

## Deploy behind the Game Launcher

Warcrown runs as its own container behind the launcher's proxy at `/play/warcrown/`.

```bash
docker build -f deploy/Dockerfile --build-arg VITE_BASE=/play/warcrown/ -t warcrown .
```

The container serves the client and the WebSocket on port 2567 and keeps undelivered results in `/data`. Set
`LAUNCHER_JWKS_URL` (or `LAUNCHER_JWT_SECRET`), `LAUNCHER_API_URL`, `LAUNCHER_RESULT_SECRET` and, for voice,
`LIVEKIT_URL` / `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET`. See `docs/launcher-sync.md` for the full list.
