import * as THREE from 'three';
import { BONES } from '../input/Gestures';
import { brushedTexture } from './Stage';

const UP = new THREE.Vector3(0, 1, 0);
const PALM_IDS = [0, 1, 5, 9, 13, 17];
// pistons: [from, to] along the back of the hand and the proximal finger bones
const PISTONS: [number, number][] = [
  [0, 5], [0, 9], [0, 13], [0, 17],
  [5, 6], [9, 10], [13, 14], [17, 18], [1, 2],
];

function boneRadius(a: number, b: number): number {
  if (a === 0 || (a === 5 && b === 9) || (a === 9 && b === 13) || (a === 13 && b === 17)) return 0.05;
  const finger = b <= 4 ? 0 : Math.floor((b - 1) / 4);
  const seg = (b - 1) % 4; // 0 = base, 3 = tip
  const base = finger === 0 ? 0.085 : finger === 4 ? 0.06 : 0.072;
  return base * (1 - seg * 0.12);
}

let sharedBrushed: THREE.Texture | null = null;

export class RoboticHand {
  readonly group = new THREE.Group();
  private segs: THREE.Mesh[] = [];
  private joints: THREE.Mesh[] = [];
  private pistonSleeves: THREE.Mesh[] = [];
  private pistonRods: THREE.Mesh[] = [];
  private palm: THREE.Mesh;
  private palmGeo: THREE.BufferGeometry;
  private mats: THREE.Material[] = [];
  private jointMat: THREE.MeshStandardMaterial;
  readonly points: THREE.Vector3[] = Array.from({ length: 21 }, () => new THREE.Vector3());
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpN = new THREE.Vector3();

  constructor(scene: THREE.Scene, glow = 0x2ee8ff) {
    sharedBrushed ??= brushedTexture();
    const metal = new THREE.MeshStandardMaterial({
      color: 0xc9ced8,
      metalness: 0.92,
      roughness: 0.32,
      map: sharedBrushed,
      roughnessMap: sharedBrushed,
      transparent: true,
    });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2f3a, metalness: 0.85, roughness: 0.4, transparent: true });
    const chrome = new THREE.MeshStandardMaterial({ color: 0xeef2ff, metalness: 1, roughness: 0.12, transparent: true });
    this.jointMat = new THREE.MeshStandardMaterial({
      color: 0x0b1a22,
      emissive: glow,
      emissiveIntensity: 1.2,
      metalness: 0.2,
      roughness: 0.3,
      transparent: true,
    });
    const palmMat = new THREE.MeshStandardMaterial({
      color: 0x9aa2b2,
      metalness: 0.9,
      roughness: 0.38,
      map: sharedBrushed,
      side: THREE.DoubleSide,
      transparent: true,
    });
    this.mats.push(metal, dark, chrome, this.jointMat, palmMat);

    const cyl = new THREE.CylinderGeometry(1, 1, 1, 14, 1);
    for (const [a, b] of BONES) {
      const m = new THREE.Mesh(cyl, a === 0 || (b - a === 4) ? dark : metal);
      m.userData.r = boneRadius(a, b);
      this.segs.push(m);
      this.group.add(m);
    }
    const sph = new THREE.SphereGeometry(1, 16, 12);
    for (let i = 0; i < 21; i++) {
      const j = new THREE.Mesh(sph, this.jointMat);
      const r = i === 0 ? 0.11 : [4, 8, 12, 16, 20].includes(i) ? 0.06 : 0.075;
      j.scale.setScalar(r);
      this.joints.push(j);
      this.group.add(j);
    }
    for (let i = 0; i < PISTONS.length; i++) {
      const s = new THREE.Mesh(cyl, dark);
      const r = new THREE.Mesh(cyl, chrome);
      this.pistonSleeves.push(s);
      this.pistonRods.push(r);
      this.group.add(s, r);
    }
    // palm plate: two faces + sides, updated every frame
    this.palmGeo = new THREE.BufferGeometry();
    const n = PALM_IDS.length;
    this.palmGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((n + 1) * 2 * 3), 3));
    this.palmGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((n + 1) * 2 * 2), 2));
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = i + 1;
      const b = ((i + 1) % n) + 1;
      idx.push(0, a, b); // top
      idx.push(n + 1, n + 1 + b, n + 1 + a); // bottom
      idx.push(a, n + 1 + a, b, b, n + 1 + a, n + 1 + b); // side
    }
    this.palmGeo.setIndex(idx);
    this.palm = new THREE.Mesh(this.palmGeo, palmMat);
    this.palm.frustumCulled = false;
    this.group.add(this.palm);
    scene.add(this.group);
  }

  setOpacity(o: number): void {
    this.group.visible = o > 0.01;
    for (const m of this.mats) {
      (m as THREE.MeshStandardMaterial).opacity = o;
      (m as THREE.MeshStandardMaterial).depthWrite = o > 0.95;
    }
  }

  setGlow(intensity: number): void {
    this.jointMat.emissiveIntensity = intensity;
  }

  private placeCylinder(m: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3, r: number): void {
    const d = this.tmpA.subVectors(b, a);
    const len = d.length();
    m.position.copy(a).addScaledVector(d, 0.5);
    if (len > 1e-6) m.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / len));
    m.scale.set(r, Math.max(len, 1e-4), r);
  }

  /** pts: 21 joint positions in scene space. */
  setPose(pts: THREE.Vector3[]): void {
    for (let i = 0; i < 21; i++) this.points[i].copy(pts[i]);
    BONES.forEach(([a, b], i) => this.placeCylinder(this.segs[i], pts[a], pts[b], this.segs[i].userData.r));
    for (let i = 0; i < 21; i++) this.joints[i].position.copy(pts[i]);

    // palm normal (back of hand)
    const n = this.tmpN
      .subVectors(pts[5], pts[0])
      .cross(this.tmpB.subVectors(pts[17], pts[0]))
      .normalize();
    // pistons ride on the back of the hand
    PISTONS.forEach(([a, b], i) => {
      const off = i < 4 ? 0.09 : 0.07;
      const A = this.tmpB.copy(pts[a]).addScaledVector(n, off);
      const B = new THREE.Vector3().copy(pts[b]).addScaledVector(n, off);
      const mid = new THREE.Vector3().lerpVectors(A, B, 0.55);
      this.placeCylinder(this.pistonSleeves[i], A, mid, i < 4 ? 0.04 : 0.03);
      this.placeCylinder(this.pistonRods[i], A, B, i < 4 ? 0.018 : 0.014);
    });

    // palm plate
    const pos = this.palmGeo.getAttribute('position') as THREE.BufferAttribute;
    const uv = this.palmGeo.getAttribute('uv') as THREE.BufferAttribute;
    const c = new THREE.Vector3();
    for (const id of PALM_IDS) c.add(pts[id]);
    c.multiplyScalar(1 / PALM_IDS.length);
    const th = 0.05;
    const N = PALM_IDS.length + 1;
    const write = (k: number, p: THREE.Vector3, side: number) => {
      pos.setXYZ(k, p.x + n.x * th * side, p.y + n.y * th * side, p.z + n.z * th * side);
    };
    write(0, c, 1);
    write(N, c, -1);
    uv.setXY(0, 0.5, 0.5);
    uv.setXY(N, 0.5, 0.5);
    PALM_IDS.forEach((id, i) => {
      // pull the plate edge slightly inward so the joints stay visible
      const p = this.tmpA.lerpVectors(pts[id], c, 0.12);
      write(i + 1, p, 1);
      write(N + i + 1, p, -1);
      uv.setXY(i + 1, (i / PALM_IDS.length) * 2, 0);
      uv.setXY(N + i + 1, (i / PALM_IDS.length) * 2, 1);
    });
    pos.needsUpdate = true;
    uv.needsUpdate = true;
    this.palmGeo.computeVertexNormals();
    this.palmGeo.computeBoundingSphere();
  }

  /** A frame for holding a weapon: position at the grip, forward along the index finger. */
  gripFrame(out: { pos: THREE.Vector3; fwd: THREE.Vector3; up: THREE.Vector3 }): void {
    const p = this.points;
    out.pos.copy(p[5]).add(p[9]).add(p[0]).multiplyScalar(1 / 3);
    out.fwd.subVectors(p[8], p[5]).normalize();
    out.up.subVectors(p[5], p[0]).cross(new THREE.Vector3().subVectors(p[17], p[0])).normalize();
  }
}
