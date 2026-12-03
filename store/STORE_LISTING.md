# Chrome Web Store listing — EV.IO UI Enhancer 3.7

Copy-paste material for the developer dashboard. Package: `node tools/package.mjs` →
`dist/ev-io-ui-enhancer-3.7.zip`.

## Name

EV.IO UI Enhancer

## Summary (manifest `description`, max 132 characters)

Enhances ev.io with a lobby browser and player-hosted custom lobbies — host or join matches peer-to-peer, with live settings.

## Category

Games (or Fun)

## Description

One lobby list for ev.io, and your own custom lobbies with every official game mode.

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

ALSO
• Optional local cache of ev.io's game files for faster loading.
• Safe mode: if ev.io updates its game and the extension does not recognise the new version, it
  stays out of the way.

Not affiliated with or endorsed by ev.io.

## What's new in 3.7 (for the update notes)

• Battle Royale: drop ship, gliding, shrinking zone, tiered loot and ability-upgrade items.
• Team Deathmatch, Infection, Last Team Standing, Capture the Flag and Search and Destroy.
• Official rooms and custom lobbies in one lobby list, with player counts and names.
• Reorganised quick admin with per-mode settings; smarter, fairer bots.
• Many accuracy fixes (weapons, recoil, laggy players) and a safe mode for ev.io updates.

## Single purpose

Adds a lobby browser and custom (player-hosted) lobbies to ev.io: listing official and custom
rooms, and hosting or joining custom matches.

## Permission justifications

- **storage** — remembers the user's own settings: the signaling server address, their lobby
  name and visibility, and the game-file cache switch. Stored locally only.
- **offscreen** — WebRTC (`RTCPeerConnection`) is not available in a service worker; an offscreen
  document holds the peer-to-peer connections used to host and join custom lobbies.
- **Host permission `https://ev.io/*`** — the extension's interface (lobby list, hosting panel,
  settings section) is added to the ev.io page, and a joined custom lobby is connected through
  the game page's own connection.

## Remote code

No remote code. All JavaScript is in the package. The extension exchanges data (not code) with:
the ev.io game servers (lobby list and player counts), a signaling server for custom lobbies, and
other players' browsers over WebRTC.

## Data usage (privacy practices tab)

- Collects: none of the listed categories is collected by the developer. The extension has no
  analytics and no developer-run database of users.
- In-game display name, account id and equipped skin/loadout are sent to the custom lobby the
  user chooses to join (so other players see them), exactly as the official game does.
- A hosted lobby's name, game mode, map, region and the display names in it are published to the
  signaling server so the lobby appears in other players' lobby lists.
- Certifications: not sold, not used for unrelated purposes, not used for creditworthiness.

Privacy policy URL: link to `store/PRIVACY.md` on GitHub
(https://github.com/BalancerK/EV.IO-UI-Enhancer/blob/main/store/PRIVACY.md).

## Test instructions for the reviewer

1. Open https://ev.io — a **Lobbies** and a **Custom Lobby** button appear in the top bar.
2. **Lobbies** lists official rooms (and any custom lobbies). Hover a player count for the
   player card; click a row to join.
3. **Custom Lobby** → enter a name → **Start Hosting** → **Join Lobby** to play in your own
   lobby (bots can be added in quick admin).
4. The game's **Settings** menu has an "EV.IO UI Enhancer" section.

No account or login is needed.

## Assets checklist

- Icon 128×128: `icons/icon128.png`
- Screenshots (1280×800): the lobby list with the hover card; the hosting panel / quick admin; a
  Battle Royale match; the Settings-menu section.
- Small promo tile 440×280 (optional).
