# Chrome Web Store listing — EV.IO UI Enhancer 4.0.1

Copy-paste material for the developer dashboard. Package: `node tools/package.mjs` →
`dist/ev-io-ui-enhancer-4.0.1.zip`.

## Name

EV.IO UI Enhancer

## Summary (manifest `description`, max 132 characters)

Adds a lobby browser, player-hosted custom lobbies and an optional, experimental WebGPU game client to ev.io.

## Category

Games (or Fun)

## Description

One lobby list for ev.io, your own custom lobbies with every official game mode, and an optional new
game client written for speed.

LOBBY LIST
• Official rooms and custom lobbies together: region, game mode, lobby name, players and ping.
• Hover the player count to see who is playing, who is still joining, and how many bots are in.
• One click to join.

HOST YOUR OWN LOBBY
• Start a lobby straight from your browser — the match runs in the extension and other players
  connect to you peer-to-peer. Nothing else to install.
• Every official game mode: Deathmatch, Team Deathmatch, Infection, Last Team Standing, Capture
  the Flag, Search and Destroy, Battle Royale, Swords, Sniper Shotgun and Survival.
• Share a link and your friends join straight in, public or private.
• Quick admin: switch game mode and map, change round length, damage and bots, send
  announcements, restart rounds — while you play.
• Bots that play like people: skill levels, pathfinding, grenades and sword tactics.
• Test your own maps (made in EV.IO Map Editor) with your lobby.

WEBGPU ACCELERATOR (EXPERIMENTAL)
• An optional game client that draws ev.io with WebGPU. Off by default: turn it on in the game's
  Settings, under Experimental Features, and refresh.
• Follows your ev.io settings, and can lower its quality by itself on a slow graphics card.
• F8 refreshes the page into ev.io's own client at any time, which also takes over if something
  goes wrong.
• Needs a browser and graphics card with WebGPU. How much faster it is depends on your PC.

ALSO
• Keeps ev.io's game files on your computer for faster loading (can be turned off).
• Safe mode: if ev.io updates its game and the extension does not recognise the new version, it
  stays out of the way.

Not affiliated with or endorsed by ev.io.

## What's new in 4.0.1 (for the update notes)

Fixes for the experimental WebGPU accelerator:

• No more ghost players, loose guns or stretched models where nobody is.
• Weapon skins (Soul LR and others) are held, aimed and carried as in ev.io, and glowing skins no longer turn
  dark in shade.
• Spectating in first person shows the player's own weapon skin.

## What was new in 4.0

• New, experimental: the WebGPU accelerator, a game client written for speed. Off by default; turn it
  on in Settings → EV.IO UI Enhancer → Experimental Features.
• Safer custom lobbies: names, pictures, links and chat from other players are always shown as plain text.
• Real ping for lobbies hosted in a browser.
• Custom lobbies: steadier recoil while you keep firing, and no more position jumps walking downhill or
  sliding along walls.

## What was new in 3.7

• Battle Royale: drop ship, gliding, shrinking zone, tiered loot and ability-upgrade items.
• Team Deathmatch, Infection, Last Team Standing, Capture the Flag and Search and Destroy.
• Official rooms and custom lobbies in one lobby list, with player counts and names.
• Reorganised quick admin with per-mode settings; smarter, fairer bots.
• Many accuracy fixes (weapons, recoil, laggy players) and a safe mode for ev.io updates.

## Single purpose

Improves playing ev.io: finding official and custom rooms, hosting or joining custom matches, and
optionally drawing the game with a faster client.

## Permission justifications

- **storage** — remembers the user's own settings: the signaling server address, their lobby
  name and visibility, and the game-file cache switch. Stored locally only.
- **offscreen** — WebRTC (`RTCPeerConnection`) is not available in a service worker; an offscreen
  document holds the peer-to-peer connections used to host and join custom lobbies.
- **Host permission `https://ev.io/*`** — the extension's interface (lobby list, hosting panel,
  settings section) is added to the ev.io page, and a joined custom lobby is connected through
  the game page's own connection.

## Remote code

No remote code. All JavaScript is in the package, the WebGPU accelerator's workers included. The
extension exchanges data (not code) with: ev.io and its game servers (lobby list, player counts, game
files and, with the accelerator on, the match itself), a signaling server for custom lobbies, other
players' browsers over WebRTC, and Google Fonts (one font, only with the accelerator on).

## Data usage (privacy practices tab)

- Collects: none of the listed categories is collected by the developer. The extension has no
  analytics and no developer-run database of users.
- In-game display name, account id and equipped skin/loadout are sent to the custom lobby the
  user chooses to join (so other players see them), exactly as the official game does.
- A hosted lobby's name, game mode, map, region and the display names in it are published to the
  signaling server so the lobby appears in other players' lobby lists.
- Certifications: not sold, not used for unrelated purposes, not used for creditworthiness.

Privacy policy URL: link to `store/PRIVACY.md` on GitHub
(https://github.com/BalancerK/EV.IO-UI-Enhancer/blob/master/store/PRIVACY.md).

## Test instructions for the reviewer

1. Open https://ev.io — a **Lobbies** and a **Custom Lobby** button appear in the top bar.
2. **Lobbies** lists official rooms (and any custom lobbies). Hover a player count for the
   player card; click a row to join.
3. **Custom Lobby** → enter a name → **Start Hosting** → **Join Lobby** to play in your own
   lobby (bots can be added in quick admin).
4. The game's **Settings** menu has an "EV.IO UI Enhancer" section.
5. There, under **Experimental Features**, turn on **WebGPU accelerator** and press **Refresh now**.
   Join a match: the accelerator plays. **F3** shows its debug log, **F8** refreshes the page into
   ev.io's own client. A computer without WebGPU shows a message instead.

No account or login is needed.

## Assets checklist

- Icon 128×128: `icons/icon128.png`
- Screenshots (1280×800): the lobby list with the hover card; the hosting panel / quick admin; a
  Battle Royale match; the Settings-menu section with Experimental Features; a match played with the
  accelerator and its F3 log.
- Small promo tile 440×280 (optional).
