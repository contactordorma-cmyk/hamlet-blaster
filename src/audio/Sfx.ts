/** All sounds are synthesized with the Web Audio API. No audio files. */
export type WeaponId = 'pulse' | 'scatter' | 'rail' | 'plasma' | 'crossbow';

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private ambient: { stop: () => void } | null = null;
  private vol = 0.7;

  setVolume(v: number): void {
    this.vol = v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v * 0.6, this.ctx.currentTime, 0.05);
  }

  /** Must be called from a user gesture. */
  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.vol * 0.6;
      const comp = this.ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(this.ctx.destination);
      const len = this.ctx.sampleRate * 1.5;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private get ok(): boolean {
    return !!this.ctx && !!this.master && this.vol > 0;
  }

  private tone(
    type: OracleType,
    f0: number,
    f1: number,
    dur: number,
    gain: number,
    delay = 0,
    dest: AudioNode | null = null,
  ): void {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest ?? this.master!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noise(dur: number, gain: number, filterType: BiquadFilterType, f0: number, f1: number, delay = 0, q = 1): void {
    const c = this.ctx!;
    const t = c.currentTime + delay;
    const s = c.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = c.createBiquadFilter();
    f.type = filterType;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(this.master!);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + 0.05);
  }

  fire(w: WeaponId): void {
    if (!this.ok) return;
    switch (w) {
      case 'pulse':
        this.tone('square', 1400, 260, 0.13, 0.25);
        this.tone('sine', 900, 120, 0.1, 0.3);
        break;
      case 'scatter':
        this.noise(0.35, 0.6, 'lowpass', 3000, 200);
        this.tone('sawtooth', 300, 60, 0.25, 0.25);
        break;
      case 'rail':
        this.tone('sawtooth', 2400, 80, 0.45, 0.25);
        this.noise(0.4, 0.4, 'bandpass', 6000, 400, 0, 4);
        this.tone('sine', 120, 40, 0.5, 0.5);
        break;
      case 'plasma':
        this.tone('sine', 180, 520, 0.35, 0.4);
        this.tone('triangle', 90, 60, 0.4, 0.35);
        break;
      case 'crossbow':
        this.tone('triangle', 660, 1320, 0.08, 0.2);
        this.noise(0.18, 0.35, 'highpass', 2000, 6000);
        this.tone('sine', 1760, 880, 0.3, 0.12, 0.02);
        break;
    }
  }

  charge(): void {
    if (!this.ok) return;
    this.tone('sawtooth', 200, 1800, 0.5, 0.12);
    this.tone('sine', 400, 3600, 0.5, 0.08);
  }

  explode(big = false): void {
    if (!this.ok) return;
    this.noise(big ? 0.9 : 0.5, big ? 0.9 : 0.6, 'lowpass', big ? 2200 : 3500, 60);
    this.tone('sine', 140, 30, big ? 0.7 : 0.4, 0.6);
  }

  correct(streak: number): void {
    if (!this.ok) return;
    const base = 523.25 * Math.pow(2, Math.min(streak, 12) / 12);
    [0, 4, 7, 12].forEach((s, i) => this.tone('triangle', base * Math.pow(2, s / 12), base * Math.pow(2, s / 12), 0.22, 0.18, 0.06 + i * 0.06));
  }

  wrong(): void {
    if (!this.ok) return;
    this.noise(0.25, 0.4, 'bandpass', 4000, 1500, 0, 6);
    this.tone('square', 220, 110, 0.35, 0.18, 0.05);
    this.tone('square', 207, 98, 0.35, 0.14, 0.05);
  }

  deflect(): void {
    if (!this.ok) return;
    this.tone('sine', 2200, 1800, 0.18, 0.15);
    this.tone('sine', 3300, 2900, 0.12, 0.08);
  }

  miss(): void {
    if (!this.ok) return;
    this.noise(0.12, 0.15, 'highpass', 1500, 4000);
  }

  grab(): void {
    if (!this.ok) return;
    this.tone('square', 120, 90, 0.08, 0.3);
    this.tone('triangle', 880, 1320, 0.15, 0.15, 0.04);
  }

  click(): void {
    if (!this.ok) return;
    this.tone('triangle', 1200, 900, 0.05, 0.12);
  }

  lock(): void {
    if (!this.ok) return;
    this.tone('sine', 660, 990, 0.2, 0.2);
    this.tone('sine', 990, 1320, 0.25, 0.15, 0.08);
  }

  unlock2(): void {
    if (!this.ok) return;
    [0, 3, 7, 10, 15].forEach((s, i) => this.tone('triangle', 392 * Math.pow(2, s / 12), 392 * Math.pow(2, s / 12), 0.3, 0.16, i * 0.07));
  }

  boss(): void {
    if (!this.ok) return;
    this.tone('sawtooth', 55, 50, 1.4, 0.35);
    this.tone('sawtooth', 82, 75, 1.4, 0.25, 0.1);
    this.noise(1.2, 0.25, 'lowpass', 400, 100);
  }

  tick(): void {
    if (!this.ok) return;
    this.tone('sine', 1500, 1500, 0.04, 0.08);
  }

  /** Quiet wind + low drone for the battlements. */
  startAmbient(): void {
    if (!this.ok || this.ambient) return;
    const c = this.ctx!;
    const s = c.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 380;
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoG = c.createGain();
    lfoG.gain.value = 180;
    lfo.connect(lfoG).connect(f.frequency);
    const g = c.createGain();
    g.gain.value = 0.05;
    s.connect(f).connect(g).connect(this.master!);
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.value = 55;
    const og = c.createGain();
    og.gain.value = 0.025;
    o.connect(og).connect(this.master!);
    s.start();
    lfo.start();
    o.start();
    this.ambient = {
      stop: () => {
        s.stop();
        lfo.stop();
        o.stop();
      },
    };
  }
}

type OracleType = OscillatorType;
