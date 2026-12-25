import * as THREE from 'three';
import { U } from './gfx';
import { buildCity, type CityView } from './cityMesh';
import { People } from './people';
import { Beams, Debris, Maps, Marks, Particles } from './effects';
import { Post } from './post';
import { Rig } from './camera';
import { Pace } from './pace';
import { barrier, helicopter, jet, planks, propMaterial, sirenPost } from './props';
import { BLACKOUT_R, GAME_LENGTH, Kind, MUTATE_R, STRIKE_R, type Sim, type ToolId, type Fx } from '../sim/sim';
import { C, cellX, cellZ } from '../sim/world';

export interface Tier { name: 'low' | 'mid' | 'high'; pixel: number; samples: number; bloom: boolean; shadow: number; live: boolean; ground: number; decal: number; bits: number }
export const TIERS: Record<Tier['name'], Tier> = {
  low: { name: 'low', pixel: 1.25, samples: 0, bloom: false, shadow: 1024, live: false, ground: 2048, decal: 1024, bits: 700 },
  mid: { name: 'mid', pixel: 1.5, samples: 2, bloom: true, shadow: 2048, live: false, ground: 2048, decal: 1024, bits: 1400 },
  high: { name: 'high', pixel: 2, samples: 4, bloom: true, shadow: 4096, live: true, ground: 4096, decal: 2048, bits: 2400 },
};

const RESCUE = ['#b3301a', '#e8dcc0'] as const, ARMY = ['#33506b', '#ffb800'] as const;

export interface Hover { tool: ToolId | null; x: number; z: number; ok: boolean; squad: number | null; uid: number | null; order?: boolean }

const R = Math.random;
const LIME = [0.68, 1, 0.12] as const, BLUE = [0.25, 0.72, 1] as const, AMBER = [1, 0.74, 0.05] as const, RED = [1, 0.16, 0.08] as const, FIRE = [1, 0.45, 0.08] as const, MINT = [0.3, 1, 0.7] as const;
const tint = (h: string): THREE.Color => new THREE.Color(h);
/** the sky through the night: evening, the dark hours, morning */
const SUN = { dusk: tint('#ff9a4a'), dawn: tint('#ffb35a'), low: tint('#ff4a26'), moon: tint('#8fb0ff') };
const SKY = { dusk: tint('#7274c4'), dawn: tint('#7f86d8'), night: tint('#3f5cae'), earthDay: tint('#5c3f4c'), earthNight: tint('#1a2450') };
const SEA = { day: tint('#0b2530'), night: tint('#02060f') };
const MOON = new THREE.Vector3(-0.45, 0.95, 0.4).normalize();
const spread = (a: number): number => (R() - 0.5) * 2 * a;

export class View {
  readonly gl: THREE.WebGLRenderer;
  readonly rig = new Rig();
  readonly scene = new THREE.Scene();
  /** the level in use; `pace` may lower it */
  tier: Tier;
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
  private boards: THREE.InstancedMesh;
  private boardMark = -1;
  private sirens: THREE.Mesh[] = [];
  private copters = new Map<string, THREE.Group>();
  private spare = new Map<string, THREE.Group[]>();
  private warm: THREE.Group | null = null;
  private warmed = 0;
  private flash = 0;
  private o = new THREE.Object3D();
  private c = new THREE.Color();
  private v = new THREE.Vector3();
  private lit = new THREE.Vector3();
  private barMark = -1;
  private barCount = 0;
  private wrecks = new Uint8Array(0);
  private governor: Pace;
  private jets: { g: THREE.Group; x: number; z: number; t: number }[] = [];
  private pulses: { x: number; z: number; r: number; t: number; life: number; c: [number, number, number] }[] = [];
  private lampOwner: number[] = [];
  /** set when something that casts a shadow has moved */
  private stale = true;
  private shadowAge = 0;
  private last: Sim | null = null;
  private w = 1; private h = 1;
  onFx: (f: Fx) => void = () => {};

  constructor(canvas: HTMLCanvasElement, tier: Tier) {
    this.tier = tier; this.governor = new Pace(tier.name);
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
    this.boards = new THREE.InstancedMesh(planks(), propMaterial(), 200); this.boards.receiveShadow = true; this.boards.frustumCulled = false; this.boards.count = 0; this.boards.visible = false;
    this.people.mesh.castShadow = tier.live;
    // stains are only kept on the graphics card, and everything has to be sent again
    canvas.addEventListener('webglcontextrestored', () => { this.maps.reset(); this.stale = true; this.stateTex.needsUpdate = true; });
    this.scene.add(this.sun, this.sun.target, this.sky, this.people.mesh, this.people.ghost, this.people.blobs, this.bits.mesh, this.beams.mesh, this.marks.mesh, this.debris.mesh, this.bars, this.boards);
  }

  load(sim: Sim): void {
    const old = this.city;
    this.last = sim;
    this.city = buildCity(sim.city, this.tier.ground);
    this.scene.add(this.city.group);
    if (old) { this.gl.compile(this.scene, this.rig.cam); this.scene.remove(old.group); old.dispose(); } // in this order the shaders are kept, not built again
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
    for (const k of this.copters.keys()) this.park(k);
    for (const j of this.jets) this.scene.remove(j.g); this.jets = []; this.pulses = [];
    this.barMark = -1; this.wrecks = new Uint8Array(sim.cars.length); this.flash = 0; this.stale = true;
    if (!old) { // draw one of each machine under the sea once, so the first helicopter does not stall the game
      this.warm = new THREE.Group(); this.warm.position.y = -30;
      this.warm.add(helicopter(...RESCUE), helicopter(...ARMY), jet(), sirenPost()); this.warm.traverse((o) => { o.frustumCulled = false; }); this.scene.add(this.warm);
    }
  }

  /**
   * Call with the time since the last frame while a night is being played. Lowers the resolution, then the
   * quality level, when frames run slow, and carefully tries to go back up. Returns true if anything changed.
   */
  pace(ms: number): boolean {
    const to = this.governor.step(ms);
    if (!to) return false;
    this.scale = to.scale;
    if (to.name !== this.tier.name) {
      // textures and buffers keep the size they were made with; the costly parts change at once
      const t = (this.tier = { ...TIERS[to.name], ground: this.tier.ground, decal: this.tier.decal, bits: this.tier.bits });
      this.post.bloom = t.bloom; this.post.smooth(t.samples); this.people.mesh.castShadow = t.live;
      this.sun.shadow.mapSize.set(t.shadow, t.shadow); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; this.stale = true;
    }
    this.resize(this.w, this.h);
    return true;
  }

  resize(w: number, h: number): void {
    w = Math.max(1, w); h = Math.max(1, h); // a hidden page can report no size at all
    this.w = w; this.h = h;
    const p = Math.min(window.devicePixelRatio || 1, this.tier.pixel) * this.scale;
    this.gl.setPixelRatio(p); this.gl.setSize(w, h, false);
    this.post.size(Math.round(w * p), Math.round(h * p));
    this.rig.cam.aspect = w / h; this.rig.cam.fov = w < h ? 50 : 38; this.rig.cam.updateProjectionMatrix();
  }

  /** screen position of a spot in the city, in CSS pixels */
  project(x: number, y: number, z: number): { x: number; y: number; ahead: boolean } {
    const v = this.v.set(x, y, z).project(this.rig.cam);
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
    const p = Math.min(1, sim.time / GAME_LENGTH), night = sim.night, dusk = p < 0.5, day = 1 - night;
    U.uNight.value = night; U.uLamp.value = Math.min(1, Math.max(0, (night - 0.18) * 2.2));
    // the sun sets in the west, the moon crosses, the sun returns in the east
    const moon = night > 0.55, dir = U.uSun.value, was = this.lit;
    if (moon) dir.copy(MOON); else { const a = dusk ? 2.45 : -0.75; dir.set(Math.cos(a), dusk ? 0.42 + 0.3 * day : 0.16 + 0.44 * day, Math.sin(a)).normalize(); }
    if (dir.distanceToSquared(was) > 1e-4 || (this.tier.live && !moon)) { was.copy(dir); this.stale = true; }
    this.sun.position.copy(dir).multiplyScalar(260);
    const fade = moon ? Math.min(1, (night - 0.55) * 5) : Math.min(1, Math.max(0, (0.55 - night) * 3.4));
    if (moon) this.sun.color.copy(SUN.moon); else this.sun.color.copy(dusk ? SUN.dusk : SUN.dawn).lerp(SUN.low, Math.min(1, night * (dusk ? 1.6 : 0.9)));
    this.sun.intensity = (moon ? 1.5 : dusk ? 7 : 8.5 + 4 * Math.min(1, Math.max(0, (p - 0.95) * 25))) * fade;
    this.sky.color.copy(dusk ? SKY.dusk : SKY.dawn).lerp(SKY.night, night); this.sky.groundColor.copy(SKY.earthDay).lerp(SKY.earthNight, night);
    this.sky.intensity = 1.75 - night * 0.35;
    const g = this.post.grade.uniforms;
    g.exposure.value = 1.37 + (1 - night) * (dusk ? 0.1 : 0.22); g.warm.value = Math.max(0, 1 - night * 1.7) * (dusk ? 0.7 : 1);
  }

  private buildings(sim: Sim, dt: number): void {
    const n = sim.city.buildings.length, t = this.state, lamp = U.uLamp.value;
    let moved = false;
    const set = (o: number, v: number): void => { if (Math.abs(t[o] - v) > 0.002) { t[o] = v; moved = true; } };
    for (let i = 0; i < n; i++) {
      const s = sim.b[i], v = this.show[i], b = sim.city.buildings[i];
      if (s.gone && v.fall < 1 && dt > 0) { v.fall = Math.min(1, v.fall + dt * (0.35 + v.fall * 2.4)); this.stale = true; } // starts to sag, then goes
      v.soot += ((s.gone ? 0.7 : s.burning > 0 ? Math.min(1, s.burning / 25) : (100 - Math.max(0, s.hp)) / 150) - v.soot) * Math.min(1, dt * 1.5);
      const lit = s.dark || s.gone ? 0 : (0.1 + 0.62 * Math.min(1, s.inside / Math.max(3, b.capacity * 0.6))) * (sim.lockdown ? 0.55 : 1);
      v.lit += (lit - v.lit) * Math.min(1, dt * 2);
      set(i * 4, v.fall); set(i * 4 + 1, v.soot); set(i * 4 + 2, v.lit); set(i * 4 + 3, s.infested > 0 ? 1 : 0);
      set((n + i) * 4, s.burning > 0 && !s.gone ? Math.min(0.9, 0.15 + s.burning / 30) : 0); set((n + i) * 4 + 1, s.dark ? 1 : 0);
      if (s.burning > 0 && !s.gone) {
        const k = Math.min(1, s.burning / 14), big = Math.sqrt(b.w * b.d) / 9;
        this.maps.glow(b.x, b.z, Math.max(b.w, b.d) * 1.15 + 5, 1.1 * k, (0.38 + R() * 0.12) * k, 0.06 * k);
        // out of the windows and along the roof edge, then smoke and embers above
        for (let q = dt * 46 * k * big; q > 0; q--) if (R() < q) { const [x, z] = this.edge(b, 0.2); this.fire(x, b.h * (R() < 0.45 ? 1 : 0.25 + R() * 0.7), z, 1.9); }
        if (R() < dt * 7 * big) this.bits.add(b.x + spread(b.w / 2), b.h + 1, b.z + spread(b.d / 2), 2.5 + R(), 6 + R() * 3, 1.2, 1.8, 1.9, 3 + R() * 1.5, 0.05, 0.045, 0.055, 0.6);
        if (R() < dt * 14 * k * big) this.bits.add(b.x + spread(b.w / 2), b.h, b.z + spread(b.d / 2), 2 + spread(2), 5 + R() * 6, spread(2), 0.13, 0, 1.6 + R(), 4, 1.3, 0.2, 1, 1);
      }
      if (s.infested > 0) this.maps.glow(b.doorX, b.doorZ, 6, 0.8, 0.04, 0.02);
      else if (!s.dark && !s.gone && s.inside > 0 && lamp > 0) this.maps.glow(b.doorX, b.doorZ, 3.6, 0.5 * lamp, 0.34 * lamp, 0.16 * lamp);
    }
    this.maps.lamps.forEach((l, i) => { const s = sim.b[this.lampOwner[i]]; const on = s.dark ? 0 : 1; l.on += (on - l.on) * Math.min(1, dt * 6); if (l.on < 0.02) l.on = 0; });
    if (moved) this.stateTex.needsUpdate = true;
  }
  /** a random spot along the walls of a building, `out` metres in front of them */
  private edge(b: { x: number; z: number; w: number; d: number }, out: number): [number, number] {
    const s = R() < 0.5 ? -1 : 1;
    return R() * (b.w + b.d) < b.w ? [b.x + spread(b.w / 2), b.z + s * (b.d / 2 + out)] : [b.x + s * (b.w / 2 + out), b.z + spread(b.d / 2)];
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
      case 'bigboom': this.strike(f.x, f.z); break;
      case 'strike': { const g = jet(); g.children[0].castShadow = this.tier.live; this.scene.add(g); this.jets.push({ g, x: f.x, z: f.z, t: -3.2 }); break; }
      case 'collapse': {
        const q = sim.city.buildings[f.a], big = Math.min(3, Math.sqrt(q.w * q.d) / 8);
        // dust bursts out along the ground while the walls come down behind it, and is gone soon enough to show the ruin
        for (let k = 0; k < 46 * big; k++) { const [x, z] = this.edge(q, 0.5), a = Math.atan2(z - q.z, x - q.x), s = 6 + R() * 9; b.add(x, 0.4 + R() * 1.5, z, Math.cos(a) * s, 0.4 + R() * 1.6, Math.sin(a) * s, 1 + R() * 1.4, 2.2, 1.5 + R() * 1.4, 0.36, 0.3, 0.25, 0.7); }
        for (let k = 0; k < 16 * big; k++) b.add(q.x + spread(q.w / 2), f.b * (0.3 + R() * 0.6), q.z + spread(q.d / 2), spread(4), 2 + R() * 3, spread(4), 1.4 + R(), 2.2, 1.8 + R() * 1.4, 0.24, 0.2, 0.18, 0.62);
        for (let k = 0; k < 40 * big; k++) { const [x, z] = this.edge(q, 0.2); b.add(x, R() * f.b, z, spread(9), 3 + R() * 8, spread(9), 0.16, 0, 0.7 + R() * 0.8, 4, 1.8, 0.4, 1, 1, 20); }
        for (let k = 0; k < 40 * big; k++) { const [x, z] = this.edge(q, 0); this.debris.throw(x, 1 + R() * f.b * 0.8, z, 9, 0.9, k % 3 ? '#8d8177' : '#864636', 0.7, 1 + R()); }
        this.pulses.push({ x: q.x, z: q.z, r: Math.max(q.w, q.d) * 1.8, t: 0.9, life: 0.9, c: [1.3, 0.6, 0.2] });
        this.maps.stain(q.x, q.z, Math.max(q.w, q.d) * 0.85, 0.045, 0.04, 0.038, 0.8);
        this.rig.kick(q.x, q.z, 1.1); this.stale = true;
        break;
      }
      case 'build': case 'land': for (let k = 0; k < 16; k++) b.add(f.x + spread(f.k === 'build' ? f.a / 2 : 2), 0.3, f.z + spread(2), spread(4), 0.8 + R(), spread(4), 0.8, 1.6, 1.2, 0.4, 0.36, 0.3, 0.5); this.stale = true; break;
      case 'break': for (let k = 0; k < 22; k++) this.debris.throw(f.x + (f.b ? spread(f.a / 2) : 0), 1, f.z + (f.b ? 0 : spread(f.a / 2)), 7, 0.55, k % 4 ? '#a9a49a' : '#ffb800', 0.8, 1.6); this.stale = true; break;
      case 'siren': this.marks.pulse(f.x, f.z, 30, 1, 0.36, 0.08, 1.6); break;
      case 'shriek': this.marks.pulse(f.x, f.z, 24, 0.75, 1, 0.3, 0.9); this.marks.pulse(f.x, f.z, 15, 0.75, 1, 0.3, 0.7); break;
      case 'heal': this.beams.add(f.a, 1.5, f.b, f.x, 1.2, f.z, 0.12, 0.3, 2.2, 1.2, 0.35); for (let k = 0; k < 7; k++) b.add(f.x + spread(0.5), 0.6 + R(), f.z + spread(0.5), 0, 1.6 + R(), 0, 0.24, 0, 0.8, 0.3, 2.2, 1.2, 0.9, 1); break;
      case 'surge':
        for (let k = 0; k < 52; k++) this.debris.throw(f.x + spread(3), 0.3, f.z + spread(3), 12, 0.7, k % 4 ? '#4a4a50' : '#6f6a62', 1.5);
        // a column of sick green light with the horde climbing out of it
        for (let k = 0; k < 46; k++) { const a = R() * 6.28, s = 2 + R() * 6; b.add(f.x + spread(1.6), 0.4, f.z + spread(1.6), Math.cos(a) * s, 6 + R() * 13, Math.sin(a) * s, 0.24, 0, 0.9 + R() * 0.9, 0.9, 3.2, 0.25, 1, 1, 18); }
        for (let k = 0; k < 16; k++) { const a = R() * 6.28; b.add(f.x, 0.5, f.z, Math.cos(a) * 9, 0.8, Math.sin(a) * 9, 0.9, 1.8, 0.8 + R() * 0.5, 0.1, 0.17, 0.05, 0.6); }
        this.maps.stain(f.x, f.z, 6.5, 0.03, 0.035, 0.02, 0.9); this.rig.kick(f.x, f.z, 1.1);
        this.pulses.push({ x: f.x, z: f.z, r: 24, t: 3.2, life: 3.2, c: [0.32, 1.15, 0.1] });
        this.marks.pulse(f.x, f.z, 30, 0.55, 1, 0.1, 1.2); this.marks.pulse(f.x, f.z, 20, 1, 0.2, 0.1, 1.6);
        break;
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
    for (let k = 0; k < 20 * big; k++) { const a = R() * 6.28, s = R() * r * 0.6; b.add(x + spread(r * 0.3), 1 + R() * 3, z + spread(r * 0.3), Math.cos(a) * s, 5 + R() * 9, Math.sin(a) * s, 1.6, 1.9, 1.5 + R() * 1.4, 0.06, 0.05, 0.055, 0.7); }
    for (let k = 0; k < 26 * big; k++) { const a = R() * 6.28, s = 8 + R() * 20; b.add(x, 1.5, z, Math.cos(a) * s, 7 + R() * 16, Math.sin(a) * s, 0.22, 0, 1 + R(), 4, 1.7, 0.3, 1, 1, 24); }
    for (let k = 0; k < 24 * big; k++) this.debris.throw(x, 0.8, z, 15, 0.5, '#4c4844');
    this.maps.stain(x, z, r * 0.95, 0.012, 0.011, 0.013, 0.96);
    this.pulses.push({ x, z, r: r * 3.4, t: 0.5, life: 0.5, c: [1.6, 0.8, 0.28] });
    this.marks.pulse(x, z, r * 2, 1, 0.85, 0.6, 0.5);
    this.rig.kick(x, z, 0.55 + big);
  }

  /** what an air strike adds to an explosion: a white flash, a ring of dust along the ground, and a crater that keeps glowing */
  private strike(x: number, z: number): void {
    const b = this.bits;
    this.flash = Math.max(this.flash, 1.5 * this.rig.nearness(x, z));
    for (let k = 0; k < 60; k++) { const a = (k / 60) * 6.28 + spread(0.05), s = 26 + R() * 8; b.add(x + Math.cos(a) * 3, 0.5, z + Math.sin(a) * 3, Math.cos(a) * s, 0.5 + R(), Math.sin(a) * s, 0.9, 2.2, 0.7 + R() * 0.4, 0.2, 0.17, 0.15, 0.55); }
    for (let k = 0; k < 26; k++) { const h = R(); b.add(x + spread(1.5), 2 + h * 5, z + spread(1.5), spread(2.5), 9 + h * 15, spread(2.5), 2.2, 2.6, 0.55 + h * 0.6, 3.4, 0.95 + R() * 0.4, 0.12, 0.9, 1); }
    for (let k = 0; k < 40; k++) b.add(x + spread(6), 0.4, z + spread(6), spread(1), 1.5 + R() * 4, spread(1), 0.15, 0, 1.5 + R() * 2.5, 4, 1.1, 0.15, 1, 1);
    this.pulses.push({ x, z, r: 15, t: 5, life: 5, c: [1.5, 0.42, 0.06] });
    this.marks.pulse(x, z, STRIKE_R * 3.4, 1, 0.55, 0.2, 0.7);
    this.rig.kick(x, z, 0.8);
  }

  private park(key: string): void {
    const g = this.copters.get(key)!, kind = g.userData.kind as string;
    this.scene.remove(g); this.copters.delete(key);
    if (!this.spare.has(kind)) this.spare.set(kind, []);
    this.spare.get(kind)!.push(g);
  }

  private copter(key: string, x: number, y: number, z: number, turn: number, look: readonly [string, string], dt: number): void {
    let g = this.copters.get(key);
    if (!g) { g = this.spare.get(look[0])?.pop() ?? helicopter(...look); g.userData.kind = look[0]; g.traverse((o) => { if (o instanceof THREE.Mesh && o.name === '') o.castShadow = this.tier.live; }); this.scene.add(g); this.copters.set(key, g); }
    g.userData.used = true;
    g.position.set(x, y, z); g.rotation.set(0, turn, 0);
    g.getObjectByName('rotor')!.rotation.y += dt * 26;
    // the searchlight reaches the ground from wherever the machine is, and swings a little
    const cone = g.getObjectByName('cone')!, wide = 2.2 + y * 0.13;
    cone.scale.set(wide, y + 0.8, wide); cone.visible = y > 1.5;
    const fx = Math.sin(turn) * 1.6, fz = Math.cos(turn) * 1.6, dim = Math.min(1, y / 7) / (1 + y * 0.02); // off once landed, or it would light itself
    this.maps.glow(x + fx, z + fz, wide * 1.7, 0.8 * dim, 0.95 * dim, 1.15 * dim); this.maps.glow(x, z, 11, 0.16, 0.19, 0.24);
    const blink = (U.uTime.value * 1.4) % 1;
    if (dt > 0 && blink < 0.12) this.bits.add(x - Math.sin(turn) * 7, y + 4.2, z - Math.cos(turn) * 7, 0, 0, 0, 0.42, 0, 0.09, 4, 0.25, 0.15, 1, 1);
    // rotor wash: dust thrown outwards in a ring
    if (y < 12) for (let q = dt * 46 * (1 - y / 14); q > 0; q--) if (R() < q) { const a = R() * 6.28, s = 11 + R() * 7; this.bits.add(x + Math.cos(a) * 4, 0.3, z + Math.sin(a) * 4, Math.cos(a) * s, 0.5, Math.sin(a) * s, 0.6, 1.7, 0.75, 0.2, 0.19, 0.2, 0.4); }
  }

  private machines(sim: Sim, dt: number): void {
    for (const g of this.copters.values()) g.userData.used = false;
    for (const d of sim.drops) {
      const k = Math.max(0, d.t / 3.5), a = d.squad * 1.7, far = Math.max(0, k - 0.25) / 0.75;
      this.copter(`d${d.squad}`, d.x + Math.sin(a) * far * 110, 7 + far * 34, d.z + Math.cos(a) * far * 110, a + Math.PI, ARMY, dt);
    }
    for (const e of sim.evacs) {
      const a = e.id * 2.1;
      let far = 0;
      if (e.phase === 'coming') far = Math.min(1, e.t / 4); else if (e.phase === 'away') far = Math.min(1, (9 - e.t) / 3.2);
      far = far * far * (3 - 2 * far);
      if (far < 0.995 || e.phase === 'coming') this.copter(`e${e.id}`, e.x + Math.sin(a) * far * 170, 0.1 + Math.sqrt(far) * 44, e.z + Math.cos(a) * far * 170, a + (e.phase === 'coming' ? Math.PI : 0), RESCUE, dt);
      const wait = 0.5 + 0.5 * Math.sin(U.uTime.value * 3);
      this.marks.put(e.x, e.z, 6.5, 2, 0.16, 0.62, 1, 0.7 + 0.3 * wait); this.maps.glow(e.x, e.z, 13, 0.08, 0.22, 0.42);
      for (const q of [0, 1.57, 3.14, 4.71]) if (R() < dt * 9) this.bits.add(e.x + Math.cos(q) * 6.4, 0.3, e.z + Math.sin(q) * 6.4, spread(0.3), 1.6, spread(0.3), 0.3, 0.5, 0.9, 0.12, 0.8, 1.9, 0.6, 1);
    }
    for (const [k, g] of this.copters) if (!g.userData.used) this.park(k);
    for (const j of this.jets) { j.t += dt; j.g.position.set(j.x + j.t * 95, 34 + Math.abs(j.t) * 4, j.z + j.t * 48); j.g.rotation.y = Math.atan2(95, 48); if (dt > 0 && Math.abs(j.t) < 1.6) for (const s of [-0.6, 0.6]) this.bits.add(j.g.position.x - 4 + s, j.g.position.y, j.g.position.z - 2 - s, 0, 0, 0, 0.7, 0.6, 0.45, 0.5, 1.3, 3.2, 0.7, 1); if (j.t > -0.45 && j.t < 0) { const q = -j.t / 0.45; this.beams.add(j.x - q * 26, q * 34 + 6, j.z - q * 13, j.x - q * 18, q * 26, j.z - q * 9, 0.35, 4, 2.2, 0.8, 0.12); } }
    if (this.jets.some((j) => j.t > 2.6)) { for (const j of this.jets) if (j.t > 2.6) this.scene.remove(j.g); this.jets = this.jets.filter((j) => j.t <= 2.6); }

    while (this.sirens.length < sim.sirens.length) { const s = sirenPost(); this.stale = true; this.sirens.push(s); this.scene.add(s); }
    this.sirens.forEach((m, i) => { const s = sim.sirens[i]; if (m.visible !== !!s) { m.visible = !!s; this.stale = true; } if (s) { m.position.set(s.x, 0, s.z); const on = Math.sin(U.uTime.value * 9) > 0; this.maps.glow(s.x, s.z, 14, on ? 1.1 : 0.35, on ? 0.3 : 0.08, 0.04); } });
    for (const s of sim.strikes) { this.marks.put(s.x, s.z, STRIKE_R, 1, 1, 0.12, 0.05, 1); this.marks.put(s.x, s.z, STRIKE_R * Math.max(0.05, s.t / 3.2), 0, 1, 0.12, 0.05, 0.9); }
    for (const s of sim.surges) if (s.warned && !s.done) { const k = 0.5 + 0.5 * Math.sin(U.uTime.value * 6); this.marks.put(s.x, s.z, 7, 1, 1, 0.55, 0.05, 0.5 + k * 0.5); if (R() < dt * 10) this.bits.add(s.x + spread(1), 0.2, s.z + spread(1), spread(0.5), 2.5, spread(0.5), 0.7, 1.4, 1.8, 0.35, 0.55, 0.12, 0.45); }

    // barricades only change when one is built, falls into place or is beaten on
    let mark = sim.barricades.length;
    for (const b of sim.barricades) mark = (mark * 31 + b.id * 7 + b.hp / b.max + Math.min(0.5, b.age) * 3) % 1e6;
    if (mark !== this.barMark) {
      this.barMark = mark;
      if (sim.barricades.length !== this.barCount || sim.barricades.some((b) => b.age < 0.5)) this.stale = true; // damage alone is not worth a shadow pass
      this.barCount = sim.barricades.length;
      let n = 0;
      const o = this.o;
      for (const b of sim.barricades) {
        const drop = Math.max(0, 1 - b.age / 0.35), hp = b.hp / b.max;
        for (const c of b.cells) {
          if (n >= 200) break;
          o.position.set(cellX(c), drop * drop * 6 - (1 - hp) * 0.35, cellZ(c)); o.rotation.set((1 - hp) * 0.25 * Math.sin(c), b.alongX ? 0 : Math.PI / 2, (1 - hp) * 0.2 * Math.cos(c * 3)); o.updateMatrix();
          this.bars.setMatrixAt(n, o.matrix); this.bars.setColorAt(n, this.c.setRGB(0.55 + hp * 0.45, 0.3 + hp * 0.7, 0.25 + hp * 0.75)); n++;
        }
      }
      this.bars.count = n; this.bars.visible = n > 0; this.bars.instanceMatrix.needsUpdate = true; if (this.bars.instanceColor) this.bars.instanceColor.needsUpdate = true;
    }

    let nailed = 0;
    for (const b of sim.city.buildings) if (sim.boarded(b.id) && !sim.b[b.id].gone && !sim.b[b.id].infested) nailed = (nailed * 31 + b.id + 1) % 1e9;
    if (nailed !== this.boardMark) {
      this.boardMark = nailed;
      let n = 0;
      const o = this.o;
      for (const b of sim.city.buildings) {
        if (n >= 200 || !sim.boarded(b.id) || sim.b[b.id].gone || sim.b[b.id].infested) continue;
        o.position.set(b.doorX - [0, 1, 0, -1][b.face], 0, b.doorZ - [1, 0, -1, 0][b.face]); o.rotation.set(0, b.face * Math.PI / 2, 0);
        o.position.x += [0, 1, 0, -1][b.face] * 0.12; o.position.z += [1, 0, -1, 0][b.face] * 0.12; o.updateMatrix();
        this.boards.setMatrixAt(n++, o.matrix);
      }
      this.boards.count = n; this.boards.visible = n > 0; this.boards.instanceMatrix.needsUpdate = true;
    }

    for (const f of sim.flames) {
      const k = Math.min(1, f.t / 2);
      this.maps.glow(f.x, f.z, 7, 1 * k, (0.36 + R() * 0.12) * k, 0.06 * k);
      if (R() < dt * 16) this.fire(f.x + spread(0.8), 0.3, f.z + spread(0.8), 1.1 * k + 0.3);
      if (R() < dt * 2) this.bits.add(f.x, 2, f.z, 1.5, 4, 0.8, 0.9, 1.4, 2.6, 0.08, 0.07, 0.07, 0.45);
      if (R() < dt * 1.5) this.maps.stain(f.x + spread(1), f.z + spread(1), 1.7, 0.015, 0.013, 0.013, 0.5);
    }
    sim.cars.forEach((c, i) => { if (c.wrecked) { if (!this.wrecks[i]) { this.wrecks[i] = 1; this.city!.cars.setColorAt(i, this.c.set('#17151a')); this.city!.cars.instanceColor!.needsUpdate = true; } if (R() < dt * 1.6) this.bits.add(c.x, 1.2, c.z, 0.8, 2.6, 0.4, 0.7, 1.2, 3, 0.1, 0.09, 0.09, 0.4); } });
  }

  private orders(sim: Sim, h: Hover): void {
    for (const s of sim.squads) {
      const on = s.id === h.squad;
      const t: readonly [number, number, number] = s.type === 'flame' ? FIRE : s.type === 'medic' ? MINT : BLUE;
      this.marks.put(s.x, s.z, on ? 3.5 : 2.4, on ? 1 : 3, ...t, on ? 1 : 0.55);
      if (on) for (const m of s.members) if (sim.alive[m]) this.marks.put(this.people.sx[m], this.people.sz[m], 0.95, 0, ...BLUE, 0.95);
    }
    if (h.uid !== null) { const i = sim.indexOf(h.uid); if (i >= 0 && !sim.inside[i]) this.marks.put(this.people.sx[i], this.people.sz[i], 1.2, 0, 1, 1, 1, 0.95); }
    for (let i = 0; i < sim.top; i++) if (sim.alive[i] && !sim.inside[i] && sim.turning[i] > 0) this.marks.put(this.people.sx[i], this.people.sz[i], 0.9, 3, 1, 0.25, 0.1, 0.5 + 0.5 * Math.sin(U.uTime.value * 10));
    if (!h.tool) { if (h.order) this.marks.put(h.x, h.z, 2.4, 1, ...BLUE, 0.75); return; }
    const c: readonly [number, number, number] = h.ok ? (sim.side === 'plague' ? LIME : AMBER) : RED;
    if (h.tool === 'barricade') {
      const span = sim.barricadeSpan(h.x, h.z);
      if (span) for (const q of span.cells) this.marks.put(cellX(q), cellZ(q), C * 0.42, 2, ...c, 1); else this.marks.put(h.x, h.z, 2, 0, ...RED, 1);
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
    const cam = this.rig.cam, tan = Math.tan((cam.fov * Math.PI) / 360), far = cam.position.y + 0.3 * cam.position.y;
    this.people.update(sim, k, sdt, cam, (2.6 * this.h * this.gl.getPixelRatio()) / (2 * far * tan), 1 + 0.45 * Math.min(1, Math.max(0, (far - 85) / 110)), this.tier.live ? 14 : 5); // from high up people are drawn larger, so they still read
    this.buildings(sim, sdt);
    this.machines(sim, sdt);
    this.orders(sim, hover);
    for (const p of this.pulses) { p.t -= sdt; const q = Math.max(0, p.t / p.life); this.maps.glow(p.x, p.z, p.r, p.c[0] * q, p.c[1] * q, p.c[2] * q); }
    if (this.pulses.some((p) => p.t <= 0)) this.pulses = this.pulses.filter((p) => p.t > 0);
        this.bits.update(sdt); this.beams.update(sdt); this.debris.update(sdt); if (this.debris.settled) this.stale = true; this.marks.update(dt);
    if (hover.uid !== null) { const i = sim.indexOf(hover.uid); if (i >= 0 && this.rig.follow) { this.rig.follow.x = this.people.sx[i]; this.rig.follow.z = this.people.sz[i]; } }
    this.rig.update(dt, this.calm);
    const near = this.rig.follow ?? (hover.tool || hover.squad !== null ? (Math.abs(hover.x) < 130 ? hover : this.rig) : null), c = U.uClear.value;
    if (near) { const j = this.rig.follow || c.w < 0.5 ? 1 : 1 - Math.exp(-dt * 14); c.x += (near.x - c.x) * j; c.y = 1.2; c.z += (near.z - c.z) * j; }
    c.w += ((near ? (this.rig.follow ? 7 : 5 + this.rig.dist * 0.09) : 0) - c.w) * (1 - Math.exp(-dt * 9)); if (c.w < 0.3 && !near) c.w = 0;
    this.gl.info.reset();
    this.maps.render(this.gl);
    // shadows: every other frame where people cast them, otherwise only when something has moved, and not in every frame of a fall
    this.shadowAge += this.tier.live ? 1 : dt;
    if ((this.tier.live || this.stale) && this.shadowAge > (this.tier.live ? 1 : 0.12)) { this.gl.shadowMap.needsUpdate = true; this.shadowAge = 0; this.stale = false; }
    this.flash = this.flash < 0.01 ? 0 : this.flash * Math.exp(-dt * 9); this.post.grade.uniforms.flash.value = this.calm ? 0 : this.flash;
    this.post.grade.uniforms.hurt.value = this.hurt;
    this.gl.setClearColor(this.c.copy(SEA.day).lerp(SEA.night, sim.night), 1);
    this.post.render(this.gl, this.scene, this.rig.cam);
    if (this.warm && ++this.warmed > 2) { this.scene.remove(this.warm); this.warm = null; }
  }
  get draws(): number { return this.gl.info.render.calls; }
}
