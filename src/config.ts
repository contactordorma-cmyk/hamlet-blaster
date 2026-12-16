/**
 * Every tunable number in the game lives here.
 * Gesture thresholds are ratios measured relative to hand size, so they work at any distance.
 * Calibration (saved in localStorage) overrides the finger / thumb thresholds per user.
 */
export const CONFIG = {
  /** One Euro filter. Lower minCutoff = steadier when still. Higher beta = less lag when moving fast. */
  oneEuro: {
    image: { minCutoff: 1.4, beta: 6, dCutoff: 1.0 }, // normalized image coords (0..1)
    world: { minCutoff: 1.6, beta: 25, dCutoff: 1.0 }, // world landmarks (meters)
  },
  tracking: {
    holdMs: 250, // keep the last pose this long after tracking drops
    fadeMs: 350, // then fade the robotic hand out over this long
    lostMessageMs: 250, // show "Show your hand to the camera" after this long
  },
  gestures: {
    // Finger extension ratio = |wrist→fingertip| / palm size. ~1.9 straight, ~1.0 curled.
    fingerExtOn: 1.55, // becomes "extended" above this
    fingerExtOff: 1.4, // stops being "extended" below this
    fingerCurlOn: 1.28, // becomes "curled" below this
    fingerCurlOff: 1.42, // stops being "curled" above this
    // Thumb ratio = distance from thumb tip to the index knuckle / palm size.
    thumbUpOn: 0.55, // hammer cocked when above this
    thumbDownOn: 0.38, // hammer dropped (fires) when below this
    minUpMs: 80, // thumb must be up this long before it can fire again (re-arm)
    aimLookbackMs: 100, // use the aim from this long before the thumb started moving
    openPalmHoldMs: 600, // open palm held this long brings back the weapon rack
    openPalmThumbOn: 0.55, // thumb must be spread for an open palm
    grabRadius: 1.6, // grab reach, in hand-sizes on screen
  },
  aim: {
    pointingGain: 0.12, // how much of the index-finger direction is added to hand position
    defaultCenter: [0.5, 0.48] as [number, number], // uncalibrated: camera point that maps to screen center
    defaultSpan: [0.5, 0.42] as [number, number], // uncalibrated: camera area mapped to the full screen
    assistRadius: 120, // px: aim assist kicks in this close to a target
    assistStrength: 0.3, // 0..1 how strongly the reticle sticks to the nearest target
    historyMs: 1500,
  },
  depth: {
    baseline: 0.2, // wrist→middle-knuckle length (fraction of frame height) at "neutral" distance
    gain: 2.2, // scene units the hand moves forward per +100% hand size
  },
  quiz: {
    shieldBaseSec: 1.5,
    shieldMaxSec: 4.5,
    shieldCharsPerSec: 110, // extra shield time for long questions
    requeueMin: 5,
    requeueMax: 8,
    revealMs: 3000, // correct answer glows green this long after a miss
    stallMs: 300, // a frame gap longer than this pauses the shield, arcade timer and timers
    nextDelayMs: 900,
    bossEvery: 20,
    bossWaveSize: 3,
    arcadeShields: 3,
    arcadeBaseSec: 14,
    arcadeCharsPerSec: 22,
    arcadeMaxSec: 45,
  },
  layout: {
    minFont: 20, // never draw answer text below this (px at 1280x720)
    maxFont: 26,
    bottomReserve: 0.2, // fraction of the screen kept free for the hand + weapon
    driftPx: 5,
  },
};

export type GestureThresholds = {
  fingerExtOn: number[];
  fingerExtOff: number[];
  fingerCurlOn: number[];
  fingerCurlOff: number[];
  thumbUpOn: number;
  thumbDownOn: number;
};

export function defaultThresholds(): GestureThresholds {
  const g = CONFIG.gestures;
  return {
    fingerExtOn: [g.fingerExtOn, g.fingerExtOn, g.fingerExtOn, g.fingerExtOn],
    fingerExtOff: [g.fingerExtOff, g.fingerExtOff, g.fingerExtOff, g.fingerExtOff],
    fingerCurlOn: [g.fingerCurlOn, g.fingerCurlOn, g.fingerCurlOn, g.fingerCurlOn],
    fingerCurlOff: [g.fingerCurlOff, g.fingerCurlOff, g.fingerCurlOff, g.fingerCurlOff],
    thumbUpOn: g.thumbUpOn,
    thumbDownOn: g.thumbDownOn,
  };
}
