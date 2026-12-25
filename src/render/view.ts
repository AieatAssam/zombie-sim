import * as THREE from 'three';
import { U } from './gfx';
import { buildCity, type CityView } from './cityMesh';
import { People } from './people';
import { Beams, Debris, Maps, Marks, Particles } from './effects';
import { Post } from './post';
import { Rig } from './camera';
import { barrier, helicopter, jet, propMaterial, sirenPost } from './props';
import { BLACKOUT_R, Kind, MUTATE_R, STRIKE_R, type Sim, type ToolId, type Fx } from '../sim/sim';
import { C, cellX, cellZ } from '../sim/world';

export interface Tier { name: 'low' | 'mid' | 'high'; pixel: number; samples: number; bloom: boolean; shadow: number; live: boolean; ground: number; decal: number; bits: number }
export const TIERS: Record<Tier['name'], Tier> = {
  low: { name: 'low', pixel: 1, samples: 0, bloom: false, shadow: 1024, live: false, ground: 2048, decal: 1024, bits: 700 },
  mid: { name: 'mid', pixel: 1.5, samples: 2, bloom: true, shadow: 2048, live: false, ground: 2048, decal: 1024, bits: 1400 },
  high: { name: 'high', pixel: 2, samples: 4, bloom: true, shadow: 4096, live: true, ground: 4096, decal: 2048, bits: 2400 },
};

export interface Hover { tool: ToolId | null; x: number; z: number; ok: boolean; squad: number | null; uid: number | null; order?: boolean }

const R = Math.random;
const spread = (a: number): number => (R() - 0.5) * 2 * a;

export class View {
  readonly gl: THREE.WebGLRenderer;
  readonly rig = new Rig();
  readonly scene = new THREE.Scene();
  readonly tier: Tier;
  scale = 1;
  calm = false;
  hurt = 0;
  private post: Post;
  private city: CityView | null = null;
  private people = new People();
  private maps: Maps;
  private bits: Particles;
  private beams = new Beams();
  private marks = new Marks();
  private debris = new Debris();
  private sun = new THREE.DirectionalLight(0xffffff, 2);
  private sky = new THREE.HemisphereLight(0xffffff, 0x222222, 1);
  private state = new Float32Array(4);
  private stateTex = new THREE.DataTexture();
  private show: { fall: number; soot: number; lit: number }[] = [];
  private bars: THREE.InstancedMesh;
  private sirens: THREE.Mesh[] = [];
  private copters = new Map<string, THREE.Group>();
  private jets: { g: THREE.Group; x: number; z: number; t: number }[] = [];
  private pulses: { x: number; z: number; r: number; t: number; life: number; c: [number, number, number] }[] = [];
  private lampOwner: number[] = [];
  private shadowAge = 9;
  private last: Sim | null = null;
  private w = 1; private h = 1;
  onFx: (f: Fx) => void = () => {};

  constructor(canvas: HTMLCanvasElement, tier: Tier) {
    this.tier = tier;
    this.gl = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    this.gl.outputColorSpace = THREE.LinearSRGBColorSpace; // the grade does the conversion
    this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap; this.gl.shadowMap.autoUpdate = false;
    this.gl.info.autoReset = false;
    this.post = new Post(tier.samples); this.post.bloom = tier.bloom;
    this.maps = new Maps(tier.decal);
    this.bits = new Particles(tier.bits);
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(tier.shadow, tier.shadow); this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.12;
    const s = this.sun.shadow.camera; s.left = s.bottom = -150; s.right = s.top = 150; s.near = 10; s.far = 520;
    this.bars = new THREE.InstancedMesh(barrier(), propMaterial(), 200); this.bars.castShadow = this.bars.receiveShadow = true; this.bars.frustumCulled = false; this.bars.count = 0;
    this.people.mesh.castShadow = tier.live;
    this.scene.add(this.sun, this.sun.target, this.sky, this.people.mesh, this.people.ghost, this.people.blobs, this.bits.mesh, this.beams.mesh, this.marks.mesh, this.debris.mesh, this.bars);
  }

  load(sim: Sim): void {
    if (this.city) { this.scene.remove(this.city.group); this.city.dispose(); }
    this.last = sim;
    this.city = buildCity(sim.city, this.tier.ground);
    this.scene.add(this.city.group);
    const n = sim.city.buildings.length;
    this.state = new Float32Array(n * 2 * 4);
    this.stateTex.dispose();
    this.stateTex = new THREE.DataTexture(this.state, n, 2, THREE.RGBAFormat, THREE.FloatType); this.stateTex.needsUpdate = true;
    U.uState.value = this.stateTex; U.uStates.value = n;
    this.show = sim.city.buildings.map(() => ({ fall: 0, soot: 0, lit: 0.4 }));
    this.maps.lamps = this.city.lamps.map((l) => ({ ...l, on: 1 }));
    this.lampOwner = this.city.lamps.map((l) => { let b = 0, bd = 1e9; for (const q of sim.city.buildings) { const d = Math.hypot(q.x - l.x, q.z - l.z); if (d < bd) { bd = d; b = q.id; } } return b; });
    this.maps.reset(); this.bits.reset(); this.beams.reset(); this.marks.reset(); this.debris.reset(); this.people.reset();
    for (const s of this.sirens) this.scene.remove(s); this.sirens = [];
    for (const c of this.copters.values()) this.scene.remove(c); this.copters.clear();
    for (const j of this.jets) this.scene.remove(j.g); this.jets = []; this.pulses = [];
    this.shadowAge = 9;
  }

  resize(w: number, h: number): void {
    this.w = w; this.h = h;
    const p = Math.min(window.devicePixelRatio || 1, this.tier.pixel) * this.scale;
    this.gl.setPixelRatio(p); this.gl.setSize(w, h, false);
    this.post.size(Math.round(w * p), Math.round(h * p));
    this.rig.cam.aspect = w / h; this.rig.cam.fov = w < h ? 50 : 38; this.rig.cam.updateProjectionMatrix();
  }

  /** screen position of a spot in the city, in CSS pixels */
  project(x: number, y: number, z: number): { x: number; y: number; ahead: boolean } {
    const v = new THREE.Vector3(x, y, z).project(this.rig.cam);
    return { x: (v.x * 0.5 + 0.5) * this.w, y: (0.5 - v.y * 0.5) * this.h, ahead: v.z < 1 };
  }
  ground(px: number, py: number): { x: number; z: number } | null { return this.rig.ground((px / this.w) * 2 - 1, 1 - (py / this.h) * 2); }
  /** the person closest to a point on screen */
  pick(sim: Sim, px: number, py: number, reach = 26): number {
    let best = -1, bd = reach;
    const g = this.ground(px, py);
    if (!g) return -1;
    const around = Math.max(6, this.rig.dist * 0.09);
    for (let i = 0; i < sim.top; i++) {
      if (!sim.alive[i] || sim.inside[i] || Math.abs(sim.x[i] - g.x) > around || Math.abs(sim.z[i] - g.z) > around) continue;
      const s = this.project(this.people.sx[i], 1.2, this.people.sz[i]);
      const d = Math.hypot(s.x - px, s.y - py);
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  private light(sim: Sim): void {
    const p = Math.min(1, sim.time / 420), night = sim.night;
    U.uNight.value = night; U.uLamp.value = Math.min(1, Math.max(0, (night - 0.18) * 2.2));
    // the sun sets in the west, the moon crosses, the sun returns in the east
    const day = 1 - night, dusk = p < 0.5;
    const a = dusk ? 2.45 : -0.75, up = 0.42 + 0.3 * day;
    const moon = night > 0.55;
    const dir = moon ? new THREE.Vector3(-0.45, 0.95, 0.4) : new THREE.Vector3(Math.cos(a), up, Math.sin(a));
    dir.normalize(); U.uSun.value.copy(dir);
    this.sun.position.copy(dir).multiplyScalar(260);
    const lerp = (x: string, y: string, k: number): THREE.Color => new THREE.Color(x).lerp(new THREE.Color(y), k);
    const fade = moon ? Math.min(1, (night - 0.55) * 5) : Math.min(1, Math.max(0, (0.55 - night) * 3.4));
    this.sun.color.copy(moon ? new THREE.Color('#8fb0ff') : lerp(dusk ? '#ffa45c' : '#ffb48a', '#ff5a38', night * 1.6));
    this.sun.intensity = (moon ? 1.5 : 5.2) * fade;
    this.sky.color.copy(lerp(dusk ? '#8a8cc9' : '#a7a2d6', '#3f5cae', night)); this.sky.groundColor.copy(lerp('#7a5a50', '#1a2450', night));
    this.sky.intensity = 2.15 - night * 0.75;
    this.post.grade.uniforms.exposure.value = 1.12 + night * 0.25; this.post.grade.uniforms.night.value = night;
  }

  private buildings(sim: Sim, dt: number): void {
    const n = sim.city.buildings.length, t = this.state;
    for (let i = 0; i < n; i++) {
      const s = sim.b[i], v = this.show[i], b = sim.city.buildings[i];
      if (s.gone && v.fall < 1) v.fall = Math.min(1, v.fall + dt * 1.15);
      v.soot += ((s.gone ? 0.7 : s.burning > 0 ? Math.min(1, s.burning / 25) : (100 - Math.max(0, s.hp)) / 150) - v.soot) * Math.min(1, dt * 1.5);
      const lit = s.dark || s.gone ? 0 : (0.1 + 0.62 * Math.min(1, s.inside / Math.max(3, b.capacity * 0.6))) * (sim.lockdown ? 0.55 : 1);
      v.lit += (lit - v.lit) * Math.min(1, dt * 2);
      t.set([v.fall, v.soot, v.lit, s.infested > 0 ? 1 : 0], i * 4);
      t.set([s.burning > 0 && !s.gone ? Math.min(0.9, 0.15 + s.burning / 30) : 0, s.dark ? 1 : 0, 0, 0], (n + i) * 4);
      if (s.burning > 0 && !s.gone) {
        const k = Math.min(1, s.burning / 14), big = Math.sqrt(b.w * b.d) / 9;
        this.maps.glow(b.x, b.z, Math.max(b.w, b.d) * 1.15 + 5, 1.1 * k, (0.38 + R() * 0.12) * k, 0.06 * k);
        if (R() < dt * 26 * k * big) this.fire(b.x + spread(b.w / 2), b.h * (0.5 + R() * 0.5), b.z + spread(b.d / 2), 1.6);
        if (R() < dt * 11 * big) this.bits.add(b.x + spread(b.w / 2), b.h, b.z + spread(b.d / 2), 2.5 + R(), 6 + R() * 3, 1.2, 2.2, 2.3, 4.5 + R() * 2, 0.09, 0.08, 0.08, 0.55);
      }
      if (s.infested > 0) this.maps.glow(b.doorX, b.doorZ, 6, 0.8, 0.04, 0.02);
      else if (!s.dark && !s.gone && s.inside > 0 && U.uLamp.value > 0) this.maps.glow(b.doorX, b.doorZ, 3.6, 0.5 * U.uLamp.value, 0.34 * U.uLamp.value, 0.16 * U.uLamp.value);
    }
    this.maps.lamps.forEach((l, i) => { const s = sim.b[this.lampOwner[i]]; const on = s.dark ? 0 : 1; l.on += (on - l.on) * Math.min(1, dt * 6); if (l.on < 0.02) l.on = 0; });
    this.stateTex.needsUpdate = true;
  }

  private fire(x: number, y: number, z: number, s: number): void { this.bits.add(x + spread(0.5), y, z + spread(0.5), spread(0.8), 3 + R() * 2.5, spread(0.8), s * (0.7 + R() * 0.5), -s * 0.4, 0.55 + R() * 0.5, 2.6, 0.75 + R() * 0.4, 0.1, 0.9, 1); }

  private event(f: Fx, sim: Sim): void {
    const b = this.bits;
    switch (f.k) {
      case 'shot': {
        const fx = f.a - f.x, fz = f.b - f.z, d = Math.hypot(fx, fz) + 0.01, x = f.x + (fx / d) * 1.4, z = f.z + (fz / d) * 1.4;
        this.beams.add(x, 1.55, z, f.a, 1.2, f.b, 0.075, 2.6, 1.9, 0.8, 0.09);
        b.add(x, 1.55, z, 0, 0, 0, 0.75, -4, 0.07, 3.5, 2.2, 0.8, 1, 1);
        this.maps.glow(x, z, 8, 0.9, 0.62, 0.25);
        break;
      }
      case 'hit': for (let k = 0; k < 3; k++) b.add(f.x, 1.3, f.z, f.a * 4 + spread(2), 1.5 + R() * 2, f.b * 4 + spread(2), 0.16, 0.2, 0.5, 0.32, 0.02, 0.02, 0.9, 0, 12); break;
      case 'bite': case 'blood': for (let k = 0; k < 9; k++) b.add(f.x, 1.5, f.z, spread(3), 1 + R() * 3, spread(3), 0.18, 0.15, 0.6, 0.5, 0.015, 0.02, 0.95, 0, 12); this.maps.stain(f.x, f.z, 1.1 + R(), 0.14, 0.005, 0.008, 0.85); break;
      case 'die': {
        this.people.fallen(f.x, f.z, f.a, f.b, f.h);
        const s = Math.floor(f.b / 65536) === 2 && Math.floor((f.b % 65536) / 4096) === Kind.Zom ? 2.4 : 1;
        for (let k = 0; k < 6 * s; k++) b.add(f.x, 1.3 * s, f.z, Math.sin(f.h) * 3 + spread(2), 1 + R() * 2, Math.cos(f.h) * 3 + spread(2), 0.2 * s, 0.25, 0.6, 0.3, 0.015, 0.02, 0.9, 0, 11);
        this.maps.stain(f.x + Math.sin(f.h) * 0.8, f.z + Math.cos(f.h) * 0.8, (1.2 + R() * 0.9) * s, 0.11, 0.006, 0.008, 0.85);
        break;
      }
      case 'turn': for (let k = 0; k < 8; k++) b.add(f.x + spread(0.5), 0.6 + R(), f.z + spread(0.5), spread(1.5), 1.5 + R(), spread(1.5), 0.5, 0.8, 0.9, 0.35, 0.75, 0.06, 0.5, 1); break;
      case 'flame': {
        for (let k = 0; k < 4; k++) { const a = f.a + spread(0.24), s = 11 + R() * 6; b.add(f.x + Math.sin(f.a) * 1.4, 1.3, f.z + Math.cos(f.a) * 1.4, Math.sin(a) * s, 0.7 + R() * 1.4, Math.cos(a) * s, 0.35, 2.4, 0.5 + R() * 0.25, 3, 0.95 + R() * 0.5, 0.14, 0.75, 1); }
        this.maps.glow(f.x + Math.sin(f.a) * 5, f.z + Math.cos(f.a) * 5, 11, 1, 0.42, 0.08);
        break;
      }
      case 'boom': this.boom(f.x, f.z, f.a); break;
      case 'strike': { const g = jet(); this.scene.add(g); this.jets.push({ g, x: f.x, z: f.z, t: -3.2 }); break; }
      case 'collapse': {
        const q = sim.city.buildings[f.a], big = Math.min(3, Math.sqrt(q.w * q.d) / 8);
        for (let k = 0; k < 42 * big; k++) b.add(q.x + spread(q.w / 2), R() * f.b * 0.5, q.z + spread(q.d / 2), spread(9), 1 + R() * 4, spread(9), 2 + R() * 2, 2.4, 3 + R() * 2.5, 0.34, 0.31, 0.29, 0.62);
        for (let k = 0; k < 34 * big; k++) this.debris.throw(q.x + spread(q.w / 2), 1 + R() * f.b * 0.7, q.z + spread(q.d / 2), 6, 0.9, k % 3 ? '#7d746c' : '#94584a', 0.7, 1 + R());
        this.maps.stain(q.x, q.z, Math.max(q.w, q.d) * 0.85, 0.045, 0.04, 0.038, 0.8);
        this.rig.kick(q.x, q.z, 0.9); this.shadowAge = 9;
        break;
      }
      case 'build': case 'land': for (let k = 0; k < 16; k++) b.add(f.x + spread(f.k === 'build' ? f.a / 2 : 2), 0.3, f.z + spread(2), spread(4), 0.8 + R(), spread(4), 0.8, 1.6, 1.2, 0.4, 0.36, 0.3, 0.5); this.shadowAge = 9; break;
      case 'break': for (let k = 0; k < 22; k++) this.debris.throw(f.x + (f.b ? spread(f.a / 2) : 0), 1, f.z + (f.b ? 0 : spread(f.a / 2)), 7, 0.55, k % 4 ? '#a9a49a' : '#ffb800', 0.8, 1.6); this.shadowAge = 9; break;
      case 'siren': this.marks.pulse(f.x, f.z, 30, 1, 0.36, 0.08, 1.6); break;
      case 'shriek': this.marks.pulse(f.x, f.z, 24, 0.75, 1, 0.3, 0.9); this.marks.pulse(f.x, f.z, 15, 0.75, 1, 0.3, 0.7); break;
      case 'heal': this.beams.add(f.a, 1.5, f.b, f.x, 1.2, f.z, 0.12, 0.3, 2.2, 1.2, 0.35); for (let k = 0; k < 7; k++) b.add(f.x + spread(0.5), 0.6 + R(), f.z + spread(0.5), 0, 1.6 + R(), 0, 0.24, 0, 0.8, 0.3, 2.2, 1.2, 0.9, 1); break;
      case 'surge': for (let k = 0; k < 40; k++) this.debris.throw(f.x + spread(3), 0.3, f.z + spread(3), 9, 0.6, '#4a4a50', 1.2); for (let k = 0; k < 30; k++) b.add(f.x + spread(4), 0.4, f.z + spread(4), spread(5), 2 + R() * 4, spread(5), 1.3, 2, 2.6, 0.3, 0.42, 0.12, 0.55); this.maps.stain(f.x, f.z, 6.5, 0.03, 0.035, 0.02, 0.9); this.rig.kick(f.x, f.z, 0.9); this.marks.pulse(f.x, f.z, 26, 1, 0.2, 0.1, 1.4); break;
      case 'warn': this.marks.pulse(f.x, f.z, 20, 1, 0.7, 0.1, 1.5); break;
      case 'breach': for (let k = 0; k < 14; k++) this.debris.throw(f.x, 1, f.z, 5, 0.4, '#6d4630', 0.8, 1.8); break;
      case 'bang': b.add(f.x, 1.2, f.z, spread(1), 1, spread(1), 0.4, 0.8, 0.5, 0.45, 0.4, 0.34, 0.5); break;
      case 'blackout': this.marks.pulse(f.x, f.z, BLACKOUT_R, 0.3, 0.6, 1, 1.4); break;
    }
  }

  private boom(x: number, z: number, r: number): void {
    const b = this.bits, big = r / 11;
    b.add(x, 2, z, 0, 0, 0, r * 0.9, r * 1.4, 0.16, 4, 2.8, 1.6, 1, 1);
    for (let k = 0; k < 44 * big; k++) { const a = R() * 6.28, s = R() * r * 1.5; b.add(x + Math.cos(a) * 1.5, 1 + R() * 2, z + Math.sin(a) * 1.5, Math.cos(a) * s, 3 + R() * 9, Math.sin(a) * s, 1.6 * big + 0.8, 3, 0.55 + R() * 0.6, 3, 0.9 + R() * 0.5, 0.15, 0.85, 1); }
    for (let k = 0; k < 30 * big; k++) { const a = R() * 6.28, s = R() * r * 0.9; b.add(x + spread(r * 0.4), 1 + R() * 3, z + spread(r * 0.4), Math.cos(a) * s, 3 + R() * 8, Math.sin(a) * s, 2.2, 2.6, 2.6 + R() * 2.4, 0.13, 0.115, 0.11, 0.68); }
    for (let k = 0; k < 26 * big; k++) { const a = R() * 6.28, s = 8 + R() * 20; b.add(x, 1.5, z, Math.cos(a) * s, 7 + R() * 16, Math.sin(a) * s, 0.22, 0, 1 + R(), 4, 1.7, 0.3, 1, 1, 24); }
    for (let k = 0; k < 24 * big; k++) this.debris.throw(x, 0.8, z, 15, 0.5, '#4c4844');
    this.maps.stain(x, z, r * 0.95, 0.012, 0.011, 0.013, 0.96);
    this.pulses.push({ x, z, r: r * 3.4, t: 0.5, life: 0.5, c: [1.6, 0.8, 0.28] });
    this.marks.pulse(x, z, r * 2, 1, 0.85, 0.6, 0.5);
    this.rig.kick(x, z, 0.55 + big);
  }

  private copter(key: string, x: number, y: number, z: number, turn: number, body: string, stripe: string): void {
    let g = this.copters.get(key);
    if (!g) { g = helicopter(body, stripe); this.scene.add(g); this.copters.set(key, g); }
    g.userData.used = true;
    g.position.set(x, y, z); g.rotation.set(0, turn, 0);
    g.getObjectByName('rotor')!.rotation.y += 0.9;
    if (y < 26) { this.maps.glow(x, z, 10, 0.26, 0.29, 0.34); if (y < 9 && R() < 0.5) this.bits.add(x + spread(3), 0.3, z + spread(3), spread(12), 0.4, spread(12), 1, 2, 0.9, 0.36, 0.34, 0.31, 0.28); }
  }

  private machines(sim: Sim, dt: number): void {
    for (const g of this.copters.values()) g.userData.used = false;
    for (const d of sim.drops) {
      const k = Math.max(0, d.t / 3.5), a = d.squad * 1.7, far = Math.max(0, k - 0.25) / 0.75;
      this.copter(`d${d.squad}`, d.x + Math.sin(a) * far * 110, 7 + far * 34, d.z + Math.cos(a) * far * 110, a + Math.PI, '#33506b', '#ffb800');
    }
    for (const e of sim.evacs) {
      const a = e.id * 2.1;
      let far = 0;
      if (e.phase === 'coming') far = Math.min(1, e.t / 4); else if (e.phase === 'away') far = Math.min(1, (9 - e.t) / 3.2);
      far = far * far * (3 - 2 * far);
      if (far < 0.995 || e.phase === 'coming') this.copter(`e${e.id}`, e.x + Math.sin(a) * far * 170, 0.1 + Math.sqrt(far) * 44, e.z + Math.cos(a) * far * 170, a + (e.phase === 'coming' ? Math.PI : 0), '#e9e4d6', '#1f8fd6');
      const wait = 0.5 + 0.5 * Math.sin(U.uTime.value * 3);
      this.marks.put(e.x, e.z, 6.5, 2, 0.16, 0.62, 1, 0.7 + 0.3 * wait); this.maps.glow(e.x, e.z, 13, 0.1, 0.27, 0.5);
      for (const q of [0, 1.57, 3.14, 4.71]) if (R() < dt * 9) this.bits.add(e.x + Math.cos(q) * 6.4, 0.3, e.z + Math.sin(q) * 6.4, spread(0.3), 1.6, spread(0.3), 0.4, 0.7, 1.1, 0.3, 1.3, 2.4, 0.7, 1);
    }
    for (const [k, g] of this.copters) if (!g.userData.used) { this.scene.remove(g); this.copters.delete(k); }
    for (const j of this.jets) { j.t += dt; j.g.position.set(j.x + j.t * 95, 40 + Math.abs(j.t) * 3, j.z + j.t * 48); j.g.rotation.y = Math.atan2(95, 48); if (Math.abs(j.t) < 1.6) this.bits.add(j.g.position.x, j.g.position.y, j.g.position.z, 0, 0, 0, 0.9, 1.5, 0.8, 1.6, 0.8, 0.4, 0.5, 1); }
    for (const j of this.jets) if (j.t > 2.6) this.scene.remove(j.g);
    this.jets = this.jets.filter((j) => j.t <= 2.6);

    while (this.sirens.length < sim.sirens.length) { const s = sirenPost(); this.sirens.push(s); this.scene.add(s); }
    this.sirens.forEach((m, i) => { const s = sim.sirens[i]; m.visible = !!s; if (s) { m.position.set(s.x, 0, s.z); const on = Math.sin(U.uTime.value * 9) > 0; this.maps.glow(s.x, s.z, 14, on ? 1.1 : 0.35, on ? 0.3 : 0.08, 0.04); } });
    for (const s of sim.strikes) { this.marks.put(s.x, s.z, STRIKE_R, 1, 1, 0.12, 0.05, 1); this.marks.put(s.x, s.z, STRIKE_R * Math.max(0.05, s.t / 3.2), 0, 1, 0.12, 0.05, 0.9); }
    for (const s of sim.surges) if (s.warned && !s.done) { const k = 0.5 + 0.5 * Math.sin(U.uTime.value * 6); this.marks.put(s.x, s.z, 7, 1, 1, 0.55, 0.05, 0.5 + k * 0.5); if (R() < dt * 10) this.bits.add(s.x + spread(1), 0.2, s.z + spread(1), spread(0.5), 2.5, spread(0.5), 0.7, 1.4, 1.8, 0.35, 0.55, 0.12, 0.45); }

    let n = 0;
    const o = new THREE.Object3D(), col = new THREE.Color();
    for (const b of sim.barricades) {
      const drop = Math.max(0, 1 - b.age / 0.35), hp = b.hp / b.max;
      for (const c of b.cells) {
        if (n >= 200) break;
        o.position.set(cellX(c), drop * drop * 6 - (1 - hp) * 0.35, cellZ(c)); o.rotation.set((1 - hp) * 0.25 * Math.sin(c), b.alongX ? 0 : Math.PI / 2, (1 - hp) * 0.2 * Math.cos(c * 3)); o.updateMatrix();
        this.bars.setMatrixAt(n, o.matrix); this.bars.setColorAt(n, col.setScalar(0.45 + hp * 0.55)); n++;
      }
    }
    this.bars.count = n; this.bars.instanceMatrix.needsUpdate = true; if (this.bars.instanceColor) this.bars.instanceColor.needsUpdate = true;

    for (const f of sim.flames) {
      const k = Math.min(1, f.t / 2);
      this.maps.glow(f.x, f.z, 7, 1 * k, (0.36 + R() * 0.12) * k, 0.06 * k);
      if (R() < dt * 16) this.fire(f.x + spread(0.8), 0.3, f.z + spread(0.8), 1.1 * k + 0.3);
      if (R() < dt * 2) this.bits.add(f.x, 2, f.z, 1.5, 4, 0.8, 0.9, 1.4, 2.6, 0.08, 0.07, 0.07, 0.45);
      if (R() < dt * 1.5) this.maps.stain(f.x + spread(1), f.z + spread(1), 1.7, 0.015, 0.013, 0.013, 0.5);
    }
    sim.cars.forEach((c, i) => { if (c.wrecked) { this.city!.cars.setColorAt(i, col.set('#17151a')); if (R() < dt * 1.6) this.bits.add(c.x, 1.2, c.z, 0.8, 2.6, 0.4, 0.7, 1.2, 3, 0.1, 0.09, 0.09, 0.4); } });
    if (this.city!.cars.instanceColor) this.city!.cars.instanceColor.needsUpdate = true;
  }

  private orders(sim: Sim, h: Hover): void {
    const blue: [number, number, number] = [0.25, 0.72, 1], amber: [number, number, number] = [1, 0.74, 0.05], red: [number, number, number] = [1, 0.16, 0.08], lime: [number, number, number] = [0.68, 1, 0.12];
    for (const s of sim.squads) {
      const on = s.id === h.squad;
      const t: [number, number, number] = s.type === 'flame' ? [1, 0.45, 0.08] : s.type === 'medic' ? [0.3, 1, 0.7] : blue;
      this.marks.put(s.x, s.z, on ? 3.5 : 2.4, on ? 1 : 3, ...t, on ? 1 : 0.55);
      if (on) for (const m of s.members) if (sim.alive[m]) this.marks.put(this.people.sx[m], this.people.sz[m], 0.95, 0, ...blue, 0.95);
    }
    if (h.uid !== null) { const i = sim.indexOf(h.uid); if (i >= 0 && !sim.inside[i]) this.marks.put(this.people.sx[i], this.people.sz[i], 1.2, 0, 1, 1, 1, 0.95); }
    for (let i = 0; i < sim.top; i++) if (sim.alive[i] && !sim.inside[i] && sim.turning[i] > 0) this.marks.put(this.people.sx[i], this.people.sz[i], 0.9, 3, 1, 0.25, 0.1, 0.5 + 0.5 * Math.sin(U.uTime.value * 10));
    if (!h.tool) { if (h.order) this.marks.put(h.x, h.z, 2.4, 1, ...blue, 0.75); return; }
    const c = h.ok ? (sim.side === 'plague' ? lime : amber) : red;
    if (h.tool === 'barricade') {
      const span = sim.barricadeSpan(h.x, h.z);
      if (span) for (const q of span.cells) this.marks.put(cellX(q), cellZ(q), C * 0.42, 2, ...c, 1); else this.marks.put(h.x, h.z, 2, 0, ...red, 1);
      return;
    }
    const r = h.tool === 'strike' ? STRIKE_R : h.tool === 'evac' ? 6.5 : h.tool === 'siren' || h.tool === 'howl' ? 3 : h.tool === 'infect' ? 7 : h.tool === 'blackout' ? BLACKOUT_R : h.tool === 'rifle' ? 3 : h.tool === 'flame' || h.tool === 'medic' ? 3 : MUTATE_R;
    this.marks.put(h.x, h.z, r, 2, ...c, 1);
    if (h.tool === 'rifle') this.marks.put(h.x, h.z, 25, 1, ...c, 0.5);
    if (h.tool === 'flame') this.marks.put(h.x, h.z, 8.5, 1, ...c, 0.6);
    if (h.tool === 'siren' || h.tool === 'howl') this.marks.put(h.x, h.z, 45, 1, ...c, 0.45);
  }

  frame(sim: Sim, k: number, dt: number, sdt: number, hover: Hover): void {
    if (this.last !== sim) this.load(sim);
    U.uTime.value += sdt > 0 ? dt : dt * 0.15;
    this.light(sim);
    for (const f of sim.fx) { this.event(f, sim); this.onFx(f); }
    sim.fx.length = 0;
    this.people.update(sim, k, sdt);
    this.buildings(sim, sdt);
    this.machines(sim, sdt);
    this.orders(sim, hover);
    for (const p of this.pulses) { p.t -= sdt; const q = Math.max(0, p.t / p.life); this.maps.glow(p.x, p.z, p.r, p.c[0] * q, p.c[1] * q, p.c[2] * q); }
    this.pulses = this.pulses.filter((p) => p.t > 0);
    this.bits.update(sdt); this.beams.update(sdt); this.debris.update(sdt); this.marks.update(dt);
    if (hover.uid !== null) { const i = sim.indexOf(hover.uid); if (i >= 0 && this.rig.follow) { this.rig.follow.x = this.people.sx[i]; this.rig.follow.z = this.people.sz[i]; } }
    this.rig.update(dt, this.calm);
    const near = this.rig.follow ?? (hover.tool || hover.squad !== null ? (Math.abs(hover.x) < 130 ? hover : this.rig) : null), c = U.uClear.value;
    if (near) { const j = this.rig.follow || c.w < 0.5 ? 1 : 1 - Math.exp(-dt * 14); c.x += (near.x - c.x) * j; c.y = 1.2; c.z += (near.z - c.z) * j; }
    c.w += ((near ? (this.rig.follow ? 7 : 5 + this.rig.dist * 0.09) : 0) - c.w) * (1 - Math.exp(-dt * 9)); if (c.w < 0.3 && !near) c.w = 0;
    this.gl.info.reset();
    this.maps.render(this.gl);
    this.shadowAge += this.tier.live ? 1 : dt;
    if (this.shadowAge > (this.tier.live ? 1 : 1.2) || this.show.some((s) => s.fall > 0 && s.fall < 1)) { this.gl.shadowMap.needsUpdate = true; this.shadowAge = 0; }
    this.post.grade.uniforms.hurt.value = this.hurt;
    this.gl.setClearColor(new THREE.Color('#0b2530').lerp(new THREE.Color('#02060f'), sim.night), 1);
    this.post.render(this.gl, this.scene, this.rig.cam);
  }
  get draws(): number { return this.gl.info.render.calls; }
}
