/**
 * Pure gesture recognition from MediaPipe hand landmarks. No DOM, no time source:
 * every frame passes its own timestamp so this can be unit-tested with synthetic data.
 *
 * Every measurement is a ratio to palm size so it works at any distance.
 * Every state uses separate on/off thresholds (hysteresis) so nothing flickers.
 */
import { CONFIG, defaultThresholds, type GestureThresholds } from '../config';

export interface P3 {
  x: number;
  y: number;
  z: number;
}

export interface HandFrame {
  /** ms */
  t: number;
  /** 21 normalized image landmarks (x,y in 0..1, unmirrored camera image). */
  image: P3[];
  /** 21 world landmarks in meters (optional; preferred for ratios). */
  world?: P3[];
}

export const WRIST = 0;
export const THUMB = [1, 2, 3, 4];
export const FINGERS = [
  [5, 6, 7, 8], // index
  [9, 10, 11, 12], // middle
  [13, 14, 15, 16], // ring
  [17, 18, 19, 20], // pinky
];

/** The 21 bones MediaPipe draws (HAND_CONNECTIONS). */
export const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export function dist(a: P3, b: P3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/** Palm size: mean of wrist→index, wrist→middle and wrist→pinky knuckles. */
export function palmSize(p: P3[]): number {
  return (dist(p[0], p[5]) + dist(p[0], p[9]) + dist(p[0], p[17])) / 3;
}

export interface HandMeasures {
  palm: number;
  /** wrist→tip / palm for index, middle, ring, pinky */
  fingerRatio: number[];
  /** thumb tip → nearest of index MCP/PIP, / palm */
  thumbRatio: number;
}

/** Image landmarks are in a non-square frame: scale x so distances are isotropic. */
export function aspectCorrect(pts: P3[], aspect: number): P3[] {
  return pts.map((p) => ({ x: p.x * aspect, y: p.y, z: p.z * aspect }));
}

export function measure(pts: P3[]): HandMeasures {
  const palm = palmSize(pts) || 1e-6;
  const fingerRatio = FINGERS.map((f) => dist(pts[WRIST], pts[f[3]]) / palm);
  const thumbRatio = Math.min(dist(pts[4], pts[5]), dist(pts[4], pts[6])) / palm;
  return { palm, fingerRatio, thumbRatio };
}

export interface GestureState {
  measures: HandMeasures;
  extended: boolean[];
  curled: boolean[];
  fingerGun: boolean;
  fist: boolean;
  openPalm: boolean;
  thumbUp: boolean;
  armed: boolean;
  /** true on the single frame a shot is fired */
  fired: boolean;
  /** when fired: the timestamp whose aim should be used */
  fireAimTime: number | null;
  /** true on the frame the hand closes (grab attempt) */
  grabbed: boolean;
  /** true on the single frame open palm has been held long enough */
  openPalmTriggered: boolean;
  openPalmProgress: number;
}

export class GestureRecognizer {
  th: GestureThresholds;
  private extended = [false, false, false, false];
  private curled = [false, false, false, false];
  private fingerGun = false;
  private fist = false;
  private thumb: 'up' | 'down' | 'unknown' = 'unknown';
  private upSince = 0;
  private leftUpAt: number | null = null;
  private openSince: number | null = null;
  private openFired = false;
  private aspect: number;

  constructor(th: GestureThresholds = defaultThresholds(), aspect = 4 / 3) {
    this.th = th;
    this.aspect = aspect;
  }

  reset(): void {
    this.extended = [false, false, false, false];
    this.curled = [false, false, false, false];
    this.fingerGun = false;
    this.fist = false;
    this.thumb = 'unknown';
    this.leftUpAt = null;
    this.openSince = null;
    this.openFired = false;
  }

  measureFrame(f: HandFrame): HandMeasures {
    return measure(f.world && f.world.length === 21 ? f.world : aspectCorrect(f.image, this.aspect));
  }

  update(f: HandFrame): GestureState {
    const m = this.measureFrame(f);
    const th = this.th;
    const t = f.t;

    for (let i = 0; i < 4; i++) {
      const r = m.fingerRatio[i];
      if (this.extended[i]) {
        if (r < th.fingerExtOff[i]) this.extended[i] = false;
      } else if (r > th.fingerExtOn[i]) this.extended[i] = true;
      if (this.curled[i]) {
        if (r > th.fingerCurlOff[i]) this.curled[i] = false;
      } else if (r < th.fingerCurlOn[i]) this.curled[i] = true;
    }

    const othersCurled = this.curled[1] && this.curled[2] && this.curled[3];
    // finger gun: index out, other three curled. Hysteresis comes from the per-finger states.
    this.fingerGun = this.extended[0] && othersCurled;

    const wasFist = this.fist;
    this.fist = this.curled[0] && othersCurled;
    const grabbed = this.fist && !wasFist;

    // ---- thumb hammer ----
    const r = m.thumbRatio;
    let fired = false;
    let fireAimTime: number | null = null;
    if (r >= th.thumbUpOn) {
      if (this.thumb !== 'up') {
        this.thumb = 'up';
        this.upSince = t;
      }
      this.leftUpAt = null;
    } else if (this.thumb === 'up' && this.leftUpAt === null) {
      // thumb has started to move down: remember when, to use the aim from before the motion
      this.leftUpAt = t;
    }
    const armed = this.thumb === 'up' && t - this.upSince >= CONFIG.gestures.minUpMs;
    if (r <= th.thumbDownOn && this.thumb !== 'down') {
      if (this.thumb === 'up' && t - this.upSince >= CONFIG.gestures.minUpMs && this.fingerGun) {
        fired = true;
        fireAimTime = (this.leftUpAt ?? t) - CONFIG.gestures.aimLookbackMs;
      }
      this.thumb = 'down';
      this.leftUpAt = null;
    }

    // ---- open palm (held) ----
    const open = this.extended.every(Boolean) && r >= CONFIG.gestures.openPalmThumbOn;
    let openPalmTriggered = false;
    let openPalmProgress = 0;
    if (open) {
      if (this.openSince === null) this.openSince = t;
      openPalmProgress = Math.min(1, (t - this.openSince) / CONFIG.gestures.openPalmHoldMs);
      if (openPalmProgress >= 1 && !this.openFired) {
        this.openFired = true;
        openPalmTriggered = true;
      }
    } else if (!(this.extended[0] && this.extended[1] && this.extended[2])) {
      // only reset once the hand clearly closes, so a brief dip does not restart the timer
      this.openSince = null;
      this.openFired = false;
    }

    return {
      measures: m,
      extended: this.extended.slice(),
      curled: this.curled.slice(),
      fingerGun: this.fingerGun,
      fist: this.fist,
      openPalm: open,
      thumbUp: this.thumb === 'up',
      armed,
      fired,
      fireAimTime,
      grabbed,
      openPalmTriggered,
      openPalmProgress,
    };
  }
}

// ---------------------------------------------------------------------------
// Aim helpers
// ---------------------------------------------------------------------------

/**
 * Raw aim point in mirrored, normalized camera space (0..1, x grows to the user's right).
 * Mostly hand position, plus a small amount of index-finger pointing direction.
 */
export function rawAim(image: P3[], aspect = 4 / 3, gain = CONFIG.aim.pointingGain): { x: number; y: number } {
  const ids = [0, 5, 9, 13, 17];
  let x = 0;
  let y = 0;
  for (const i of ids) {
    x += image[i].x;
    y += image[i].y;
  }
  x /= ids.length;
  y /= ids.length;
  const pts = aspectCorrect(image, aspect);
  const palm = palmSize(pts) || 1e-6;
  const dx = (pts[8].x - pts[5].x) / palm / aspect;
  const dy = (pts[8].y - pts[5].y) / palm;
  // mirror x so that moving right moves right
  return { x: 1 - (x + gain * dx), y: y + gain * dy };
}

export interface Affine {
  // sx = a*x + b*y + c ; sy = d*x + e*y + f
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export function defaultAffine(): Affine {
  const [cx, cy] = CONFIG.aim.defaultCenter;
  const [sx, sy] = CONFIG.aim.defaultSpan;
  return { a: 1 / sx, b: 0, c: 0.5 - cx / sx, d: 0, e: 1 / sy, f: 0.5 - cy / sy };
}

export function applyAffine(A: Affine, p: { x: number; y: number }): { x: number; y: number } {
  return { x: A.a * p.x + A.b * p.y + A.c, y: A.d * p.x + A.e * p.y + A.f };
}

function solve3(m: number[][], v: number[]): number[] | null {
  // Cramer's rule for 3x3
  const det = (a: number[][]) =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) -
    a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) +
    a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const D = det(m);
  if (Math.abs(D) < 1e-12) return null;
  const out: number[] = [];
  for (let c = 0; c < 3; c++) {
    const mc = m.map((row, r) => row.map((val, k) => (k === c ? v[r] : val)));
    out.push(det(mc) / D);
  }
  return out;
}

/** Least-squares affine fit from raw aim points to screen points (normalized). */
export function fitAffine(src: { x: number; y: number }[], dst: { x: number; y: number }[]): Affine | null {
  if (src.length < 3) return null;
  const ata = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const atx = [0, 0, 0];
  const aty = [0, 0, 0];
  for (let i = 0; i < src.length; i++) {
    const row = [src[i].x, src[i].y, 1];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) ata[r][c] += row[r] * row[c];
      atx[r] += row[r] * dst[i].x;
      aty[r] += row[r] * dst[i].y;
    }
  }
  const px = solve3(ata, atx);
  const py = solve3(ata, aty);
  if (!px || !py) return null;
  return { a: px[0], b: px[1], c: px[2], d: py[0], e: py[1], f: py[2] };
}

/** Ring buffer of aim samples so a shot can use the aim from just before the thumb moved. */
export class AimHistory {
  private buf: { t: number; x: number; y: number }[] = [];
  constructor(private keepMs = CONFIG.aim.historyMs) {}
  push(t: number, x: number, y: number): void {
    this.buf.push({ t, x, y });
    const cutoff = t - this.keepMs;
    while (this.buf.length > 2 && this.buf[0].t < cutoff) this.buf.shift();
  }
  at(t: number): { x: number; y: number } | null {
    if (this.buf.length === 0) return null;
    if (t <= this.buf[0].t) return { x: this.buf[0].x, y: this.buf[0].y };
    for (let i = this.buf.length - 1; i >= 0; i--) {
      const a = this.buf[i];
      if (a.t <= t) {
        const b = this.buf[i + 1];
        if (!b) return { x: a.x, y: a.y };
        const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
        return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      }
    }
    return null;
  }
  clear(): void {
    this.buf = [];
  }
}

// ---------------------------------------------------------------------------
// Targets
// ---------------------------------------------------------------------------

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function distToRect(px: number, py: number, r: Rect): number {
  const dx = Math.max(r.x - px, 0, px - (r.x + r.w));
  const dy = Math.max(r.y - py, 0, py - (r.y + r.h));
  return Math.hypot(dx, dy);
}

/**
 * Pick exactly one target for a shot: the one nearest the reticle, within `tolerance` px.
 * A blast can never select two answers.
 */
export function pickTarget<T extends { rect: Rect }>(px: number, py: number, targets: T[], tolerance: number): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  let bestC = Infinity;
  for (const t of targets) {
    const d = distToRect(px, py, t.rect);
    if (d > tolerance) continue;
    const c = Math.hypot(px - (t.rect.x + t.rect.w / 2), py - (t.rect.y + t.rect.h / 2));
    if (d < bestD - 1e-9 || (Math.abs(d - bestD) <= 1e-9 && c < bestC)) {
      best = t;
      bestD = d;
      bestC = c;
    }
  }
  return best;
}
