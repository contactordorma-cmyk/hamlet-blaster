import { CONFIG, defaultThresholds, type GestureThresholds } from '../config';
import type { Calibration } from '../settings';
import { fitAffine, type HandMeasures } from './Gestures';

export type CalStep = 'open' | 'gun' | 'drop' | 'corner0' | 'corner1' | 'corner2' | 'corner3' | 'done';

export const CORNERS = [
  { x: 0.1, y: 0.12 },
  { x: 0.9, y: 0.12 },
  { x: 0.9, y: 0.85 },
  { x: 0.1, y: 0.85 },
];

export const STEP_TEXT: Record<CalStep, string> = {
  open: 'Show an open hand to the camera, fingers spread.',
  gun: 'Make a finger gun: index finger out, other three curled, thumb up.',
  drop: 'Drop your thumb like a hammer, then lift it. Do it twice.',
  corner0: 'Finger gun: point at the glowing dot (top left) and hold still.',
  corner1: 'Point at the dot (top right) and hold still.',
  corner2: 'Point at the dot (bottom right) and hold still.',
  corner3: 'Point at the dot (bottom left) and hold still.',
  done: 'Calibrated!',
};

const median = (a: number[]) => {
  if (a.length === 0) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

export class CalibrationRun {
  step: CalStep = 'open';
  progress = 0; // 0..1 within the current step
  private holdStart: number | null = null;
  private openSamples: number[][] = [];
  private openThumb: number[] = [];
  private gunSamples: number[][] = [];
  private gunThumb: number[] = [];
  private sizes: number[] = [];
  private dips: number[] = [];
  private inDip = false;
  private dipMin = Infinity;
  private cornerSamples: { x: number; y: number }[] = [];
  private corners: { x: number; y: number }[] = [];
  private recent: { t: number; x: number; y: number }[] = [];

  update(t: number, m: HandMeasures | null, raw: { x: number; y: number } | null, imageSize: number): void {
    if (this.step === 'done') return;
    if (!m) {
      this.holdStart = null;
      this.progress = Math.max(0, this.progress - 0.02);
      return;
    }
    const f = m.fingerRatio;
    const hold = (cond: boolean, ms: number, onSample: () => void, next: CalStep) => {
      if (!cond) {
        this.holdStart = null;
        this.progress = 0;
        return;
      }
      if (this.holdStart === null) this.holdStart = t;
      onSample();
      this.progress = Math.min(1, (t - this.holdStart) / ms);
      if (this.progress >= 1) this.advance(next);
    };
    switch (this.step) {
      case 'open':
        hold(f.every((r) => r > 1.4) && m.thumbRatio > 0.4, 1300, () => {
          this.openSamples.push(f.slice());
          this.openThumb.push(m.thumbRatio);
        }, 'gun');
        break;
      case 'gun': {
        const others = (f[1] + f[2] + f[3]) / 3;
        hold(f[0] > 1.35 && others < f[0] - 0.3 && m.thumbRatio > 0.35, 1300, () => {
          this.gunSamples.push(f.slice());
          this.gunThumb.push(m.thumbRatio);
          this.sizes.push(imageSize);
        }, 'drop');
        break;
      }
      case 'drop': {
        const up = median(this.gunThumb) || CONFIG.gestures.thumbUpOn + 0.2;
        const r = m.thumbRatio;
        if (!this.inDip && r < up * 0.62) {
          this.inDip = true;
          this.dipMin = r;
        } else if (this.inDip) {
          this.dipMin = Math.min(this.dipMin, r);
          if (r > up * 0.85) {
            this.inDip = false;
            this.dips.push(this.dipMin);
          }
        }
        this.progress = this.dips.length / 2;
        if (this.dips.length >= 2) this.advance('corner0');
        break;
      }
      default: {
        if (!raw) return;
        const ci = Number(this.step.slice(-1));
        this.recent.push({ t, ...raw });
        while (this.recent.length && this.recent[0].t < t - 500) this.recent.shift();
        const xs = this.recent.map((p) => p.x);
        const ys = this.recent.map((p) => p.y);
        const spread = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
        hold(this.recent.length > 4 && spread < 0.03, 900, () => this.cornerSamples.push(raw), ci < 3 ? (`corner${ci + 1}` as CalStep) : 'done');
        break;
      }
    }
  }

  private advance(next: CalStep): void {
    if (this.step.startsWith('corner')) {
      const s = this.cornerSamples.slice(-12);
      this.corners.push({ x: median(s.map((p) => p.x)), y: median(s.map((p) => p.y)) });
      this.cornerSamples = [];
      this.recent = [];
    }
    this.step = next;
    this.progress = 0;
    this.holdStart = null;
  }

  /** Skip the remaining aim corners (keeps the gesture thresholds). */
  skip(): void {
    this.step = 'done';
  }

  result(): Calibration {
    const th: GestureThresholds = defaultThresholds();
    if (this.openSamples.length && this.gunSamples.length) {
      for (let i = 0; i < 4; i++) {
        const ext = median(this.openSamples.map((s) => s[i]));
        const curl = i === 0 ? Math.min(1.1, ext * 0.58) : median(this.gunSamples.map((s) => s[i]));
        const span = ext - curl;
        if (span < 0.3) continue;
        th.fingerExtOn[i] = curl + 0.62 * span;
        th.fingerExtOff[i] = curl + 0.48 * span;
        th.fingerCurlOn[i] = curl + 0.3 * span;
        th.fingerCurlOff[i] = curl + 0.42 * span;
      }
    }
    if (this.gunThumb.length && this.dips.length >= 2) {
      const up = median(this.gunThumb);
      const down = median(this.dips);
      const gap = up - down;
      if (gap > 0.15) {
        th.thumbUpOn = down + 0.68 * gap;
        th.thumbDownOn = down + 0.3 * gap;
      }
    }
    const affine =
      this.corners.length === 4
        ? fitAffine(
            this.corners,
            CORNERS.map((c) => ({ x: c.x, y: c.y })),
          )
        : null;
    return {
      version: 1,
      thresholds: th,
      affine,
      depthBaseline: this.sizes.length ? median(this.sizes) : null,
      createdAt: Date.now(),
    };
  }
}
