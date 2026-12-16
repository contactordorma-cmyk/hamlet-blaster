import * as THREE from 'three';
import type { WeaponId } from '../audio/Sfx';

export interface WeaponSpec {
  id: WeaponId;
  key: string;
  name: string;
  blurb: string;
  color: number;
  css: string;
  /** px: how far from a target a shot may land and still pick it (nearest only) */
  tolerance: number;
  cooldown: number; // s
  charge: number; // s before the shot leaves
  travel: number; // s for the projectile to arrive
  points: number; // multiplier on base points
  recoil: number;
  shake: number;
  unlockStreak: number;
}

export const WEAPONS: WeaponSpec[] = [
  { id: 'pulse', key: '1', name: 'Pulse Pistol', blurb: 'Accurate single shot', color: 0x2ee8ff, css: '#2ee8ff', tolerance: 14, cooldown: 0.22, charge: 0, travel: 0.12, points: 1, recoil: 0.5, shake: 0.18, unlockStreak: 0 },
  { id: 'scatter', key: '2', name: 'Scatter Blaster', blurb: 'Wide hit area, slow', color: 0xa6ff3a, css: '#a6ff3a', tolerance: 90, cooldown: 0.95, charge: 0, travel: 0.16, points: 0.8, recoil: 1, shake: 0.45, unlockStreak: 0 },
  { id: 'rail', key: '3', name: 'Rail Beam', blurb: 'Charges 0.5 s, pierces, +50% points', color: 0x5d7bff, css: '#7d95ff', tolerance: 24, cooldown: 0.7, charge: 0.5, travel: 0.02, points: 1.5, recoil: 0.9, shake: 0.5, unlockStreak: 0 },
  { id: 'plasma', key: '4', name: 'Plasma Launcher', blurb: 'Slow arcing orb, big splash', color: 0xff3fd2, css: '#ff5fdc', tolerance: 60, cooldown: 1.0, charge: 0, travel: 0.65, points: 1, recoil: 0.8, shake: 0.6, unlockStreak: 0 },
  { id: 'crossbow', key: '5', name: 'Ghost Crossbow', blurb: 'Glowing bolts, double points', color: 0x9dffe0, css: '#9dffe0', tolerance: 16, cooldown: 0.45, charge: 0, travel: 0.2, points: 2, recoil: 0.6, shake: 0.25, unlockStreak: 10 },
];

export const WEAPON_BY_ID = new Map(WEAPONS.map((w) => [w.id, w]));

function std(color: number, emissive = 0x000000, ei = 0, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: ei, metalness: 0.3, roughness: 0.35, ...extra });
}

/** Toy-like sci-fi blasters built from primitives. Barrel points along +Z. */
export function buildWeapon(id: WeaponId): THREE.Group {
  const g = new THREE.Group();
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle';
  const glowMats: THREE.MeshStandardMaterial[] = [];
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    g.add(m);
    return m;
  };
  const along = Math.PI / 2; // cylinders are Y-up; rotate to Z
  switch (id) {
    case 'pulse': {
      const white = std(0xf2f4fa, 0, 0, { roughness: 0.25 });
      const orange = std(0xff7a1a, 0, 0, { roughness: 0.4 });
      const glow = std(0x0b2a33, 0x2ee8ff, 2.5);
      glowMats.push(glow);
      add(new THREE.CapsuleGeometry(0.16, 0.55, 6, 16), white, 0, 0, 0.1, along);
      add(new THREE.BoxGeometry(0.16, 0.42, 0.2), orange, 0, -0.3, -0.12, -0.35);
      add(new THREE.TorusGeometry(0.13, 0.04, 10, 24), glow, 0, 0, 0.46);
      add(new THREE.CylinderGeometry(0.07, 0.09, 0.22, 16), orange, 0, 0, 0.5, along);
      add(new THREE.SphereGeometry(0.06, 12, 12), glow, 0, 0.17, 0.05);
      add(new THREE.BoxGeometry(0.06, 0.1, 0.3), orange, 0, 0.17, -0.12);
      muzzle.position.set(0, 0, 0.64);
      break;
    }
    case 'scatter': {
      const purple = std(0x5b2bbf, 0, 0, { roughness: 0.3 });
      const lime = std(0xa6ff3a, 0, 0, { roughness: 0.45 });
      const glow = std(0x1a2a05, 0xa6ff3a, 2.2);
      glowMats.push(glow);
      add(new THREE.BoxGeometry(0.34, 0.3, 0.7), purple, 0, 0, 0);
      add(new THREE.CylinderGeometry(0.36, 0.14, 0.42, 20, 1, true), lime, 0, 0, 0.55, along);
      add(new THREE.CylinderGeometry(0.2, 0.2, 0.26, 20), glow, 0, 0.0, -0.05, 0, 0, along);
      add(new THREE.BoxGeometry(0.18, 0.42, 0.2), purple, 0, -0.3, -0.2, -0.3);
      for (let i = 0; i < 3; i++) add(new THREE.TorusGeometry(0.2, 0.025, 8, 20), lime, 0, 0, 0.18 + i * 0.1);
      muzzle.position.set(0, 0, 0.78);
      break;
    }
    case 'rail': {
      const navy = std(0x1c2346, 0, 0, { metalness: 0.7, roughness: 0.3 });
      const silver = std(0xd8dcef, 0, 0, { metalness: 0.9, roughness: 0.2 });
      const glow = std(0x0a1240, 0x5d7bff, 3);
      glowMats.push(glow);
      add(new THREE.BoxGeometry(0.26, 0.26, 0.6), navy, 0, 0, -0.1);
      add(new THREE.BoxGeometry(0.05, 0.06, 1.1), silver, 0.09, 0.07, 0.55);
      add(new THREE.BoxGeometry(0.05, 0.06, 1.1), silver, -0.09, 0.07, 0.55);
      add(new THREE.BoxGeometry(0.05, 0.06, 1.1), silver, 0, -0.08, 0.55);
      for (let i = 0; i < 4; i++) add(new THREE.TorusGeometry(0.15, 0.03, 8, 20), glow, 0, 0, 0.3 + i * 0.22);
      add(new THREE.BoxGeometry(0.16, 0.42, 0.2), navy, 0, -0.3, -0.25, -0.3);
      muzzle.position.set(0, 0, 1.12);
      break;
    }
    case 'plasma': {
      const pink = std(0xff3fd2, 0, 0, { roughness: 0.35 });
      const dark = std(0x2b1035, 0, 0, { roughness: 0.5 });
      const glass = new THREE.MeshPhysicalMaterial({ color: 0xffc6f3, transmission: 0.6, transparent: true, opacity: 0.45, roughness: 0.05 });
      const core = std(0x330022, 0xff3fd2, 3.2);
      glowMats.push(core);
      add(new THREE.CylinderGeometry(0.24, 0.28, 0.9, 20), dark, 0, 0, 0.15, along);
      add(new THREE.SphereGeometry(0.3, 20, 16), glass, 0, 0.05, -0.15);
      add(new THREE.SphereGeometry(0.16, 16, 12), core, 0, 0.05, -0.15);
      add(new THREE.CylinderGeometry(0.32, 0.26, 0.2, 20), pink, 0, 0, 0.62, along);
      add(new THREE.TorusGeometry(0.29, 0.04, 8, 24), pink, 0, 0, 0.2);
      add(new THREE.BoxGeometry(0.18, 0.42, 0.2), dark, 0, -0.32, -0.2, -0.3);
      muzzle.position.set(0, 0, 0.75);
      break;
    }
    case 'crossbow': {
      const ghost = std(0xcffff2, 0x7dffd8, 0.6, { transparent: true, opacity: 0.8, roughness: 0.2 });
      const wood = std(0x2b3a3a, 0, 0, { roughness: 0.6 });
      const string = std(0x103028, 0x9dffe0, 3);
      glowMats.push(string);
      add(new THREE.BoxGeometry(0.14, 0.14, 1.0), wood, 0, 0, 0.1);
      const limb = new THREE.TorusGeometry(0.55, 0.035, 8, 32, Math.PI * 0.8);
      const l = add(limb, ghost, 0, 0, 0.62, Math.PI / 2, 0, Math.PI * 1.1);
      l.position.z = 0.25;
      add(new THREE.CylinderGeometry(0.012, 0.012, 1.05, 6), string, 0, 0.02, 0.18, 0, 0, Math.PI / 2);
      add(new THREE.ConeGeometry(0.05, 0.16, 10), string, 0, 0.09, 0.66, along);
      add(new THREE.CylinderGeometry(0.018, 0.018, 0.6, 8), string, 0, 0.09, 0.32, along);
      add(new THREE.BoxGeometry(0.14, 0.4, 0.18), wood, 0, -0.26, -0.2, -0.3);
      muzzle.position.set(0, 0.09, 0.75);
      break;
    }
  }
  g.add(muzzle);
  g.userData.glow = glowMats;
  return g;
}

const RACK_Y = -2.05; // ~82% down the screen at z = 3.2

/** Floating weapon rack. Shown in the lower part of the screen. */
export class WeaponRack {
  readonly group = new THREE.Group();
  readonly slots: { id: WeaponId; holder: THREE.Group; model: THREE.Group; ring: THREE.Mesh; lock: THREE.Mesh }[] = [];
  private show = 0;
  private target = 0;
  private t = 0;

  constructor(scene: THREE.Scene) {
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(9.6, 0.12, 1.2),
      new THREE.MeshStandardMaterial({ color: 0x141826, metalness: 0.8, roughness: 0.35, emissive: 0x0a1030 }),
    );
    base.position.y = -0.62;
    this.group.add(base);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(9.7, 0.03, 0.03), new THREE.MeshBasicMaterial({ color: 0x2ee8ff }));
    edge.position.set(0, -0.56, 0.6);
    this.group.add(edge);
    WEAPONS.forEach((w, i) => {
      const holder = new THREE.Group();
      holder.position.set((i - 2) * 1.9, 0, 0);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.6, 0.03, 8, 40),
        new THREE.MeshBasicMaterial({ color: w.color, transparent: true, opacity: 0.8 }),
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = -0.5;
      holder.add(ring);
      const model = buildWeapon(w.id);
      model.scale.setScalar(0.95);
      holder.add(model);
      const lock = new THREE.Mesh(
        new THREE.TorusGeometry(0.2, 0.06, 8, 20, Math.PI),
        new THREE.MeshStandardMaterial({ color: 0x888899, metalness: 0.9, roughness: 0.3 }),
      );
      lock.position.set(0, 0.55, 0.3);
      holder.add(lock);
      this.group.add(holder);
      this.slots.push({ id: w.id, holder, model, ring, lock });
    });
    this.group.position.set(0, RACK_Y, 3.2);
    this.group.scale.setScalar(0.8);
    this.group.visible = false;
    scene.add(this.group);
  }

  setOpen(open: boolean): void {
    this.target = open ? 1 : 0;
  }

  get isOpen(): boolean {
    return this.target === 1;
  }

  get visibleAmount(): number {
    return this.show;
  }

  update(dt: number, unlocked: (id: WeaponId) => boolean, held: WeaponId | null, highlight: WeaponId | null): void {
    this.t += dt;
    this.show += (this.target - this.show) * Math.min(1, dt * 8);
    this.group.visible = this.show > 0.02;
    this.group.position.y = RACK_Y - (1 - this.show) * 3;
    for (const s of this.slots) {
      const ok = unlocked(s.id);
      const isHeld = s.id === held;
      s.model.visible = !isHeld;
      s.lock.visible = !ok;
      s.model.rotation.y = Math.sin(this.t * 0.8 + s.holder.position.x) * 0.6 + (highlight === s.id ? this.t * 3 : 0);
      s.model.position.y = Math.sin(this.t * 2 + s.holder.position.x) * 0.06;
      const k = highlight === s.id ? 1.25 : 1;
      s.holder.scale.setScalar(k * (ok ? 1 : 0.85));
      (s.ring.material as THREE.MeshBasicMaterial).opacity = ok ? (highlight === s.id ? 1 : 0.6) : 0.2;
      s.model.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (m && 'opacity' in m) {
          m.transparent = true;
          m.opacity = ok ? 1 : 0.35;
        }
      });
    }
  }
}
