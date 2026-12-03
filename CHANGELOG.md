# Changelog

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
