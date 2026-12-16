import * as THREE from 'three';
import type { WeaponId } from '../audio/Sfx';
import { glowTexture } from './Stage';

const MAX_P = 3000;
const MAX_SHARDS = 360;

interface Temp {
  obj: THREE.Object3D;
  life: number;
  age: number;
  update: (k: number, dt: number) => void;
  done?: () => void;
}

export class Effects {
  private pPos = new Float32Array(MAX_P * 3);
  private pVel = new Float32Array(MAX_P * 3);
  private pCol = new Float32Array(MAX_P * 3);
  private pSize = new Float32Array(MAX_P);
  private pLife = new Float32Array(MAX_P);
  private pAge = new Float32Array(MAX_P);
  private pGrav = new Float32Array(MAX_P);
  private pAlpha = new Float32Array(MAX_P);
  private pNext = 0;
  private points: THREE.Points;

  private shards: THREE.InstancedMesh;
  private sPos: THREE.Vector3[] = [];
  private sVel: THREE.Vector3[] = [];
  private sRot: THREE.Euler[] = [];
  private sSpin: THREE.Vector3[] = [];
  private sLife = new Float32Array(MAX_SHARDS);
  private sAge = new Float32Array(MAX_SHARDS);
  private sScale = new Float32Array(MAX_SHARDS);
  private sNext = 0;

  private temps: Temp[] = [];
  private glow = glowTexture();
  private flashLight: THREE.PointLight;
  reduced = false;

  constructor(private scene: THREE.Scene) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.pCol, 3));
    g.setAttribute('size', new THREE.BufferAttribute(this.pSize, 1));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.pAlpha, 1));
    this.points = new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        uniforms: { map: { value: this.glow }, scale: { value: 400 } },
        vertexShader: `attribute float size; attribute float alpha; attribute vec3 color; varying vec3 vC; varying float vA;
          uniform float scale;
          void main(){ vC = color; vA = alpha; vec4 mv = modelViewMatrix*vec4(position,1.);
          gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix*mv; }`,
        fragmentShader: `uniform sampler2D map; varying vec3 vC; varying float vA;
          void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC * t.rgb, t.a * vA); }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.points.frustumCulled = false;
    scene.add(this.points);

    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.6, 0, -0.5, -0.4, 0, 0.55, -0.3, 0], 3));
    tri.computeVertexNormals();
    this.shards = new THREE.InstancedMesh(
      tri,
      new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x335566, emissiveIntensity: 0.8, metalness: 0.4, roughness: 0.2, side: THREE.DoubleSide, transparent: true, opacity: 0.95 }),
      MAX_SHARDS,
    );
    this.shards.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shards.frustumCulled = false;
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.sPos.push(new THREE.Vector3());
      this.sVel.push(new THREE.Vector3());
      this.sRot.push(new THREE.Euler());
      this.sSpin.push(new THREE.Vector3());
      this.shards.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
      this.shards.setColorAt(i, new THREE.Color(0xffffff));
    }
    scene.add(this.shards);
    this.flashLight = new THREE.PointLight(0xffffff, 0, 8, 2);
    scene.add(this.flashLight);
  }

  burst(pos: THREE.Vector3, color: number | THREE.Color, count: number, speed: number, size = 0.25, life = 0.7, gravity = -4): void {
    if (this.reduced) count = Math.ceil(count * 0.4);
    const c = new THREE.Color(color);
    for (let n = 0; n < count; n++) {
      const i = this.pNext;
      this.pNext = (this.pNext + 1) % MAX_P;
      const v = new THREE.Vector3().randomDirection().multiplyScalar(speed * (0.3 + Math.random() * 0.7));
      this.pPos.set([pos.x, pos.y, pos.z], i * 3);
      this.pVel.set([v.x, v.y, v.z], i * 3);
      const k = 0.7 + Math.random() * 0.6;
      this.pCol.set([c.r * k, c.g * k, c.b * k], i * 3);
      this.pSize[i] = size * (0.5 + Math.random());
      this.pLife[i] = life * (0.6 + Math.random() * 0.6);
      this.pAge[i] = 0;
      this.pGrav[i] = gravity;
    }
  }

  sparks(pos: THREE.Vector3): void {
    this.burst(pos, 0xffd25a, 40, 5, 0.12, 0.5, -9);
    this.burst(pos, 0xff4a3a, 16, 3, 0.18, 0.4, -6);
  }

  /** Card-sized shatter: triangles fly out from a world-space rect. */
  shatter(center: THREE.Vector3, w: number, h: number, color: number, count = 48): void {
    if (this.reduced) count = Math.ceil(count * 0.4);
    const c = new THREE.Color(color);
    for (let n = 0; n < count; n++) {
      const i = this.sNext;
      this.sNext = (this.sNext + 1) % MAX_SHARDS;
      this.sPos[i].set(center.x + (Math.random() - 0.5) * w, center.y + (Math.random() - 0.5) * h, center.z + 0.2);
      const out = new THREE.Vector3().subVectors(this.sPos[i], center);
      this.sVel[i].set(out.x * 3 + (Math.random() - 0.5) * 2, out.y * 3 + Math.random() * 3, 2 + Math.random() * 5);
      this.sRot[i].set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      this.sSpin[i].set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14, (Math.random() - 0.5) * 14);
      this.sLife[i] = 0.9 + Math.random() * 0.5;
      this.sAge[i] = 0;
      this.sScale[i] = 0.08 + Math.random() * 0.22;
      this.shards.setColorAt(i, c.clone().multiplyScalar(0.6 + Math.random() * 0.6));
    }
    if (this.shards.instanceColor) this.shards.instanceColor.needsUpdate = true;
  }

  flash(pos: THREE.Vector3, color: number, intensity = 30): void {
    this.flashLight.position.copy(pos);
    this.flashLight.color.set(color);
    this.flashLight.intensity = intensity;
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.glow, color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
    );
    s.position.copy(pos);
    this.add(s, 0.09, (k) => {
      s.scale.setScalar(0.4 + k * 0.9);
      s.material.opacity = 1 - k;
    });
  }

  ring(pos: THREE.Vector3, color: number, size: number, life = 0.5): void {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false }),
    );
    m.position.copy(pos);
    this.add(m, life, (k) => {
      m.scale.setScalar(0.1 + k * size);
      m.material.opacity = 1 - k;
    });
  }

  beam(from: THREE.Vector3, to: THREE.Vector3, color: number, width: number, life: number): void {
    const d = new THREE.Vector3().subVectors(to, from);
    const len = d.length();
    const core = new THREE.Mesh(
      new THREE.CylinderGeometry(1, 1, 1, 10, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    const outer = new THREE.Mesh(
      core.geometry,
      new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.6 }),
    );
    const grp = new THREE.Group();
    grp.add(core, outer);
    grp.position.copy(from).addScaledVector(d, 0.5);
    grp.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    this.add(grp, life, (k) => {
      const w = width * (1 - k * 0.7);
      core.scale.set(w * 0.35, len, w * 0.35);
      outer.scale.set(w, len, w);
      core.material.opacity = 1 - k;
      outer.material.opacity = 0.6 * (1 - k);
    });
  }

  /** Charge glow that follows the muzzle. */
  charge(getPos: () => THREE.Vector3, color: number, dur: number): void {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.add(s, dur, (k) => {
      s.position.copy(getPos());
      s.scale.setScalar(0.15 + k * 0.7 + Math.sin(k * 60) * 0.05);
      if (Math.random() < 0.6) {
        const p = getPos().clone().add(new THREE.Vector3().randomDirection().multiplyScalar(0.7));
        const i = this.pNext;
        this.pNext = (this.pNext + 1) % MAX_P;
        this.pPos.set([p.x, p.y, p.z], i * 3);
        const v = getPos().clone().sub(p).multiplyScalar(3);
        this.pVel.set([v.x, v.y, v.z], i * 3);
        const c = new THREE.Color(color);
        this.pCol.set([c.r, c.g, c.b], i * 3);
        this.pSize[i] = 0.08;
        this.pLife[i] = 0.3;
        this.pAge[i] = 0;
        this.pGrav[i] = 0;
      }
    });
  }

  /** Projectile visuals. Calls onArrive when it reaches `to`. */
  projectile(kind: WeaponId, from: THREE.Vector3, to: THREE.Vector3, travel: number, color: number, onArrive: () => void): void {
    const mk = (r: number, len: number, c: number) => {
      const m = new THREE.Mesh(
        new THREE.CapsuleGeometry(r, len, 4, 8),
        new THREE.MeshBasicMaterial({ color: c, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      return m;
    };
    const dir = new THREE.Vector3().subVectors(to, from).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    if (kind === 'scatter') {
      for (let i = 0; i < 7; i++) {
        const off = new THREE.Vector3((Math.random() - 0.5) * 1.4, (Math.random() - 0.5) * 0.9, 0);
        const m = mk(0.05, 0.25, color);
        const end = to.clone().add(off);
        const qd = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(from).normalize());
        m.quaternion.copy(qd);
        this.add(m, travel, (k) => m.position.lerpVectors(from, end, k), i === 0 ? onArrive : undefined);
      }
      return;
    }
    if (kind === 'plasma') {
      const orb = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color, blending: THREE.AdditiveBlending, depthWrite: false }));
      orb.scale.setScalar(0.9);
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      const g = new THREE.Group();
      g.add(orb, core);
      const peak = Math.max(1.5, from.distanceTo(to) * 0.35);
      this.add(
        g,
        travel,
        (k) => {
          g.position.lerpVectors(from, to, k);
          g.position.y += Math.sin(k * Math.PI) * peak;
          orb.scale.setScalar(0.8 + Math.sin(k * 40) * 0.1);
          if (Math.random() < 0.7) this.burst(g.position, color, 1, 0.4, 0.18, 0.35, 0);
        },
        onArrive,
      );
      return;
    }
    if (kind === 'rail') {
      this.beam(from, to, color, 0.14, 0.35);
      // pierce: the beam keeps going past the target
      const past = to.clone().addScaledVector(dir, 25);
      this.beam(to, past, color, 0.08, 0.3);
      this.add(new THREE.Object3D(), travel, () => {}, onArrive);
      return;
    }
    const m = kind === 'crossbow' ? mk(0.035, 0.55, color) : mk(0.07, 0.4, color);
    m.quaternion.copy(q);
    const trailColor = color;
    this.add(
      m,
      travel,
      (k) => {
        m.position.lerpVectors(from, to, k);
        if (kind === 'crossbow' && Math.random() < 0.9) this.burst(m.position, trailColor, 1, 0.2, 0.14, 0.4, 0);
      },
      onArrive,
    );
  }

  private add(obj: THREE.Object3D, life: number, update: (k: number, dt: number) => void, done?: () => void): void {
    this.scene.add(obj);
    update(0, 0);
    this.temps.push({ obj, life: Math.max(0.001, life), age: 0, update, done });
  }

  update(dt: number): void {
    // temps
    for (let i = this.temps.length - 1; i >= 0; i--) {
      const t = this.temps[i];
      t.age += dt;
      const k = Math.min(1, t.age / t.life);
      t.update(k, dt);
      if (k >= 1) {
        this.scene.remove(t.obj);
        t.obj.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.geometry) m.geometry.dispose();
          const mat = m.material as THREE.Material | undefined;
          if (mat) mat.dispose();
        });
        this.temps.splice(i, 1);
        t.done?.();
      }
    }
    // particles
    for (let i = 0; i < MAX_P; i++) {
      if (this.pAge[i] >= this.pLife[i]) {
        this.pAlpha[i] = 0;
        continue;
      }
      this.pAge[i] += dt;
      const k = this.pAge[i] / this.pLife[i];
      this.pVel[i * 3 + 1] += this.pGrav[i] * dt;
      const drag = 1 - dt * 1.5;
      this.pVel[i * 3] *= drag;
      this.pVel[i * 3 + 1] *= drag;
      this.pVel[i * 3 + 2] *= drag;
      this.pPos[i * 3] += this.pVel[i * 3] * dt;
      this.pPos[i * 3 + 1] += this.pVel[i * 3 + 1] * dt;
      this.pPos[i * 3 + 2] += this.pVel[i * 3 + 2] * dt;
      this.pAlpha[i] = Math.max(0, 1 - k);
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
    g.attributes.size.needsUpdate = true;
    g.attributes.alpha.needsUpdate = true;
    // shards
    const m = new THREE.Matrix4();
    const qq = new THREE.Quaternion();
    for (let i = 0; i < MAX_SHARDS; i++) {
      if (this.sAge[i] >= this.sLife[i]) continue;
      this.sAge[i] += dt;
      const k = this.sAge[i] / this.sLife[i];
      this.sVel[i].y -= 9 * dt;
      this.sPos[i].addScaledVector(this.sVel[i], dt);
      this.sRot[i].x += this.sSpin[i].x * dt;
      this.sRot[i].y += this.sSpin[i].y * dt;
      this.sRot[i].z += this.sSpin[i].z * dt;
      const s = k >= 1 ? 0 : this.sScale[i] * (1 - k * k);
      m.compose(this.sPos[i], qq.setFromEuler(this.sRot[i]), new THREE.Vector3(s, s, s));
      this.shards.setMatrixAt(i, m);
    }
    this.shards.instanceMatrix.needsUpdate = true;
    this.flashLight.intensity *= Math.max(0, 1 - dt * 18);
  }
}
