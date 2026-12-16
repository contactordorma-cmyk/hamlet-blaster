/**
 * One Euro filter (Casiez et al. 2012): adaptive low-pass filter.
 * Slow movement → low cutoff → steady. Fast movement → high cutoff → little lag.
 */
export interface OneEuroParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

export class OneEuroFilter {
  private x: number | null = null;
  private dx = 0;
  private lastT = 0;
  constructor(private p: OneEuroParams) {}

  reset(): void {
    this.x = null;
    this.dx = 0;
  }

  /** t in milliseconds */
  filter(value: number, t: number): number {
    if (this.x === null) {
      this.x = value;
      this.lastT = t;
      this.dx = 0;
      return value;
    }
    let dt = (t - this.lastT) / 1000;
    if (dt <= 0) dt = 1 / 60;
    if (dt > 0.5) {
      // long gap: restart instead of smearing across it
      this.x = value;
      this.dx = 0;
      this.lastT = t;
      return value;
    }
    this.lastT = t;
    const rawDx = (value - this.x) / dt;
    this.dx = this.dx + alpha(this.p.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.p.minCutoff + this.p.beta * Math.abs(this.dx);
    this.x = this.x + alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

export class OneEuroVecArray {
  private filters: OneEuroFilter[];
  constructor(count: number, p: OneEuroParams) {
    this.filters = Array.from({ length: count }, () => new OneEuroFilter(p));
  }
  reset(): void {
    for (const f of this.filters) f.reset();
  }
  filter(values: number[], t: number): number[] {
    return values.map((v, i) => this.filters[i].filter(v, t));
  }
}
