import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * Two WebGL layers share one camera:
 *   background (castle, drones)  →  DOM answer cards  →  foreground (hand, weapons, effects)
 * so text is always drawn over the scenery, and shots/explosions draw over the text.
 */
export class Stage {
  readonly camera: THREE.PerspectiveCamera;
  readonly bgScene = new THREE.Scene();
  readonly fgScene = new THREE.Scene();
  readonly bg: THREE.WebGLRenderer;
  readonly fg: THREE.WebGLRenderer;
  W = 1280;
  H = 720;
  shake = 0;
  private shakeOffset = new THREE.Vector2();
  private tmp = new THREE.Vector3();

  constructor(bgCanvas: HTMLCanvasElement, fgCanvas: HTMLCanvasElement) {
    this.camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 400);
    this.camera.position.set(0, 0, 10);
    this.camera.lookAt(0, 0, 0);
    this.bg = new THREE.WebGLRenderer({ canvas: bgCanvas, antialias: true, powerPreference: 'high-performance' });
    this.fg = new THREE.WebGLRenderer({ canvas: fgCanvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    for (const r of [this.bg, this.fg]) {
      r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      r.outputColorSpace = THREE.SRGBColorSpace;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = 1.1;
    }
    this.fg.setClearColor(0x000000, 0);
    const pmrem = new THREE.PMREMGenerator(this.fg);
    this.fgScene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    const pmrem2 = new THREE.PMREMGenerator(this.bg);
    this.bgScene.environment = pmrem2.fromScene(new RoomEnvironment(), 0.04).texture;
    this.bgScene.environmentIntensity = 0.25;
    this.resize();
  }

  resize(): void {
    this.W = window.innerWidth;
    this.H = window.innerHeight;
    this.camera.aspect = this.W / this.H;
    this.camera.updateProjectionMatrix();
    this.bg.setSize(this.W, this.H, false);
    this.fg.setSize(this.W, this.H, false);
  }

  /** Screen px → world point on the plane z = `z`. */
  screenToWorld(px: number, py: number, z = 0, out = new THREE.Vector3()): THREE.Vector3 {
    const ndc = this.tmp.set((px / this.W) * 2 - 1, -(py / this.H) * 2 + 1, 0.5).unproject(this.camera);
    const cam = this.camera.position;
    const dir = ndc.sub(cam);
    const t = (z - cam.z) / dir.z;
    return out.copy(cam).addScaledVector(dir, t);
  }

  worldToScreen(v: THREE.Vector3): { x: number; y: number } {
    const p = this.tmp.copy(v).project(this.camera);
    return { x: (p.x * 0.5 + 0.5) * this.W, y: (-p.y * 0.5 + 0.5) * this.H };
  }

  /** World size of one screen pixel at depth z. */
  pxToWorld(z = 0): number {
    const d = this.camera.position.z - z;
    return (2 * d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / this.H;
  }

  addShake(amount: number): void {
    this.shake = Math.min(1, this.shake + amount);
  }

  /** Returns the CSS shake offset in px so the DOM layer can follow. */
  render(dt: number, reducedMotion: boolean): { x: number; y: number } {
    if (reducedMotion) this.shake = 0;
    this.shake = Math.max(0, this.shake - dt * 3.5);
    const s = this.shake * this.shake;
    this.shakeOffset.set((Math.random() - 0.5) * 18 * s, (Math.random() - 0.5) * 18 * s);
    const k = this.pxToWorld(0);
    this.camera.position.x = this.shakeOffset.x * k;
    this.camera.position.y = -this.shakeOffset.y * k;
    this.camera.updateMatrixWorld();
    this.bg.render(this.bgScene, this.camera);
    this.fg.render(this.fgScene, this.camera);
    this.camera.position.set(0, 0, 10);
    return { x: this.shakeOffset.x, y: this.shakeOffset.y };
  }
}

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function glowTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)'): THREE.CanvasTexture {
  return canvasTexture(128, 128, (g) => {
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, inner);
    grd.addColorStop(0.25, inner.replace(/[\d.]+\)$/, '0.55)'));
    grd.addColorStop(1, outer);
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
  });
}

/** Brushed metal: fine horizontal streaks. */
export function brushedTexture(): THREE.CanvasTexture {
  const t = canvasTexture(256, 256, (g) => {
    g.fillStyle = '#8d939c';
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1400; i++) {
      const y = Math.random() * 256;
      const l = 40 + Math.random() * 200;
      const x = Math.random() * 256;
      const v = 120 + Math.floor(Math.random() * 90);
      g.strokeStyle = `rgba(${v},${v + 4},${v + 10},${0.15 + Math.random() * 0.25})`;
      g.lineWidth = Math.random() < 0.85 ? 0.6 : 1.2;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + l, y + (Math.random() - 0.5) * 1.5);
      g.stroke();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function stoneTexture(): THREE.CanvasTexture {
  const t = canvasTexture(512, 256, (g) => {
    g.fillStyle = '#1b1f2a';
    g.fillRect(0, 0, 512, 256);
    const bh = 32;
    for (let row = 0; row < 8; row++) {
      const off = row % 2 ? 0 : 40;
      for (let x = -80; x < 512; x += 80) {
        const v = 26 + Math.floor(Math.random() * 18);
        g.fillStyle = `rgb(${v},${v + 3},${v + 10})`;
        g.fillRect(x + off + 2, row * bh + 2, 76, bh - 4);
        for (let k = 0; k < 30; k++) {
          const n = v + Math.floor((Math.random() - 0.5) * 14);
          g.fillStyle = `rgba(${n},${n + 2},${n + 8},0.6)`;
          g.fillRect(x + off + 2 + Math.random() * 74, row * bh + 2 + Math.random() * (bh - 6), 3, 2);
        }
      }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
