# Changelog

## 4.0.1

**Fixes**

- WebGPU accelerator: players you had looked away from no longer stay behind as ghosts: a body, a gun or a stretched
  model where nobody is.
- WebGPU accelerator: a dead player's arm or leg caught behind a wall comes free, instead of staying stretched.
- WebGPU accelerator: guns with a skin (Soul LR and others) are held, aimed and carried where ev.io holds them, and skins with
  a glow no longer turn dark in shade.
- WebGPU accelerator: spectating in first person shows the player's own weapon skin, not yours.

## 4.0

**WebGPU accelerator (experimental, off by default)** — a new game client, written for speed, that
plays ev.io in place of the game's own:

- Turn it on under **Settings → EV.IO UI Enhancer → Experimental Features** and refresh the page. It
  then starts by itself on every visit, in official rooms and custom lobbies.
- It uses your own ev.io settings: keys, sensitivity, field of view, shadows, anti-aliasing,
  resolution and frame cap.
- Made for weak PCs too: on a mini PC with an Intel N100 it plays at 55-60 fps most of the time, ev.io's own
  client at 20-30 (shadows, anti-aliasing and environment effects off, Auto Resolution on).
- With ev.io's **Auto Resolution** on, a slow graphics card first loses anti-aliasing and then some
  resolution, and gets both back when there is room.
- It draws and plays from the moment you open ev.io. The game's own client only handles login, menus,
  matchmaking and chat, so it no longer keeps a second copy of the map in graphics memory.
- **F8** refreshes the page into ev.io's own client, in the same match, and back again. **F3** shows a debug log with the frame
  rate, graphics time, resolution and anti-aliasing.
- ev.io's own client takes over (with a refresh, if you were playing) if anything goes wrong: no WebGPU, a new ev.io version, data the
  accelerator does not know, or a reset of the graphics driver.

**Lobby list**

- Lobbies hosted in a browser show their real ping; your own shows 0 ms.

**Fixes**

- Security: names, pictures, links and chat from other players and hosts in custom lobbies can no longer put code into your
  page. Update before you play in lobbies of people you do not know.
- Hosted lobbies get their first map from ev.io when you start hosting; the extension no longer carries a map file. If it cannot
  be loaded, hosting says why and can be tried again.
- Custom lobbies: recoil no longer drifts from the server's while you keep firing.
- Custom lobbies: walking down a slope no longer makes your position jump by a few centimetres.
- Custom lobbies: no more snapping when you slide along some walls.
- Custom lobbies: at the end of a match the camera goes to the winner, not always to yourself.

## 3.7

**Game modes** — custom lobbies can now play every official mode, each built from the game's own
rules and checked against recorded official rooms:

- **Battle Royale**: drop ship with a 40 s wait (walk the deck, doors open at the start), glide
  down, a shrinking zone, tiered loot that never refills, Health Kit / Armor and ability-upgrade
  items (Teleport, Jump, Sprint, grenades, mines), everyone on the Battle Royale ability build,
  no respawn, last one standing. Rotates Formation, Baron and Issitoq. Bots walk out of the ship,
  glide in and pick up a gun on landing.
- **Team Deathmatch**, **Infection**, **Last Team Standing** (revives, best of 5),
  **Capture the Flag**, **Search and Destroy** (plant/defuse, sides swap at half),
  **Swords**, **Sniper Shotgun**, and Survival without a time limit.
- Team chat (`/t`, `/l`), the "Game starts in" waiting phase, official team spawns.

**Lobby list**

- Official rooms and custom lobbies in one list. Custom rows read
  `[region] [mode] [Custom] [lobby name] [players] [ping]` and have the same player hover card
  (playing / watching / bots and names).
- Hosted lobbies publish their mode, map, region and players to the list.
- The signaling-server and game-file-cache settings moved into the game's own Settings menu.

**Hosting and quick admin**

- Quick admin and the dashboard reorganised: settings grouped by topic, each game mode's own
  settings on its card, all maps shown by default, a fixed toggle switch.
- The minimum displayed ping only tops up players below it instead of adding to everyone.
- Bots: official damage factor, low levels noticeably sloppier (exponential difficulty curve),
  sword bots slide, hide and sneak attack, bot grenades never affect other bots when bot friendly
  fire is off (now the default), no throws from a dead bot.

**Fixes and accuracy**

- Safe mode: the extension stays out of the way when ev.io updates its game, instead of breaking
  it.
- Weapon switching, recoil, reloads, shotgun aim, Burst Rifle bursts, projectile flight and
  portals, gunfire sounds and the death sequence match the official game.
- Lag compensation and laggy-player playback: laggy players are shown where they really are.
- WebRTC: unordered state channel and about 30% less traffic; a lost player introduction repairs
  itself.
- Faster joining of official matches; ev.io's static files can be kept locally.
