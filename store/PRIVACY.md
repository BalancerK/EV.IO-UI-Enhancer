# EV.IO UI Enhancer — Privacy Policy

_Last updated: 24 December 2026 (version 4.0)_

EV.IO UI Enhancer is a browser extension for the game ev.io. It has no analytics, no advertising
and no developer-run user database. This page explains what data it handles and where it goes.

## Stored on your computer

- Your extension settings (the signaling server address, your custom lobby's name and
  visibility, the game-file cache switch), in Chrome's extension storage.
- Copies of ev.io's public game files (maps, pictures, sounds), in your browser's cache storage, so
  the game loads faster. This is on by default. You can turn it off and clear the files in the
  game's Settings menu.
- Whether the game-file cache and the WebGPU accelerator are on, in ev.io's own page storage. After F8
  or a fault, also a note for the next page load that ev.io's own client should play, and why.

None of this leaves your computer.

## When the WebGPU accelerator is on

The accelerator (experimental, off by default) plays the game in place of ev.io's own client.

- It uses the connection ev.io's client has opened to the game server, and sends your gameplay input
  over it as ev.io's client would. It does not use or store your login or chat.
- It reads your ev.io game settings (keys, sensitivity, graphics) from the page to follow them.
- It loads game files from ev.io, and one font from Google Fonts (`fonts.googleapis.com`,
  `fonts.gstatic.com`). As with any web request, Google can see your IP address.
- Its debug log is only shown on your screen.

## Sent when you use the lobby list

- Requests to ev.io's own game servers to list rooms and measure your ping, and a short guest
  connection to each room to count its players — the same kind of requests the ev.io game itself
  makes.
- A request to the signaling server to list custom lobbies.

## Sent when you join or host a custom lobby

- **To the lobby you join** (a player's browser or a server they run): your in-game display name,
  account id, equipped skin and loadout, and your gameplay input — what the official game sends
  to its own servers, so other players see your name and skin.
- **To the signaling server**: a random connection id, and the details needed to connect players
  to each other. While you host, your lobby's name, game mode, map, region and the display names
  of the players in it are published there so the lobby appears in other players' lobby lists.
- **WebRTC**: custom lobbies connect players' browsers directly. As with any peer-to-peer
  connection, the other players and the connection helpers (STUN/TURN relays) can see your IP
  address.

The default signaling server is run by the extension's developer. It keeps lobby listings while
they are open and does not record game traffic, which goes directly between players. You can
point the extension at your own signaling server in the game's Settings menu.

## Not done

No selling or sharing of data, no tracking across websites, no use of data for advertising or
credit decisions. The extension runs only on ev.io; the servers it contacts are the ones named on
this page.

## Contact

Questions: open an issue at https://github.com/BalancerK/EV.IO-UI-Enhancer/issues.
