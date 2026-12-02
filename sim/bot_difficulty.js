'use strict';
/**
 * bot_difficulty.js — maps the single 1-10 Bot Level slider to concrete combat-skill parameters.
 *
 * Design agreed before any bot code was written: scale SKILL, not stats. HP, damage, and movement
 * speed are identical at every level — only how well a bot points a gun and reacts changes (damage is
 * the separate, official botDamageMult = BOT_DAMAGE_MODIFIER 0.2). Navigation competence is constant
 * across levels — a bot that can't find its way around isn't "easy", it's broken; difficulty lives
 * entirely in the combat layer (see driveBotFrame in local_ws_server.js, the only consumer).
 *
 * EXPONENTIAL skill curve. Every axis moves along
 *
 *     s = (e^(K·x) − 1) / (e^K − 1),   x = (level − 1) / 9,   K = SKILL_CURVE_K
 *
 * which climbs slowly through the low levels and steeply at the top: each level step is a bigger
 * jump in skill than the one before it, so 1→2 is a small change and 9→10 a big one. Low levels are
 * genuinely sloppy (wide aim, slow reaction, slow turning) instead of "almost as good as level 5".
 * (Run `node -e "require('./bot_difficulty').printTable()"` for the full table.)
 *
 * The aim FLOOR is per level. The cone shrinks toward it while a bot keeps tracking the same target,
 * and with a fixed 0.5° floor that made every level a sharpshooter after a few seconds of tracking —
 * the "low-level bots are too strong" report. A low-level bot now never gets better than its floor.
 */
const SKILL_CURVE_K = 2;

function expSkill(level) {
  const clamped = Math.max(1, Math.min(10, Number(level) || 5));
  const x = (clamped - 1) / 9;
  return { clamped, s: (Math.exp(SKILL_CURVE_K * x) - 1) / (Math.exp(SKILL_CURVE_K) - 1) };
}
function lerp(a, b, t) { return a + (b - a) * t; }

function curveForLevel(level) {
  const { clamped, s } = expSkill(level);
  return {
    level: clamped,
    skill: s,
    // Time from first LOS on a target to the first aim/fire response. Reaction time is what makes
    // low levels feel human, not just bad aim.
    reactionMs: lerp(1600, 150, s),
    // Angular noise around the true bearing, in degrees (half-angle). Starts at aimConeInitialDeg on
    // a fresh target and shrinks toward aimConeFloorDeg while tracking it (lockOnTauMs).
    aimConeInitialDeg: lerp(40, 1.5, s),
    aimConeFloorDeg: lerp(12, 0.5, s),
    lockOnTauMs: lerp(3500, 300, s),
    // Maximum yaw/pitch change per second — how fast the aim can catch a moving target at all.
    turnRateDegPerSec: lerp(55, 380, s),
    // How long a target must be lost before the bot drops it, in ms.
    targetDropMs: lerp(1400, 400, s),
    // Chance, re-rolled every 1-2 s while fighting, of strafing instead of standing still.
    strafeProbability: lerp(0.35, 0.85, s),   // floor kept at 0.35: a level-1 bot that stands frozen reads as broken
  };
}

function printTable() {
  console.log('level  skill  cone(start→floor)  reaction  turn  strafe');
  for (let l = 1; l <= 10; l++) {
    const c = curveForLevel(l);
    console.log(`${String(l).padStart(5)}  ${c.skill.toFixed(2)}   ${c.aimConeInitialDeg.toFixed(1).padStart(5)}° → ${c.aimConeFloorDeg.toFixed(1).padStart(4)}°   `
      + `${String(Math.round(c.reactionMs)).padStart(5)}ms  ${String(Math.round(c.turnRateDegPerSec)).padStart(4)}  ${c.strafeProbability.toFixed(2)}`);
  }
}
export { curveForLevel, SKILL_CURVE_K, printTable };
