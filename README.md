# EV.IO UI Enhancer

A Chrome extension for [ev.io](https://ev.io) that adds a full lobby browser and custom lobbies:
host a real match straight from your browser, peer-to-peer, with every official game mode, and
join other players' lobbies the same way you join an official room.

This is a research/hobby project, not an official ev.io product and not affiliated with ev.io or
its operator. See [Scope and disclaimer](#scope-and-disclaimer).

## What it does

- **One lobby list.** Official rooms and custom lobbies together, each row in the same shape:
  `[region] [game mode] [lobby name] [players] [ping]`, with custom lobbies marked
  **[Custom]**. Hover the player count to see who is playing, who is still on the click-to-play
  screen, and how many bots are in. Click a row to join.
- **Host a lobby.** Runs a full server-authoritative match (ported from
  [EV.IO-Custom-Server](https://github.com/BalancerK/EV.IO-Custom-Server): the same physics,
  weapons, bots, scoring and netcode) inside the extension itself. Other players connect to you
  peer-to-peer over WebRTC; your browser is the server, nothing else to install.
- **Every official game mode**: Deathmatch, Team Deathmatch, Infection, Last Team Standing,
  Capture the Flag, Search and Destroy, Battle Royale, Swords, Sniper Shotgun and Survival — built
  from the game's own mode rules and checked against recorded official rooms.
- **Join by link.** Starting a lobby gives you a `?evioCustom=<code>` link; anyone who opens it
  joins straight in, public or private.
- **Quick admin** next to the hosting panel: game mode and its own settings, map (any official or
  community map), round length, damage, bots (count, level, behaviour), announcements, and match
  controls (restart round, heal all, add time...). The full dashboard has every setting.
- **Test maps.** *Load test map…* plays any `.evmap` from your computer (for example one made in
  [EV.IO Map Editor](https://balancerk.github.io/EV.IO-MAP-EDITOR/)) with everyone in your lobby.
  Their extensions download it from you over the lobby connection; nothing is uploaded anywhere.
- **WebGPU accelerator** (experimental, off by default). Plays ev.io with a new game client written
  for speed, in official rooms and custom lobbies. See [below](#webgpu-accelerator-experimental).
- **Bots** with a skill curve, pathfinding, grenades and abilities, sword tactics and a simulated
  reaction time, so they play like people rather than reading the true game state.
- **Faster loading.** Keeps ev.io's static game files (maps, pictures, sounds) on your computer and
  checks them for updates in the background. On by default; one switch turns it off.
- **Safe mode.** If ev.io updates its game and the extension does not recognise the new version,
  it stays out of the way and the official game works exactly as without it.

## Installing

**Chrome Web Store:** install *EV.IO UI Enhancer* from the store, then open [ev.io](https://ev.io).

**From source** (unpacked):

1. Download or clone this repo.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick this folder.
4. Open [ev.io](https://ev.io): the **Lobbies** and **Custom Lobby** buttons appear in the top bar.

## Using it

- **Lobbies** opens the lobby list. **Refresh** re-reads official rooms and custom lobbies.
- **Custom Lobby** → give your lobby a name → **Start Hosting**. **Copy Link** and
  **Join Lobby** appear once it is live. Your lobby shows in everyone's lobby list with your
  game mode, map, region and players.
- **Settings** (the game's own Settings menu) has an **EV.IO UI Enhancer** section: the
  signaling server used to find and host custom lobbies (only change it if you run your own —
  see EV.IO-Custom-Server's `netlib-signaling/`), the game-file cache switch, and **Experimental
  Features** with the WebGPU accelerator.

The signaling server only introduces players to each other (and holds each custom lobby's
listing); game traffic goes directly between players.

## WebGPU accelerator (experimental)

A separate game client that draws ev.io with WebGPU and does most of its work outside the page's main
thread. ev.io's own client only handles login, menus, matchmaking and chat meanwhile.

- **Turn it on:** Settings → **EV.IO UI Enhancer** → **Experimental Features** → **WebGPU
  accelerator**, then refresh. It starts by itself on every visit until you turn it off.
- **F8** refreshes the page into ev.io's own client, in the same match; F8 again comes back. **F3** shows the debug log.
- **Settings:** it follows the ones you have set in ev.io. Leave **Auto Resolution** on with a weak
  graphics card.
- **Needs** a browser and graphics card with WebGPU. Without it, or when ev.io releases a version the
  accelerator does not know, ev.io's own client plays and a message says why.
- **Speed** depends on the PC. On a mini PC with an Intel N100 it plays at 55-60 fps most of the time,
  ev.io's own client at 20-30 (shadows, anti-aliasing and environment effects off, Auto Resolution
  on). The first half second after it starts can stutter.
- It gives **no advantage** in play: it shows what ev.io shows and sends the same kind of input. It
  looks close to ev.io, not identical.
- It is an unofficial client, also in official rooms. If you would rather not use one there, leave it
  off.

## How it works

- `background.js` — the service worker: hosting/joining state, the lobby listing it publishes
  while you host, and the game simulation (`sim/bundle.js`) when you host.
- `offscreen.js` — a hidden page that owns the real WebRTC connections (a service worker has no
  `RTCPeerConnection`).
- `content.js` — the lobby list, hosting panel, quick admin and the Settings-menu section,
  injected into the ev.io page.
- `page-socket-hook.js` — routes the game's own connection to a custom lobby when you join one,
  bridges your account name/skin/loadout into it, and keeps the safe-mode checks.
- `webgpu/` — the WebGPU accelerator, built from a separate project. `client.js` does nothing unless
  the setting is on; the drawing, the network data and the HUD each have their own worker. Movement
  comes from `sim/physics_extracted.js`.
- `admin.html` / `admin.js` — the full settings dashboard for the lobby you host.
- `sim/` — the simulation, ported from EV.IO-Custom-Server and bundled for the browser
  (`sim/README.md` covers the porting and how to rebuild `sim/bundle.js`).
- `netlib-client.js` — vendored WebRTC/signaling client ([netlib](https://github.com/proofnetworks/netlib),
  ISC — see `NETLIB-LICENSE.txt`).

## Building a store package

```bash
node tools/package.mjs
```

writes `dist/ev-io-ui-enhancer-<version>.zip` with only what the extension loads at runtime
(the version comes from `manifest.json`). Store listing text, permission justifications and the
privacy policy are in [`store/`](store/); changes per version in [`CHANGELOG.md`](CHANGELOG.md).

## Scope and disclaimer

Built by reverse-engineering the public ev.io client and porting its own movement/combat logic.
Not affiliated with, endorsed by, or officially connected to ev.io or its operator. Intended for
playing with people you choose, not for impersonating or disrupting the official game.

## License

MIT — see [LICENSE](LICENSE). `netlib-client.js` is separately licensed (ISC, Poki B.V.) — see
[NETLIB-LICENSE.txt](NETLIB-LICENSE.txt). The bundled three.js (MIT) and msgpack (ISC) are listed in
[THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt).
