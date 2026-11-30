# RailHead

A two-player conquest game of the American frontier, about 1855, built as a Telegram Mini App.
The Railmen try to join an Atlantic port to a Pacific port with an unbroken chain of territory.
The Frontiersmen try to stop them until the money runs out. It plays like Risk, except that no
dice are rolled: every attack is a first-person revolver shootout.

**Play it in a browser: https://malachi-nelson.github.io/RailHead/**

## Run it on your computer

Needs [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm run dev
```

Open http://localhost:8080. Practice against the computer works at once.

To try a match between two players on one machine, open a second browser window at
http://localhost:8080/?guest=sam and choose **Find a match** in both. (`npm run dev` lets
browsers sign in as guests. `npm start` does not: it only accepts players coming from Telegram.)

## Put it on Telegram

1. **Create the bot.** In Telegram, message @BotFather, send `/newbot`, and follow the prompts.
   It gives you a token. Treat it like a password.
2. **Run the server somewhere public.** It needs an `https://` address, WebSocket support, one
   process that stays running, and a disk that survives restarts (matches are saved to a file).
   Copy `.env.example` to `.env` and fill in:
   - `BOT_TOKEN`: the token from step 1
   - `PUBLIC_URL`: the server's `https://` address
   - `DATA_DIR`: a folder on the persistent disk

   Then `npm install --omit=dev` and `npm start`. A `Dockerfile` is included for hosts that want one.
3. **Play.** Send `/start` to your bot and press **Play RailHead**. The server sets the bot's
   menu button and commands by itself.
4. **Optional, for smoother invitations.** In @BotFather, open the bot's settings and set its
   Main Mini App to the same address. Invitation links then open the game directly instead of
   going through a `/start` message.

### Trying it from your own PC first

A [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
gives a temporary public `https://` address with no account:

```
npm start                                        # in one terminal
cloudflared tunnel --url http://localhost:8080   # in another
```

Put the printed `https://....trycloudflare.com` address in `.env` as `PUBLIC_URL` and restart
`npm start`. The address is different every time you start the tunnel and comes with no uptime
guarantee, so this is for testing with friends, not for leaving up.

### Choosing a host

- A free [Render](https://render.com/docs/free) web service is enough for a first look, but it
  spins down after 15 minutes without traffic, takes about a minute to wake, and loses its
  files when it does. Saved matches will vanish. A paid instance with a persistent disk fixes
  both.
- Any small always-on server works: a VPS, Fly.io, Railway. One process and one small file of
  data; it needs very little.

The page and the server can also live apart (the page on GitHub Pages, say): set the server's
address in `webapp/config.js`.

## The rules as built

| | |
|---|---|
| Sides | Railmen hold the States in the east at the start; Frontiersmen hold the 19 territories of the West. |
| Termini | One Atlantic port and one Pacific port are drawn at random each match. |
| A turn | Place new men, fight as often as you like, move men once, end the turn. |
| Men per turn | Railmen 5, Frontiersmen 3, plus 1 for every 8 territories held, plus 1 for each fort held. |
| Shootouts | Up to 6 men a side, one round each. A hit drops a man. Clear the garrison and the survivors walk in. One man always stays home. |
| Garrison limit | 12 men in a territory. |
| Forts | Montana, Wyoming, Colorado and New Mexico. Every road west crosses one. The wall stops the first hit of the first assault on it each turn. |
| The States | The Railmen's starting States cannot be attacked. |
| Railmen win | The chain from port to port is complete and stays unbroken for 3 turns. |
| Frontiersmen win | The Railmen have not won by the end of turn 150. |
| Absent defender | AI gunmen stand in. If the defender is in the match they can fight the duel live instead. |
| Clock runs out in a duel | The men still standing finish it without you (45% a round). |

Every number above is in `webapp/shared/config.js`, with comments. The same file is used by the
browser and the server, so one edit changes practice and online play alike.

## What has been checked

```
npm test                      # 30 tests: rules, bots, sign-in, matchmaking, turn clock, live duels, saving
npm run sim                   # 200 bot-against-bot matches, to see the effect of a rules change
node tools/duelsim.mjs        # AI gunman against AI gunman, to see how well they shoot
node tools/dev/e2e-online.mjs # two real browsers and a real server: a match and a live duel (needs Chrome)
```

With the numbers as shipped, bot-against-bot matches go to the Railmen a little over half the
time, typically around turn 60, and the line is completed and cut many times along the way.
Those figures come from bots with coin-flip shooting. Real players will shift them.

Not yet checked, because it needs your accounts and devices: running inside Telegram, a real
bot token, and feel on a real phone.

## Known limits

- **Cheating.** A shootout against AI gunmen is scored in the player's own browser. The server
  rejects impossible results but cannot tell an honest good result from a faked one. Live duels
  are refereed by the server, which only accepts hits that were geometrically possible.
- **Scale.** One server process, players and matches in one JSON file. Fine for hundreds of
  players, not for tens of thousands.
- **Length.** A 150-turn match is long: several hours of play, spread over days when played
  turn by turn. `turnLimit` in the config shortens it.
- **Balance.** Tuned with bots only.

## Where things are

```
webapp/            the game page (plain HTML, CSS and JavaScript modules; no build step)
  shared/          rules, map data, AI and street layout, used by the browser AND the server
    config.js      every tuning number
    engine.js      the rules
    ai.js          the computer opponent on the map
  js/              screens: title, map, orders panel, networking
  js/duel/         the first-person shootout (three.js)
  data/geo.js      map outlines (generated)
  vendor/          three.js, bundled so nothing is fetched from a CDN
server/            index.js (web + WebSocket), hub.js (matches), duelref.js (live duel referee),
                   telegram.js (the bot), auth.js (Telegram sign-in check), store.js (saving)
tools/             build-map.mjs (redraw the map), build-assets.mjs (fonts, three.js),
                   build-preview.mjs (single-file practice build), sim.mjs, duelsim.mjs
tests/             npm test
```

`npm run preview` writes `dist-preview/index.html`, the whole game in one file, practice only.
It opens by double-click and works offline.

Map shapes come from US Census county outlines via the `us-atlas` package. Fonts are Besley and
Old Standard TT (SIL Open Font License). three.js is MIT licensed.
