import * as THREE from 'three';
import { CONFIG } from '../config';
import type { HandFrame, P3 } from '../input/Gestures';
import { GestureRecognizer, type GestureState } from '../input/Gestures';
import type { Stage } from '../render/Stage';
import { OneEuroVecArray } from './OneEuro';

const HAND_SCALE = 9; // scene units per meter of real hand

/**
 * One tracked hand: One Euro smoothing on every landmark, gestures on the smoothed frames,
 * and a scene-space pose that is interpolated between camera frames so it renders at
 * display rate even when tracking runs at 30 fps.
 */
export class HandRig {
  private fImage: OneEuroVecArray;
  private fWorld: OneEuroVecArray;
  readonly gestures: GestureRecognizer;
  lastFrame: HandFrame | null = null;
  lastGesture: GestureState | null = null;
  lastSeen = -Infinity;
  label = '';
  private from: THREE.Vector3[] = Array.from({ length: 21 }, () => new THREE.Vector3());
  private to: THREE.Vector3[] = Array.from({ length: 21 }, () => new THREE.Vector3());
  readonly pose: THREE.Vector3[] = Array.from({ length: 21 }, () => new THREE.Vector3());
  private t0 = 0;
  private interval = 33;
  private hasPose = false;
  /** palm size in the image, fraction of frame height (used for grab reach + depth) */
  imageSize = 0.2;
  screenPos = { x: 0, y: 0 };

  constructor(aspect: number) {
    this.fImage = new OneEuroVecArray(63, CONFIG.oneEuro.image);
    this.fWorld = new OneEuroVecArray(63, CONFIG.oneEuro.world);
    this.gestures = new GestureRecognizer(undefined, aspect);
  }

  reset(): void {
    this.fImage.reset();
    this.fWorld.reset();
    this.gestures.reset();
    this.hasPose = false;
    this.lastFrame = null;
    this.lastGesture = null;
  }

  /** Feed a raw MediaPipe hand. Returns the gesture state for this frame. */
  ingest(t: number, image: P3[], world: P3[], label: string): GestureState {
    if (t - this.lastSeen > 400) {
      this.fImage.reset();
      this.fWorld.reset();
      this.gestures.reset();
    }
    const fi = this.fImage.filter(image.flatMap((p) => [p.x, p.y, p.z]), t);
    const fw = world.length === 21 ? this.fWorld.filter(world.flatMap((p) => [p.x, p.y, p.z]), t) : null;
    const img: P3[] = [];
    const wld: P3[] = [];
    for (let i = 0; i < 21; i++) {
      img.push({ x: fi[i * 3], y: fi[i * 3 + 1], z: fi[i * 3 + 2] });
      if (fw) wld.push({ x: fw[i * 3], y: fw[i * 3 + 1], z: fw[i * 3 + 2] });
    }
    if (this.lastSeen > 0 && t - this.lastSeen < 200) this.interval += (t - this.lastSeen - this.interval) * 0.2;
    this.lastSeen = t;
    this.label = label;
    this.lastFrame = { t, image: img, world: fw ? wld : undefined };
    this.lastGesture = this.gestures.update(this.lastFrame);
    return this.lastGesture;
  }

  /** Convert the latest frame into a scene-space target pose and start interpolating toward it. */
  retarget(stage: Stage, aspect: number, depthBaseline: number, now: number): void {
    const f = this.lastFrame;
    if (!f) return;
    const img = f.image;
    const size = Math.hypot((img[0].x - img[9].x) * aspect, img[0].y - img[9].y);
    this.imageSize = size;
    // mirrored placement, kept in the lower part of the screen so the hand does not cover text
    const u = 1 - img[0].x;
    const sx = 0.06 + 0.88 * THREE.MathUtils.clamp((u - 0.12) / 0.76, 0, 1);
    const sy = 0.62 + 0.36 * THREE.MathUtils.clamp((img[0].y - 0.3) / 0.65, 0, 1);
    const grow = THREE.MathUtils.clamp(size / depthBaseline - 1, -0.6, 1.2);
    const z = 4.2 - CONFIG.depth.gain * grow; // reaching toward the camera pushes the hand forward
    const anchor = stage.screenToWorld(sx * stage.W, sy * stage.H, z);
    this.screenPos = { x: (1 - (img[0].x + img[9].x) / 2) * stage.W, y: sy * stage.H };
    const w = f.world ?? img.map((p) => ({ x: p.x * aspect * 0.4, y: p.y * 0.4, z: p.z * 0.4 }));
    for (let i = 0; i < 21; i++) {
      this.from[i].copy(this.hasPose ? this.pose[i] : this.to[i]);
      // first-person: mirror x, flip y (image y is down), keep depth sign so curling fingers move away from you
      this.to[i].set(
        anchor.x - (w[i].x - w[0].x) * HAND_SCALE,
        anchor.y - (w[i].y - w[0].y) * HAND_SCALE,
        anchor.z + (w[i].z - w[0].z) * HAND_SCALE,
      );
      if (!this.hasPose) this.from[i].copy(this.to[i]);
    }
    this.hasPose = true;
    this.t0 = now;
  }

  /** Interpolated pose at render time. */
  sample(now: number): THREE.Vector3[] {
    const k = THREE.MathUtils.clamp((now - this.t0) / Math.max(16, this.interval), 0, 1);
    for (let i = 0; i < 21; i++) this.pose[i].lerpVectors(this.from[i], this.to[i], k);
    return this.pose;
  }

  /** 1 = fully visible, fades after the hold time. */
  opacity(now: number): number {
    const gone = now - this.lastSeen;
    if (gone <= CONFIG.tracking.holdMs) return 1;
    return Math.max(0, 1 - (gone - CONFIG.tracking.holdMs) / CONFIG.tracking.fadeMs);
  }

  tracked(now: number): boolean {
    return now - this.lastSeen <= CONFIG.tracking.holdMs;
  }
}

/** Rotate a pose about the wrist so the index finger points toward `target` (partial, for stability). */
export function aimPose(pts: THREE.Vector3[], target: THREE.Vector3, amount: number): void {
  const pivot = pts[0].clone();
  const cur = new THREE.Vector3().subVectors(pts[8], pts[5]).normalize();
  const want = new THREE.Vector3().subVectors(target, pts[5]).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(cur, want);
  q.slerp(new THREE.Quaternion(), 1 - amount);
  for (const p of pts) p.sub(pivot).applyQuaternion(q).add(pivot);
}

/** Build a scene-space pose from synthetic landmarks (mouse mode). */
export function poseFromWorld(world: P3[], anchor: THREE.Vector3, out: THREE.Vector3[]): THREE.Vector3[] {
  for (let i = 0; i < 21; i++) {
    out[i].set(
      anchor.x - (world[i].x - world[0].x) * HAND_SCALE,
      anchor.y - (world[i].y - world[0].y) * HAND_SCALE,
      anchor.z + (world[i].z - world[0].z) * HAND_SCALE,
    );
  }
  return out;
}
