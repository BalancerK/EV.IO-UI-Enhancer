
/**
 * settings_ui.js — how each setting is PRESENTED in the admin dashboard and the in-game quick admin.
 * The registry (settings.js) stays the source of truth for values; this only says where a setting
 * shows up and for whom. settings.list() merges it in as { group, tier, modes }.
 *
 *   group  — the dashboard section (GROUPS, in display order).
 *   tier   — "basic"    shown by default
 *            "advanced" shown only with "Show advanced" on (netcode, hitboxes, connection limits…)
 *            "hidden"   never shown: inert, debug, protocol switches, legacy, and values whose own
 *                       description says changing them breaks sync. Still settable by env / API.
 *   modes  — the game modes it applies to. A mode setting is shown with its mode (the "Game mode"
 *            card in the dashboard, the mode section in quick admin), not in the general groups.
 *
 * A setting missing from this table falls back to its registry category as the group, "advanced" as
 * the tier (so a new knob never clutters the basic view by accident) and no mode.
 * The extension keeps a copy (sim/settings_ui.js): change both.
 */

const GROUPS = [
  { id: 'match', label: 'Match', desc: 'Round length, respawning and the map rotation.' },
  { id: 'bots', label: 'Bots', desc: 'How many bots, how good, and what they may do.' },
  { id: 'damage', label: 'Damage & health', desc: 'Damage, regeneration and fire rate.' },
  { id: 'weapons', label: 'Weapons & abilities', desc: 'Weapon pickups, grenades and ability cooldowns.' },
  { id: 'scoring', label: 'Scoring', desc: 'Points for kills.' },
  { id: 'movement', label: 'Movement', desc: 'Gravity and movement feel.' },
  { id: 'server', label: 'Server', desc: 'Players, connections and the lobby listing.' },
  { id: 'host', label: 'Extension host', desc: 'Only when the lobby is hosted from the browser extension.' },
  { id: 'shots', label: 'Hit detection', desc: 'Lag compensation, shot rays and hitboxes.' },
  { id: 'netcode', label: 'Netcode', desc: 'Input buffering, prediction and what is sent each tick.' },
];

// Modes the dashboard offers, in menu order, with display names.
const MODES = [
  { id: 'deathmatch', label: 'Deathmatch' },
  { id: 'team_deathmatch', label: 'Team Deathmatch' },
  { id: 'infection', label: 'Infection' },
  { id: 'last_team_standing', label: 'Last Team Standing' },
  { id: 'capture_the_flag', label: 'Capture the Flag' },
  { id: 'search_and_destroy', label: 'Search and Destroy' },
  { id: 'last_man_standing', label: 'Battle Royale' },
  { id: 'swords', label: 'Swords' },
  { id: 'sniper_shotgun', label: 'Sniper Shotgun' },
  { id: 'survival', label: 'Survival' },
];

const B = 'basic', A = 'advanced', H = 'hidden';
const META = {
  // ── Match ──────────────────────────────────────────────────────────────────────────────────
  gameMode: ['match', B], roundTicks: ['match', B], intermissionTicks: ['match', B],
  roundWaitTicks: ['match', B], respawnTicks: ['match', B], spawnProtectTicks: ['match', B],
  roundsEnabled: ['match', A], mapRotation: ['match', A], startupMap: ['match', A],
  clickToPlayJoin: ['match', A], lobbyIntentFallback: ['match', A], intermissionFreeze: ['match', A],
  fallDeathY: ['match', A], heldPlayerState: ['match', H], roundEndGameMode: ['match', H],
  swordOnly: ['match', H],   // legacy: the Swords game mode replaces it

  // ── Team deathmatch ────────────────────────────────────────────────────────────────────────
  tdmKillsToWin: ['match', B, ['team_deathmatch']],
  ltsSubRounds: ['match', B, ['last_team_standing']], ltsRoundTicks: ['match', B, ['last_team_standing']],
  ctfFlagsToWin: ['match', B, ['capture_the_flag']],
  sndSubRounds: ['match', B, ['search_and_destroy']], sndRoundTicks: ['match', B, ['search_and_destroy']], sndBombTicks: ['match', B, ['search_and_destroy']],
  brItemChance: ['match', B, ['last_man_standing']],

  // ── Survival internals (the rest of the Survival category is basic, see survivalKey) ──────
  survivalBotRemovalGraceTicks: ['match', A, ['survival']],
  survivalMultiBossEveryNWaves: ['match', A, ['survival']],
  survivalMaxSimultaneousBosses: ['match', A, ['survival']],
  survivalSpecialWaveChanceRampPerWave: ['match', A, ['survival']],

  // ── Bots ───────────────────────────────────────────────────────────────────────────────────
  botCount: ['bots', B], botLevel: ['bots', B], swordBotCount: ['bots', B], swordBotLevel: ['bots', B],
  botDamageMult: ['bots', B], botFriendlyFire: ['bots', B], botWeaponPickupsEnabled: ['bots', B],
  swordBotImpulseEnabled: ['bots', B], swordBotGrenadesEnabled: ['bots', B],
  botVisionScanIntervalTicks: ['bots', A], botSimLatencyMs: ['bots', A],

  // ── Damage & health ────────────────────────────────────────────────────────────────────────
  damageScale: ['damage', B], healthRegen: ['damage', B], regenDelayTicks: ['damage', B],
  regenAfterKillTicks: ['damage', B], regenRate: ['damage', B], fireCooldownScale: ['damage', B],
  headshotMult: ['damage', A], lobbyDamageMult: ['damage', A], fireCooldownTicks: ['damage', A],
  assistWindowTicks: ['damage', A], dmgGlobalMult: ['damage', H],

  // ── Weapons & abilities ────────────────────────────────────────────────────────────────────
  weaponPickupsEnabled: ['weapons', B], weaponPickupRespawnTicks: ['weapons', B],
  throwableCooldownScale: ['weapons', B], teleportCooldownScale: ['weapons', B],
  weaponPickupRadius: ['weapons', A], impulseAoe: ['weapons', A], impulseStrength: ['weapons', A],
  impulseLingerTicks: ['weapons', A], grenadeCatchupExtra: ['weapons', A], grenadeThrowCooldown: ['weapons', A],
  grenadeSpeedMult: ['weapons', A], grenadeGravityMult: ['weapons', A], grenadeFuseTicks: ['weapons', A],
  stickSurfaceOffset: ['weapons', A], disableRadiusFactor: ['weapons', A], entityMaxLifetimeTicks: ['weapons', A],
  maxActiveEntities: ['weapons', A], entityRemovalRepeatTicks: ['weapons', A],

  // ── Scoring ────────────────────────────────────────────────────────────────────────────────
  guestScoreMultiplier: ['scoring', B], botScoreMultiplier: ['scoring', B],
  hitEvents: ['scoring', A], lastHitInfoEvents: ['scoring', A], playerMapEvents: ['scoring', A],

  // ── Movement ───────────────────────────────────────────────────────────────────────────────
  gravity: ['movement', B],
  slideThreshold: ['movement', A], slideEntryBoost: ['movement', A], sprintRampLow: ['movement', A],
  sprintRampMid: ['movement', A], sprintRampHigh: ['movement', A], sprintRampThresholdMid: ['movement', A],
  sprintRampThresholdHigh: ['movement', A],
  sprintRampHz: ['movement', H], lookScale: ['movement', H], groundY: ['movement', H],
  emitPositionYOffset: ['movement', H],

  // ── Server ─────────────────────────────────────────────────────────────────────────────────
  maxPlayers: ['server', B], netlibHostName: ['server', B], netlibEnabled: ['server', A],
  host: ['server', A], port: ['server', A], tickMs: ['server', A], netlibGameId: ['server', A],
  netlibSignalingUrl: ['server', A], tickScheduler: ['server', A], alwaysRunTick: ['server', A],
  maxPayloadBytes: ['server', A], maxConnectionsPerIp: ['server', A], drainGraceSeconds: ['server', A],
  maxConnAttemptsPerMin: ['server', A], maxMessagesPerSec: ['server', A], msgBurstSeconds: ['server', A],
  sendBufferSkipBytes: ['server', A], sendBufferMaxTicks: ['server', A], joinDeadlineSeconds: ['server', A],
  heartbeatSeconds: ['server', A], heartbeatMisses: ['server', A],

  // ── Hit detection ──────────────────────────────────────────────────────────────────────────
  lagComp: ['shots', A], lagCompAlpha: ['shots', A], lagCompInterp: ['shots', A], lagCompHistory: ['shots', A],
  subframeShot: ['shots', A], clientRay: ['shots', A], clientRayMaxOriginDrift: ['shots', A],
  clientRayMaxAgeMs: ['shots', A], serverShotId: ['shots', A], shotAuthority: ['shots', A],
  rayCheckMaxDeg: ['shots', A], rayCheckMaxOrigin: ['shots', A], serverRecoil: ['shots', A],
  serverZoom: ['shots', A], playerHalfWidth: ['shots', A], playerHeight: ['shots', A], headY: ['shots', A],
  standEyeY: ['shots', A], crouchEyeY: ['shots', A], respawnFireAckTicks: ['shots', A],
  meleeForgivenessMargin: ['shots', A],

  // ── Netcode (all advanced; legacy models hidden) ───────────────────────────────────────────
  tickModel: ['netcode', H], subframeMove: ['netcode', H], realtimeSimDt: ['netcode', H],
  maxRealtimeDt: ['netcode', H], reconcileEchoBackoff: ['netcode', H],
};

// Every Survival-category setting except the mode picker itself belongs to survival.
function survivalKey(key, category) {
  return category === 'Survival' && key !== 'gameMode';
}

function metaFor(key, category, inert) {
  const m = META[key];
  let group, tier, modes = null;
  if (m) { [group, tier] = m; modes = m[2] || null; }
  else if (survivalKey(key, category)) { group = 'match'; tier = B; modes = ['survival']; }
  else if (category === 'Netcode') { group = 'netcode'; tier = A; }
  else if (category === 'Extension host') { group = 'host'; tier = B; }
  else { group = null; tier = A; }
  // Never show a knob that does nothing, a debug/protocol switch, or anything in those categories.
  if (inert || category === 'Debug' || category === 'Protocol') tier = H;
  if (!group) group = String(category || 'other').toLowerCase();
  return { group, tier, modes };
}

export { GROUPS, MODES, metaFor };
