import * as THREE from 'three';
import { canvasTexture, glowTexture, stoneTexture } from './Stage';

/** Foggy battlements of Elsinore at night, with neon. Kept dark so text reads on top. */
export class Background {
  private torches: { light: THREE.PointLight; flames: THREE.Sprite[]; base: number }[] = [];
  private ghost: THREE.Group;
  private fogPlanes: THREE.Mesh[] = [];
  private boss: THREE.Group;
  private bossTarget = 0;
  private bossShow = 0;
  private t = 0;
  private neonMats: THREE.MeshBasicMaterial[] = [];

  constructor(scene: THREE.Scene) {
    scene.background = new THREE.Color(0x05070f);
    scene.fog = new THREE.FogExp2(0x0a0d1c, 0.018);

    // sky dome
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(200, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {},
        vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        fragmentShader: `varying vec3 vP; void main(){
          float h = vP.y;
          vec3 top = vec3(0.012,0.016,0.04);
          vec3 hor = vec3(0.07,0.05,0.12);
          vec3 c = mix(hor, top, smoothstep(-0.05, 0.45, h));
          gl_FragColor = vec4(c,1.);
        }`,
      }),
    );
    scene.add(sky);

    // stars
    const starGeo = new THREE.BufferGeometry();
    const sp: number[] = [];
    for (let i = 0; i < 900; i++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.random() * 0.45 * Math.PI;
      sp.push(Math.cos(th) * Math.cos(ph) * 180, Math.sin(ph) * 180 + 4, -Math.abs(Math.sin(th) * Math.cos(ph) * 180));
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    scene.add(
      new THREE.Points(
        starGeo,
        new THREE.PointsMaterial({ color: 0xb8c6ff, size: 0.7, sizeAttenuation: true, fog: false, transparent: true, opacity: 0.7 }),
      ),
    );

    // moon
    const moon = new THREE.Mesh(
      new THREE.CircleGeometry(4.2, 48),
      new THREE.MeshBasicMaterial({
        fog: false,
        map: canvasTexture(256, 256, (g) => {
          const grd = g.createRadialGradient(110, 110, 10, 128, 128, 128);
          grd.addColorStop(0, '#f4f1ff');
          grd.addColorStop(1, '#a9b3d6');
          g.fillStyle = grd;
          g.beginPath();
          g.arc(128, 128, 127, 0, Math.PI * 2);
          g.fill();
          for (let i = 0; i < 14; i++) {
            g.fillStyle = `rgba(120,130,170,${0.15 + Math.random() * 0.2})`;
            g.beginPath();
            g.arc(40 + Math.random() * 176, 40 + Math.random() * 176, 6 + Math.random() * 22, 0, Math.PI * 2);
            g.fill();
          }
        }),
        transparent: true,
      }),
    );
    moon.position.set(-38, 34, -120);
    scene.add(moon);
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture('rgba(150,170,255,0.5)', 'rgba(60,60,160,0)'), fog: false, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    halo.scale.set(36, 36, 1);
    halo.position.copy(moon.position).add(new THREE.Vector3(0, 0, 0.5));
    scene.add(halo);

    scene.add(new THREE.HemisphereLight(0x4a5a9a, 0x0b0b14, 0.5));
    const moonLight = new THREE.DirectionalLight(0x9fb2ff, 0.6);
    moonLight.position.set(-30, 30, -20);
    scene.add(moonLight);

    // castle silhouettes
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x0d101a, roughness: 0.95, metalness: 0 });
    const winMat = new THREE.MeshBasicMaterial({ color: 0xffb45e });
    const addTower = (x: number, z: number, w: number, h: number, round: boolean, neon: number) => {
      const g = new THREE.Group();
      const body = round
        ? new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2 * 1.08, h, 20), darkMat)
        : new THREE.Mesh(new THREE.BoxGeometry(w, h, w), darkMat);
      body.position.y = h / 2;
      g.add(body);
      // crenellations
      const n = round ? 10 : 4;
      for (let i = 0; i < n; i++) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w * 0.18, w * 0.22, w * 0.18), darkMat);
        if (round) {
          const a = (i / n) * Math.PI * 2;
          m.position.set(Math.cos(a) * w * 0.48, h + w * 0.1, Math.sin(a) * w * 0.48);
        } else {
          m.position.set(-w / 2 + w * 0.09 + (i * (w - w * 0.18)) / 3, h + w * 0.1, w / 2 - w * 0.09);
        }
        g.add(m);
      }
      if (round) {
        const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.55, h * 0.35, 20), darkMat);
        roof.position.y = h + h * 0.18 + w * 0.2;
        g.add(roof);
      }
      // windows
      for (let i = 0; i < 4; i++) {
        if (Math.random() < 0.4) continue;
        const win = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.08, w * 0.16), winMat);
        win.position.set((Math.random() - 0.5) * w * 0.5, h * (0.3 + Math.random() * 0.55), w / 2 + 0.02);
        g.add(win);
      }
      // neon edge ring
      const nm = new THREE.MeshBasicMaterial({ color: neon, transparent: true, opacity: 0.85 });
      this.neonMats.push(nm);
      const ring = round
        ? new THREE.Mesh(new THREE.TorusGeometry(w / 2 + 0.05, 0.05, 6, 40), nm)
        : new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.08, 0.08), nm);
      if (round) ring.rotation.x = Math.PI / 2;
      ring.position.set(0, h * 0.97, round ? 0 : w / 2 + 0.05);
      g.add(ring);
      g.position.set(x, -6, z);
      scene.add(g);
    };
    addTower(-26, -55, 7, 26, true, 0x22e6ff);
    addTower(-12, -70, 5, 20, false, 0xff3fd2);
    addTower(10, -62, 6, 30, true, 0xff3fd2);
    addTower(27, -50, 8, 22, false, 0x22e6ff);
    addTower(40, -80, 6, 34, true, 0x7a5cff);
    addTower(-44, -85, 6, 30, false, 0x7a5cff);
    // long curtain wall in the distance
    const curtain = new THREE.Mesh(new THREE.BoxGeometry(120, 9, 2), darkMat);
    curtain.position.set(0, -2, -66);
    scene.add(curtain);

    // foreground battlement (bottom of the screen)
    const stone = stoneTexture();
    stone.repeat.set(6, 1);
    const wallMat = new THREE.MeshStandardMaterial({ map: stone, color: 0xa0a8c4, roughness: 0.92 });
    const wall = new THREE.Mesh(new THREE.BoxGeometry(40, 3, 2), wallMat);
    wall.position.set(0, -7.0, -2);
    scene.add(wall);
    const merlonMat = new THREE.MeshStandardMaterial({ map: stone, color: 0xa0a8c4, roughness: 0.92 });
    for (let i = -7; i <= 7; i++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.0, 1.6), merlonMat);
      m.position.set(i * 2.7 + 1.35, -5.0, -2);
      scene.add(m);
    }
    const neonStrip = new THREE.MeshBasicMaterial({ color: 0x22e6ff, transparent: true, opacity: 0.9 });
    this.neonMats.push(neonStrip);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(40, 0.05, 0.05), neonStrip);
    strip.position.set(0, -5.48, -0.98);
    scene.add(strip);

    // torches on the battlement
    const flameTex = glowTexture('rgba(255,170,60,1)', 'rgba(255,60,0,0)');
    for (const x of [-6.75, 6.75]) {
      const stick = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.1, 1.2, 8),
        new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 0.8 }),
      );
      stick.position.set(x, -3.95, -1.6);
      scene.add(stick);
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.12, 0.25, 10), new THREE.MeshStandardMaterial({ color: 0x222228, metalness: 0.6, roughness: 0.4 }));
      cup.position.set(x, -3.3, -1.6);
      scene.add(cup);
      const light = new THREE.PointLight(0xff8a3a, 12, 14, 1.6);
      light.position.set(x, -2.9, -1.2);
      scene.add(light);
      const flames: THREE.Sprite[] = [];
      for (let i = 0; i < 3; i++) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
        s.position.set(x, -3.0 + i * 0.12, -1.55);
        s.scale.setScalar(0.7 - i * 0.15);
        scene.add(s);
        flames.push(s);
      }
      this.torches.push({ light, flames, base: x });
    }

    // drifting ghost
    this.ghost = new THREE.Group();
    const ghostTex = canvasTexture(256, 384, (g) => {
      const grd = g.createLinearGradient(0, 0, 0, 384);
      grd.addColorStop(0, 'rgba(200,240,255,0.9)');
      grd.addColorStop(0.6, 'rgba(120,200,255,0.45)');
      grd.addColorStop(1, 'rgba(80,160,255,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.moveTo(128, 20);
      g.bezierCurveTo(200, 20, 210, 110, 196, 160);
      g.bezierCurveTo(240, 230, 230, 320, 210, 384);
      g.lineTo(46, 384);
      g.bezierCurveTo(26, 320, 16, 230, 60, 160);
      g.bezierCurveTo(46, 110, 56, 20, 128, 20);
      g.fill();
      // crown
      g.fillStyle = 'rgba(230,250,255,0.85)';
      g.beginPath();
      g.moveTo(92, 34);
      [100, 112, 128, 144, 156].forEach((x, i) => g.lineTo(x, i % 2 ? 6 : 26));
      g.lineTo(164, 34);
      g.fill();
      // eyes
      g.fillStyle = 'rgba(20,40,80,0.8)';
      g.beginPath();
      g.ellipse(108, 92, 9, 6, 0, 0, Math.PI * 2);
      g.ellipse(148, 92, 9, 6, 0, 0, Math.PI * 2);
      g.fill();
    });
    const ghostSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: ghostTex, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    ghostSprite.scale.set(4, 6, 1);
    this.ghost.add(ghostSprite);
    const ghostGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture('rgba(120,220,255,0.35)', 'rgba(0,80,200,0)'), depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    ghostGlow.scale.set(9, 9, 1);
    this.ghost.add(ghostGlow);
    this.ghost.position.set(-30, 2, -30);
    scene.add(this.ghost);

    // drifting fog banks
    const fogTex = canvasTexture(512, 256, (g) => {
      for (let i = 0; i < 60; i++) {
        const x = Math.random() * 512;
        const y = 80 + Math.random() * 120;
        const r = 30 + Math.random() * 70;
        const grd = g.createRadialGradient(x, y, 0, x, y, r);
        grd.addColorStop(0, 'rgba(70,80,130,0.05)');
        grd.addColorStop(1, 'rgba(70,80,130,0)');
        g.fillStyle = grd;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
    });
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(90, 22),
        new THREE.MeshBasicMaterial({ map: fogTex, transparent: true, depthWrite: false, opacity: 0.55, fog: false }),
      );
      m.position.set((Math.random() - 0.5) * 30, -6 + i * 1.5, -12 - i * 12);
      scene.add(m);
      this.fogPlanes.push(m);
    }

    // boss mothership (hidden until an arcade boss wave)
    this.boss = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.SphereGeometry(5, 40, 16),
      new THREE.MeshStandardMaterial({ color: 0x232838, metalness: 0.8, roughness: 0.35 }),
    );
    hull.scale.set(2.2, 0.38, 2.2);
    this.boss.add(hull);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(2.4, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xff2a6a, emissive: 0xff1050, emissiveIntensity: 1.2, transparent: true, opacity: 0.85 }),
    );
    dome.position.y = 1.2;
    this.boss.add(dome);
    const bossRing = new THREE.Mesh(new THREE.TorusGeometry(10.6, 0.18, 8, 80), new THREE.MeshBasicMaterial({ color: 0xff3fd2 }));
    bossRing.rotation.x = Math.PI / 2;
    this.boss.add(bossRing);
    for (let i = 0; i < 12; i++) {
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.35, 8, 8), new THREE.MeshBasicMaterial({ color: i % 2 ? 0x22e6ff : 0xffd23f }));
      const a = (i / 12) * Math.PI * 2;
      l.position.set(Math.cos(a) * 9, -0.4, Math.sin(a) * 9);
      this.boss.add(l);
    }
    this.boss.position.set(0, 30, -45);
    this.boss.visible = false;
    scene.add(this.boss);
  }

  setBoss(active: boolean): void {
    this.bossTarget = active ? 1 : 0;
  }

  bossHit(): void {
    this.boss.rotation.z = 0.15;
  }

  update(dt: number, reducedMotion: boolean): void {
    this.t += dt;
    const t = this.t;
    for (const tr of this.torches) {
      const f = 0.75 + 0.25 * Math.sin(t * 13 + tr.base) * Math.sin(t * 7.3 + tr.base * 2) + (Math.random() - 0.5) * 0.15;
      tr.light.intensity = 10 * f;
      tr.flames.forEach((s, i) => {
        s.position.y = -3.0 + i * 0.12 + Math.sin(t * 9 + i * 2) * 0.03;
        s.scale.setScalar((0.75 - i * 0.15) * (0.85 + 0.3 * f));
      });
    }
    const speed = reducedMotion ? 0.15 : 1;
    // ghost drifts across slowly, bobbing
    this.ghost.position.x += dt * 1.1 * speed;
    if (this.ghost.position.x > 34) this.ghost.position.x = -34;
    this.ghost.position.y = 1.5 + Math.sin(t * 0.6) * 1.2;
    for (const m of this.fogPlanes) {
      m.position.x += dt * 0.35 * speed;
      if (m.position.x > 20) m.position.x = -20;
    }
    for (const nm of this.neonMats) nm.opacity = 0.75 + 0.2 * Math.sin(t * 2.1);

    this.bossShow += (this.bossTarget - this.bossShow) * Math.min(1, dt * 1.5);
    this.boss.visible = this.bossShow > 0.01;
    this.boss.position.y = 30 - 18 * this.bossShow + Math.sin(t * 0.8) * 0.5;
    this.boss.rotation.y += dt * 0.2;
    this.boss.rotation.z *= 0.9;
  }
}
