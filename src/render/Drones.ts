import * as THREE from 'three';
import type { TargetCard } from '../quiz/QuizView';
import type { Stage } from './Stage';

/** A small hover drone carries each answer shield. Lives in the background layer. */
function buildDrone(color: number): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 20, 12),
    new THREE.MeshStandardMaterial({ color: 0x2a3040, metalness: 0.85, roughness: 0.3 }),
  );
  body.scale.set(1.6, 0.55, 1);
  g.add(body);
  const eye = new THREE.Mesh(
    new THREE.SphereGeometry(0.08, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0x111111, emissive: color, emissiveIntensity: 3 }),
  );
  eye.position.set(0, -0.04, 0.2);
  g.add(eye);
  const armMat = new THREE.MeshStandardMaterial({ color: 0x3a4152, metalness: 0.8, roughness: 0.35 });
  const rotorMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55 });
  const rotors: THREE.Mesh[] = [];
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.03, 0.05), armMat);
    arm.position.set(sx * 0.45, 0.04, 0);
    g.add(arm);
    const rotor = new THREE.Mesh(new THREE.CircleGeometry(0.17, 20), rotorMat);
    rotor.rotation.x = -Math.PI / 2;
    rotor.position.set(sx * 0.62, 0.08, 0);
    g.add(rotor);
    rotors.push(rotor);
  }
  // tether lines down to the shield
  const tether = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.22, 0.02), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7 }));
  tether.position.set(0, -0.18, 0);
  g.add(tether);
  g.userData.rotors = rotors;
  g.userData.eye = eye;
  return g;
}

export class DroneFleet {
  private drones = new Map<string, THREE.Group>();
  private t = 0;
  private tmp = new THREE.Vector3();
  constructor(private scene: THREE.Scene, private stage: Stage) {}

  sync(cards: TargetCard[]): void {
    const keys = new Set(cards.map((c) => c.key));
    for (const [k, d] of this.drones) {
      if (!keys.has(k)) {
        this.scene.remove(d);
        this.drones.delete(k);
      }
    }
    for (const c of cards) {
      if (!this.drones.has(c.key)) {
        const color = c.kind === 'prompt' ? 0xffd23f : c.kind === 'answer' ? 0xff3fd2 : 0x2ee8ff;
        const d = buildDrone(color);
        this.scene.add(d);
        this.drones.set(c.key, d);
      }
    }
  }

  clear(): void {
    this.sync([]);
  }

  setColor(key: string, color: number): void {
    const d = this.drones.get(key);
    if (!d) return;
    ((d.userData.eye as THREE.Mesh).material as THREE.MeshStandardMaterial).emissive.set(color);
  }

  update(dt: number, cards: TargetCard[]): void {
    this.t += dt;
    for (const c of cards) {
      const d = this.drones.get(c.key);
      if (!d) continue;
      d.visible = c.visible && c.alive !== false && !c.el.classList.contains('dead');
      if (!d.visible) continue;
      this.stage.screenToWorld(c.rect.x + c.rect.w / 2, c.rect.y - 4, 0, this.tmp);
      d.position.copy(this.tmp);
      d.position.y += 0.12 + Math.sin(this.t * 3 + c.phase) * 0.02;
      const k = this.stage.pxToWorld(0) * 150; // ~ 150 px wide drone
      d.scale.setScalar(Math.min(1.1, k));
      d.rotation.z = Math.sin(this.t * 1.3 + c.phase) * 0.05;
      for (const r of d.userData.rotors as THREE.Mesh[]) r.rotation.z += dt * 40;
    }
  }

  worldPos(key: string): THREE.Vector3 | null {
    return this.drones.get(key)?.position ?? null;
  }
}
