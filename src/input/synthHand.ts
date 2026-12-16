/**
 * Synthetic MediaPipe-style hand landmarks. Used by unit tests and to pose the
 * robotic hand in mouse mode (so both paths share the same skeleton code).
 */
import type { P3 } from './Gestures';

export interface SynthOptions {
  indexCurl?: number; // 0 straight .. 1 fully curled
  otherCurl?: number; // middle, ring, pinky
  thumbDrop?: number; // 0 thumb cocked up .. 1 thumb dropped onto index
  thumbSpread?: number; // 0..1 extra spread (open palm)
  cx?: number; // wrist-ish image position (0..1)
  cy?: number;
  palm?: number; // palm size in image (fraction of frame height)
  rotX?: number; // radians
  rotY?: number;
  rotZ?: number;
  left?: boolean;
  aspect?: number;
  noise?: number; // stddev in meters (world) — image noise is derived
  rng?: () => number;
}

type V = [number, number, number];

const MCP: V[] = [
  [-0.022, -0.09, 0],
  [0, -0.095, 0],
  [0.02, -0.088, 0],
  [0.038, -0.075, 0],
];
const SEG: number[][] = [
  [0.04, 0.025, 0.022],
  [0.045, 0.028, 0.023],
  [0.042, 0.026, 0.022],
  [0.032, 0.02, 0.019],
];
const BEND = [1.45, 1.75, 1.2]; // radians at full curl for MCP, PIP, DIP

function gauss(rng: () => number): number {
  const u = Math.max(1e-9, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function rotate(p: V, rx: number, ry: number, rz: number): V {
  let [x, y, z] = p;
  // X
  let c = Math.cos(rx);
  let s = Math.sin(rx);
  [y, z] = [y * c - z * s, y * s + z * c];
  // Y
  c = Math.cos(ry);
  s = Math.sin(ry);
  [x, z] = [x * c + z * s, -x * s + z * c];
  // Z
  c = Math.cos(rz);
  s = Math.sin(rz);
  [x, y] = [x * c - y * s, x * s + y * c];
  return [x, y, z];
}

function lerp(a: V, b: V, k: number): V {
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

export function synthHand(o: SynthOptions = {}): { image: P3[]; world: P3[] } {
  const indexCurl = o.indexCurl ?? 0;
  const otherCurl = o.otherCurl ?? 0;
  const thumbDrop = o.thumbDrop ?? 0;
  const spread = o.thumbSpread ?? 0;
  const rng = o.rng ?? Math.random;
  const noise = o.noise ?? 0;

  const pts: V[] = new Array(21);
  pts[0] = [0, 0, 0];
  // fingers: bend toward the camera (-z) as they curl
  for (let f = 0; f < 4; f++) {
    const curl = f === 0 ? indexCurl : otherCurl;
    let p: V = MCP[f];
    pts[5 + f * 4] = p;
    let ang = 0;
    for (let s = 0; s < 3; s++) {
      ang += BEND[s] * curl;
      const len = SEG[f][s];
      // direction: starts pointing up (-y), rotates about x toward -z
      const dir: V = [MCP[f][0] * 0.15, -Math.cos(ang), -Math.sin(ang)];
      const n = Math.hypot(...dir);
      p = [p[0] + (dir[0] / n) * len, p[1] + (dir[1] / n) * len, p[2] + (dir[2] / n) * len];
      pts[5 + f * 4 + s + 1] = p;
    }
  }
  // thumb
  const cmc: V = [-0.025, -0.022, -0.005];
  const upTip: V = [-0.085 - 0.01 * spread, -0.045 + 0.01 * spread, -0.012];
  const downTip: V = [-0.03, -0.088, -0.016];
  const tip = lerp(upTip, downTip, thumbDrop);
  pts[1] = cmc;
  pts[2] = lerp(cmc, tip, 0.4);
  pts[3] = lerp(cmc, tip, 0.72);
  pts[4] = tip;

  const sign = o.left ? -1 : 1;
  const world: P3[] = [];
  // MediaPipe world landmarks are centered near the hand's middle; mimic that.
  const center: V = [0, -0.05, 0];
  for (let i = 0; i < 21; i++) {
    let p: V = [pts[i][0] * sign, pts[i][1], pts[i][2]];
    p = rotate([p[0] - center[0], p[1] - center[1], p[2] - center[2]], o.rotX ?? 0, o.rotY ?? 0, o.rotZ ?? 0);
    if (noise > 0) p = [p[0] + gauss(rng) * noise, p[1] + gauss(rng) * noise, p[2] + gauss(rng) * noise];
    world.push({ x: p[0], y: p[1], z: p[2] });
  }

  const aspect = o.aspect ?? 4 / 3;
  const palmImg = o.palm ?? 0.2; // fraction of frame height
  const k = palmImg / 0.0925; // image-height units per meter
  const cx = o.cx ?? 0.5;
  const cy = o.cy ?? 0.6;
  const w0 = world[0];
  const image: P3[] = world.map((p) => ({
    x: cx + ((p.x - w0.x) * k) / aspect,
    y: cy + (p.y - w0.y) * k,
    z: (p.z - w0.z) * k,
  }));
  return { image, world };
}
