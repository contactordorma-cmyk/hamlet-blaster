import { describe, expect, it } from 'vitest';
import { AimHistory, GestureRecognizer, fitAffine, applyAffine, measure, pickTarget, rawAim } from '../src/input/Gestures';
import { synthHand, type SynthOptions } from '../src/input/synthHand';

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const GUN: SynthOptions = { indexCurl: 0, otherCurl: 1, thumbDrop: 0 };

/** Feed a sequence of synthetic frames at 30 fps; return the frames that fired. */
function run(rec: GestureRecognizer, frames: SynthOptions[], t0 = 0) {
  const shots: { i: number; aimT: number | null }[] = [];
  frames.forEach((o, i) => {
    const h = synthHand(o);
    const g = rec.update({ t: t0 + i * 33, image: h.image, world: h.world });
    if (g.fired) shots.push({ i, aimT: g.fireAimTime });
  });
  return shots;
}

function thumbDropSequence(base: SynthOptions, holdFrames = 10, dropFrames = 4, downFrames = 8, upFrames = 4): SynthOptions[] {
  const seq: SynthOptions[] = [];
  for (let i = 0; i < holdFrames; i++) seq.push({ ...base, thumbDrop: 0 });
  for (let i = 1; i <= dropFrames; i++) seq.push({ ...base, thumbDrop: i / dropFrames });
  for (let i = 0; i < downFrames; i++) seq.push({ ...base, thumbDrop: 1 });
  for (let i = 1; i <= upFrames; i++) seq.push({ ...base, thumbDrop: 1 - i / upFrames });
  for (let i = 0; i < holdFrames; i++) seq.push({ ...base, thumbDrop: 0 });
  return seq;
}

describe('synthetic hand sanity', () => {
  it('produces ratios in the expected ranges', () => {
    const open = measure(synthHand({ thumbSpread: 1 }).world);
    const gun = measure(synthHand(GUN).world);
    const dropped = measure(synthHand({ ...GUN, thumbDrop: 1 }).world);
    const fist = measure(synthHand({ indexCurl: 1, otherCurl: 1, thumbDrop: 1 }).world);
    expect(open.fingerRatio.every((r) => r > 1.6)).toBe(true);
    expect(gun.fingerRatio[0]).toBeGreaterThan(1.6);
    expect(gun.fingerRatio.slice(1).every((r) => r < 1.25)).toBe(true);
    expect(gun.thumbRatio).toBeGreaterThan(0.6);
    expect(dropped.thumbRatio).toBeLessThan(0.3);
    expect(fist.fingerRatio.every((r) => r < 1.25)).toBe(true);
  });
});

describe('thumb-drop firing', () => {
  it('one thumb drop makes exactly one shot', () => {
    const rec = new GestureRecognizer();
    const shots = run(rec, thumbDropSequence(GUN));
    expect(shots).toHaveLength(1);
  });

  it('one drop = one shot at any distance, angle and hand', () => {
    const variants: SynthOptions[] = [
      { ...GUN, palm: 0.08 },
      { ...GUN, palm: 0.35 },
      { ...GUN, rotY: 1.2, rotX: 0.3 },
      { ...GUN, rotZ: -0.6, left: true },
      { ...GUN, left: true, palm: 0.12, rotY: -0.9 },
    ];
    for (const v of variants) {
      expect(run(new GestureRecognizer(), thumbDropSequence(v)), JSON.stringify(v)).toHaveLength(1);
      // image-only path (no world landmarks) must agree
      const rec = new GestureRecognizer();
      let n = 0;
      thumbDropSequence(v).forEach((o, i) => {
        const h = synthHand(o);
        if (rec.update({ t: i * 33, image: h.image }).fired) n++;
      });
      expect(n, 'image-only ' + JSON.stringify(v)).toBe(1);
    }
  });

  it('holding the thumb down does not keep firing; it must lift to re-arm', () => {
    const rec = new GestureRecognizer();
    const seq = thumbDropSequence(GUN, 10, 4, 60, 0); // stays down for 2 s, never lifts
    expect(run(rec, seq.slice(0, 74))).toHaveLength(1);
  });

  it('three drops make three shots', () => {
    const rec = new GestureRecognizer();
    const seq = [...thumbDropSequence(GUN), ...thumbDropSequence(GUN), ...thumbDropSequence(GUN)];
    expect(run(rec, seq)).toHaveLength(3);
  });

  it('jitter makes no shots', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const rng = seeded(seed);
      const rec = new GestureRecognizer();
      const frames: SynthOptions[] = [];
      for (let i = 0; i < 300; i++) {
        frames.push({
          ...GUN,
          thumbDrop: Math.max(0, Math.min(1, 0.15 + (rng() - 0.5) * 0.3)), // thumb wobbles near the top
          noise: 0.0025, // 2.5 mm landmark noise
          rotY: (rng() - 0.5) * 0.2,
          cx: 0.5 + (rng() - 0.5) * 0.02,
          rng,
        });
      }
      expect(run(rec, frames), `seed ${seed}`).toHaveLength(0);
    }
  });

  it('jitter while the thumb is held down makes no extra shots', () => {
    const rng = seeded(99);
    const rec = new GestureRecognizer();
    const frames: SynthOptions[] = thumbDropSequence(GUN, 10, 4, 0, 0).slice(0, 14);
    for (let i = 0; i < 200; i++) frames.push({ ...GUN, thumbDrop: 0.8 + (rng() - 0.5) * 0.3, noise: 0.0025, rng });
    expect(run(rec, frames)).toHaveLength(1);
  });

  it('does not fire unless the hand is in a finger-gun pose', () => {
    const rec = new GestureRecognizer();
    expect(run(rec, thumbDropSequence({ indexCurl: 0, otherCurl: 0 }))).toHaveLength(0);
  });

  it('uses the aim from ~100 ms before the thumb started moving', () => {
    const rec = new GestureRecognizer();
    const shots = run(rec, thumbDropSequence(GUN, 10, 4, 8, 4));
    expect(shots).toHaveLength(1);
    // thumb starts moving at frame 10 (t=330); the ratio leaves "up" a frame or two later
    const aimT = shots[0].aimT!;
    expect(aimT).toBeLessThanOrEqual(10 * 33 + 2 * 33 - 100);
    expect(aimT).toBeGreaterThanOrEqual(9 * 33 - 100);
  });
});

describe('other gestures', () => {
  it('open palm must be held 0.6 s to trigger, once', () => {
    const rec = new GestureRecognizer();
    let triggers = 0;
    let firstAt = -1;
    for (let i = 0; i < 60; i++) {
      const h = synthHand({ thumbSpread: 1 });
      const g = rec.update({ t: i * 33, image: h.image, world: h.world });
      if (g.openPalmTriggered) {
        triggers++;
        if (firstAt < 0) firstAt = i * 33;
      }
    }
    expect(triggers).toBe(1);
    expect(firstAt).toBeGreaterThanOrEqual(600);
    expect(firstAt).toBeLessThan(700);
  });

  it('closing the hand produces one grab', () => {
    const rec = new GestureRecognizer();
    let grabs = 0;
    for (let i = 0; i < 40; i++) {
      const c = Math.min(1, Math.max(0, (i - 10) / 8));
      const h = synthHand({ indexCurl: c, otherCurl: c, thumbDrop: c });
      if (rec.update({ t: i * 33, image: h.image, world: h.world }).grabbed) grabs++;
    }
    expect(grabs).toBe(1);
  });
});

describe('aim', () => {
  it('mirrors: moving the real hand to the camera image left moves the aim right', () => {
    const a = rawAim(synthHand({ ...GUN, cx: 0.3 }).image);
    const b = rawAim(synthHand({ ...GUN, cx: 0.7 }).image);
    expect(a.x).toBeGreaterThan(b.x);
  });

  it('fits an affine calibration from four corners', () => {
    const src = [{ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.32 }, { x: 0.68, y: 0.7 }, { x: 0.31, y: 0.69 }];
    const dst = [{ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }, { x: 0.9, y: 0.9 }, { x: 0.1, y: 0.9 }];
    const A = fitAffine(src, dst)!;
    for (let i = 0; i < 4; i++) {
      const p = applyAffine(A, src[i]);
      expect(Math.abs(p.x - dst[i].x)).toBeLessThan(0.03);
      expect(Math.abs(p.y - dst[i].y)).toBeLessThan(0.03);
    }
  });

  it('aim history interpolates past samples', () => {
    const h = new AimHistory();
    h.push(0, 0, 0);
    h.push(100, 100, 50);
    expect(h.at(50)).toEqual({ x: 50, y: 25 });
    expect(h.at(-10)).toEqual({ x: 0, y: 0 });
  });

  it('a blast picks exactly one target: the nearest to the reticle', () => {
    const targets = [
      { id: 'a', rect: { x: 0, y: 0, w: 100, h: 50 } },
      { id: 'b', rect: { x: 120, y: 0, w: 100, h: 50 } },
    ];
    // between the two, wide tolerance: both in range → still only one, the closer one
    expect(pickTarget(105, 25, targets, 80)?.id).toBe('a');
    expect(pickTarget(116, 25, targets, 80)?.id).toBe('b');
    expect(pickTarget(50, 25, targets, 0)?.id).toBe('a');
    expect(pickTarget(500, 500, targets, 20)).toBeNull();
  });
});
