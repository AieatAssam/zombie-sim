import * as THREE from 'three';
import { Builder, patch } from './gfx';
import { Kind, MAX, SRole, ZRole, type Sim } from '../sim/sim';

/**
 * Every person in the city is one draw. Limbs swing in the vertex shader, so a crowd of a
 * thousand costs the processor five small arrays and nothing else.
 */
const DEAD = 320;
const CAP = MAX + DEAD;
const ROW = 13;

const SKIN = ['#f0c39c', '#d9a077', '#b97a52', '#8a5636', '#5d3a26'];
const SHIRT = ['#ff6a4d', '#ffd24a', '#4fc3f7', '#f7f3e8', '#ff8fb1', '#7ee0b0', '#ffa63d', '#9d8cff', '#f4f4f4', '#e8574a'];
const LEGS = ['#3a4a6b', '#2f3440', '#6b5a48', '#8a8f9a', '#45344f'];
const HAIR = ['#2a1c16', '#5b3a22', '#a8743a', '#1b1a1f', '#8d8a88', '#c65a2e'];
const lin = (h: string): [number, number, number] => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
const skins = SKIN.map(lin), shirts = SHIRT.map(lin), legs = LEGS.map(lin), hairs = HAIR.map(lin);
const rot = ['#a9d65a', '#8fce4a', '#bfe06a'].map(lin), rags = ['#4b4a42', '#5a3f3c', '#3d4a48', '#57503f'].map(lin);

/** ext.x = body part, ext.y = colour slot (0 skin, 1 shirt, 2 legs, 3 fixed, 4 hair), ext.z = only for: 0 all, 1 soldier, 2 long hair, 3 skirt, 4 pack */
function body(far = false): THREE.BufferGeometry {
  const b = new Builder(3);
  const w: [number, number, number] = [1, 1, 1];
  const L = 1, R = 2, AL = 3, AR = 4, T = 5, H = 6, GUN = 7;
  if (far) { // when a person is a few dozen pixels tall, nine blocks look the same as thirty
    b.box(-0.2, 0, 0.03, 0.31, 0.9, 0.4, w, [L, 2, 0], 1.08); b.box(0.2, 0, 0.03, 0.31, 0.9, 0.4, w, [R, 2, 0], 1.08);
    b.box(0, 0.8, 0, 0.78, 0.92, 0.5, w, [T, 1, 0], 1.08);
    b.box(-0.52, 0.8, 0, 0.24, 0.88, 0.28, w, [AL, 1, 0], 1.1, true); b.box(0.52, 0.8, 0, 0.24, 0.88, 0.28, w, [AR, 1, 0], 1.1, true);
    b.box(0, 1.76, 0.02, 0.56, 0.5, 0.54, w, [H, 0, 0]); b.box(0, 2.1, -0.04, 0.62, 0.3, 0.62, w, [H, 4, 0], 0.8);
    b.box(0, 2.04, 0, 0.72, 0.38, 0.74, w, [H, 1, 1], 0.72); b.box(0.18, 1.2, 0.6, 0.14, 0.2, 1.25, [0.03, 0.032, 0.04], [GUN, 3, 1]);
    return b.indexed();
  }
  b.box(-0.2, 0, 0.02, 0.3, 0.9, 0.36, w, [L, 2, 0], 1.08, true); b.box(0.2, 0, 0.02, 0.3, 0.9, 0.36, w, [R, 2, 0], 1.08, true);
  b.box(-0.2, 0, 0.1, 0.32, 0.18, 0.52, [0.05, 0.045, 0.05], [L, 3, 0]); b.box(0.2, 0, 0.1, 0.32, 0.18, 0.52, [0.05, 0.045, 0.05], [R, 3, 0]);
  b.box(0, 0.86, 0, 0.74, 0.86, 0.46, w, [T, 1, 0], 1.1, true);
  b.box(0, 0.6, 0, 0.92, 0.5, 0.62, w, [T, 1, 3], 0.76);
  b.box(-0.52, 0.98, 0, 0.24, 0.7, 0.28, w, [AL, 1, 0], 1.12, true); b.box(0.52, 0.98, 0, 0.24, 0.7, 0.28, w, [AR, 1, 0], 1.12, true);
  b.box(-0.52, 0.78, 0, 0.2, 0.22, 0.24, w, [AL, 0, 0], 1, true); b.box(0.52, 0.78, 0, 0.2, 0.22, 0.24, w, [AR, 0, 0], 1, true);
  b.box(0, 1.76, 0.02, 0.56, 0.56, 0.54, w, [H, 0, 0], 0.94, true);
  b.box(0, 2.1, -0.04, 0.62, 0.3, 0.62, w, [H, 4, 0], 0.8);
  b.box(0, 1.55, -0.24, 0.6, 0.65, 0.2, w, [H, 4, 2]);
  b.box(-0.13, 1.98, 0.29, 0.09, 0.1, 0.03, [0.02, 0.02, 0.03], [H, 5, 0]); b.box(0.13, 1.98, 0.29, 0.09, 0.1, 0.03, [0.02, 0.02, 0.03], [H, 5, 0]);
  // soldier kit
  b.box(0, 2.04, 0, 0.72, 0.38, 0.74, w, [H, 1, 1], 0.72); b.box(0, 2.0, 0.36, 0.5, 0.14, 0.05, [0.5, 0.85, 1.0], [H, 5, 1]);
  b.box(0, 1.0, 0, 0.84, 0.64, 0.6, [0.09, 0.1, 0.12], [T, 3, 1], 1.05); b.box(0, 1.02, -0.36, 0.56, 0.62, 0.3, [0.14, 0.13, 0.11], [T, 3, 1]);
  b.box(0.18, 1.26, 0.62, 0.13, 0.18, 1.25, [0.03, 0.032, 0.04], [GUN, 3, 1]); b.box(0.18, 1.08, 0.5, 0.12, 0.26, 0.2, [0.03, 0.032, 0.04], [GUN, 3, 1]);
  b.box(-0.26, 0.98, -0.52, 0.3, 0.82, 0.32, [0.75, 0.16, 0.05], [T, 3, 4]); b.box(0.12, 0.98, -0.52, 0.3, 0.82, 0.32, [0.75, 0.16, 0.05], [T, 3, 4]);
  return b.indexed();
}

const HEAD = `
  attribute vec3 ext; attribute vec4 iPos; attribute vec4 iAnim; attribute vec4 iSkin; attribute vec4 iShirt; attribute vec4 iLegs;
  varying vec3 vCol; varying float vHot; varying float vEye; varying float vSelf;
  mat3 rx(float a){ float c = cos(a), s = sin(a); return mat3(1.0,0.0,0.0, 0.0,c,s, 0.0,-s,c); }
  mat3 ry(float a){ float c = cos(a), s = sin(a); return mat3(c,0.0,-s, 0.0,1.0,0.0, s,0.0,c); }
  mat3 rz(float a){ float c = cos(a), s = sin(a); return mat3(c,s,0.0, -s,c,0.0, 0.0,0.0,1.0); }
  // iPos: x, y, z, facing.  iAnim: stride phase, pose, fall 0..1, size.  iLegs.w: faction*10 + kit bits
  void human(inout vec3 p, inout vec3 n){
    float part = floor(ext.x + 0.5), only = floor(ext.z + 0.5);
    float who = floor(iLegs.w / 100.0), kit = mod(iLegs.w, 100.0);
    float soldier = step(1.5, who), zombie = step(0.5, who) * (1.0 - soldier);
    bool show = only < 0.5 || (only < 1.5 && soldier > 0.5) || (only > 1.5 && only < 2.5 && mod(kit, 2.0) > 0.5) || (only > 2.5 && only < 3.5 && mod(floor(kit / 2.0), 2.0) > 0.5) || (only > 3.5 && mod(floor(kit / 4.0), 2.0) > 0.5);
    if (!show) { p = vec3(0.0, -50.0, 0.0); return; }
    float pose = floor(iAnim.y + 0.5), ph = iAnim.x, fall = iAnim.z;
    float amp = pose == 1.0 ? 0.55 : pose == 2.0 ? 1.05 : 0.0; if (zombie > 0.5 && pose == 1.0) amp = 0.42;
    float sw = sin(ph) * amp;
    vec3 piv = vec3(0.0); mat3 m = mat3(1.0);
    if (part == 1.0) { piv = vec3(-0.2, 0.9, 0.0); m = rx(sw); }
    if (part == 2.0) { piv = vec3(0.2, 0.9, 0.0); m = rx(-sw); }
    if (part == 3.0 || part == 4.0) {
      float s = part == 3.0 ? -1.0 : 1.0; piv = vec3(s * 0.5, 1.6, 0.0);
      float a = s * sw * 0.95; float side = 0.06 * s;
      if (zombie > 0.5) { a = -1.25 - 0.22 * sin(ph * 0.7 + s) - 0.25 * s * mod(iPos.w * 3.0, 1.0); if (pose == 3.0) a = -1.7 + 0.75 * sin(ph * 2.0 + s * 1.3); if (pose == 0.0) a = -0.5; }
      else if (soldier > 0.5) { a = s > 0.0 ? -1.05 : -1.3; side = s > 0.0 ? 0.0 : 0.55; if (pose == 4.0) a -= 0.25; }
      else if (pose == 2.0) { a = -2.55 + 0.45 * s * sin(ph); side = 0.3 * s; }
      m = rz(side) * rx(a);
    }
    if (part == 7.0) { piv = vec3(0.18, 1.3, 0.1); m = pose == 4.0 ? rx(-0.02) : rx(0.35) * ry(0.5); }
    if (part == 6.0) { piv = vec3(0.0, 1.76, 0.0); m = zombie > 0.5 ? rz(0.35 * sin(iPos.w * 7.0)) * rx(0.1 + 0.12 * sin(ph * 0.5)) : rx(pose == 2.0 ? -0.15 : 0.0); }
    p = m * (p - piv) + piv; n = m * n;
    if (part == 3.0 || part == 4.0 || part == 5.0 || part == 6.0 || part == 7.0) {
      float lean = pose == 2.0 ? 0.24 : zombie > 0.5 ? 0.3 : 0.0; if (pose == 3.0) lean = 0.42;
      mat3 l = rz(zombie * 0.09 * sin(ph)) * rx(lean); vec3 hip = vec3(0.0, 0.9, 0.0); p = l * (p - hip) + hip; n = l * n;
    }
    p.y += abs(cos(ph)) * amp * 0.12;
    if (fall > 0.0) { float e = 1.0 - (1.0 - fall) * (1.0 - fall); mat3 f = rx(-1.5 * e); p = f * p; n = f * n; p.y = max(p.y + 0.26 * e, 0.04); }
    float girth = mod(floor(kit / 8.0), 2.0) > 0.5 ? 1.35 : 1.0;
    p.xz *= girth; p *= iAnim.w;
    mat3 t = ry(iPos.w); p = t * p + iPos.xyz; n = t * n;
  }`;

export class People {
  readonly mesh: THREE.Mesh;
  readonly ghost: THREE.Mesh;
  readonly blobs: THREE.Mesh;
  private near: THREE.InstancedBufferGeometry;
  private far: THREE.InstancedBufferGeometry;
  private a: Record<'iPos' | 'iAnim' | 'iSkin' | 'iShirt' | 'iLegs', THREE.InstancedBufferAttribute>;
  private phase = new Float32Array(MAX);
  private seen = new Int32Array(MAX);
  /** skin and hair, shirt and flash, legs and kit, size: worked out once per person */
  private look = new Float32Array(MAX * ROW);
  private was = new Int32Array(MAX);
  private dead: { x: number; z: number; f: number; t: number; row: Float32Array }[] = [];
  /** drawn position of each slot this frame, for picking and labels */
  readonly sx = new Float32Array(MAX);
  readonly sz = new Float32Array(MAX);

  constructor() {
    const mk = (): THREE.InstancedBufferAttribute => { const t = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4); t.setUsage(THREE.DynamicDrawUsage); return t; };
    this.a = { iPos: mk(), iAnim: mk(), iSkin: mk(), iShirt: mk(), iLegs: mk() };
    const shape = (src: THREE.BufferGeometry): THREE.InstancedBufferGeometry => {
      const g = new THREE.InstancedBufferGeometry();
      for (const [k, v] of [...Object.entries(src.attributes), ...Object.entries(this.a)]) g.setAttribute(k, v);
      g.setIndex(src.index); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
      return g;
    };
    const g = (this.near = shape(body())); this.far = shape(body(true));
    const colour = `
      float slot = floor(ext.y + 0.5);
      vCol = slot == 0.0 ? iSkin.rgb : slot == 1.0 ? (iLegs.w >= 100.0 && iLegs.w < 200.0 && (ext.x == 3.0 || ext.x == 4.0) ? iSkin.rgb : iShirt.rgb) : slot == 2.0 ? iLegs.rgb : slot == 4.0 ? iSkin.rgb * 0.0 + fract(iSkin.w * vec3(1.0, 256.0, 65536.0)) : color;
      if (iAnim.z > 0.0) vCol *= 0.42; // the fallen must not outshine the living
      vHot = iShirt.w; float fac = floor(iLegs.w / 100.0); vSelf = 1.0;
      if (fac == 1.0) { vCol *= slot == 0.0 ? 0.55 : 0.7; vSelf = 0.45; } // the infected stay readable but dimmer than people vEye = slot == 5.0 ? (fac == 1.0 ? 1.0 : fac == 2.0 && ext.z > 0.5 ? 2.0 : 0.0) : 0.0;`;
    const mat = patch(new THREE.MeshLambertMaterial(), {
      head: `attribute vec3 color; vec3 posed;\n${HEAD}`,
      normal: 'posed = position; human(posed, objectNormal);',
      vertex: `transformed = posed; ${colour}`,
      fragHead: 'varying vec3 vCol; varying float vHot; varying float vEye; varying float vSelf;',
      color: 'diffuseColor.rgb = vCol * 1.12;',
      glow: `totalEmissiveRadiance += vCol * 0.26 * vSelf; if (vEye > 0.5) totalEmissiveRadiance += vEye > 1.5 ? vec3(0.2, 0.7, 1.0) * 0.8 : vec3(1.0, 0.16, 0.03) * (1.2 + 2.2 * uNight);
        totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(1.7, 0.6, 0.5), clamp(vHot * 4.0, 0.0, 0.85));`,
      lamp: 1.6,
    });
    mat.stencilWrite = true; mat.stencilRef = 1; mat.stencilZPass = THREE.ReplaceStencilOp;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.renderOrder = -1; // after the buildings: hidden people must not count as drawn
    this.mesh.customDepthMaterial = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), { head: HEAD, vertex: '{ vec3 nn = vec3(0.0, 1.0, 0.0); human(transformed, nn); }' });

    // the same crowd again, flat, only where a wall is in the way
    const ghost = new THREE.ShaderMaterial({
      uniforms: {}, transparent: true, depthWrite: false, depthFunc: THREE.GreaterDepth,
      vertexShader: `${HEAD.replace('varying vec3 vCol; varying float vHot; varying float vEye; varying float vSelf;', '')} varying vec4 vC;
        void main(){ vec3 p = position, n = normal; human(p, n); float w = floor(iLegs.w / 100.0);
          vC = w < 0.5 ? vec4(1.0, 0.62, 0.12, 0.5) : w < 1.5 ? vec4(0.4, 0.95, 0.1, 0.55) : vec4(0.2, 0.6, 1.0, 0.65); 
          gl_Position = iAnim.z > 0.0 || iPos.y < -0.1 ? vec4(9.0, 9.0, 9.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: 'varying vec4 vC; void main(){ float s = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / 6.0)); gl_FragColor = vec4(vC.rgb, vC.a * mix(0.12, 1.0, s)); }', // striped, so it reads as a sign and not a stain
    });
    ghost.stencilWrite = true; ghost.stencilRef = 1; ghost.stencilFunc = THREE.NotEqualStencilFunc; ghost.stencilZPass = THREE.ReplaceStencilOp; ghost.stencilZFail = THREE.KeepStencilOp;
    this.ghost = new THREE.Mesh(g, ghost);
    this.ghost.frustumCulled = false; this.ghost.renderOrder = 5;

    const q = new THREE.InstancedBufferGeometry();
    q.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 1, 1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, -1, 0, -1], 3));
    q.setAttribute('iPos', this.a.iPos); q.setAttribute('iAnim', this.a.iAnim);
    this.blobs = new THREE.Mesh(q, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: 'attribute vec4 iPos; attribute vec4 iAnim; varying vec2 v; void main(){ v = position.xz; float s = iAnim.w * (iAnim.z > 0.3 ? 1.35 : 0.85); gl_Position = projectionMatrix * viewMatrix * vec4(iPos.x + position.x * s, 0.05, iPos.z + position.z * s, 1.0); }',
      fragmentShader: 'varying vec2 v; void main(){ float a = smoothstep(1.0, 0.25, length(v)) * 0.55; gl_FragColor = vec4(0.01, 0.005, 0.03, a); }',
    }));
    this.blobs.frustumCulled = false; this.blobs.renderOrder = 1;
  }

  reset(): void { this.dead.length = 0; this.seen.fill(0); }

  /** one person's colours and size, written to a row */
  private paint(to: Float32Array, o: number, kind: number, role: number, look: number): void {
    const pick = <T,>(l: T[], k: number): T => l[(look >> k) % l.length];
    let skin = pick(skins, 0), shirt = pick(shirts, 3), leg = pick(legs, 6), hair = pick(hairs, 8), kit = ((look >> 10) & 1) + (((look >> 11) & 3) === 0 ? 2 : 0), size = 0.94 + ((look >> 5) & 7) * 0.02;
    if (kind === Kind.Zom) {
      skin = pick(rot, 2); shirt = pick(rags, 4); leg = rags[(look >> 7) & 3]; hair = [0.07, 0.13, 0.03]; kit &= 1;
      if (role === ZRole.Runner) { shirt = [0.8, 0.04, 0.02]; size *= 0.98; }
      if (role === ZRole.Brute) { size = 1.75; kit |= 8; skin = [0.42, 0.72, 0.08]; shirt = [0.12, 0.03, 0.17]; leg = [0.05, 0.03, 0.08]; }
      if (role === ZRole.Screamer) { shirt = [0.75, 0.75, 0.7]; skin = [0.7, 0.85, 0.6]; hair = [0.8, 0.8, 0.75]; kit = 1; size = 1.1; }
      kit += 100;
    } else if (kind === Kind.Sol) {
      shirt = role === SRole.Flame ? [0.75, 0.2, 0.02] : role === SRole.Medic ? [0.85, 0.87, 0.9] : role === SRole.Police ? [0.05, 0.12, 0.42] : [0.03, 0.22, 0.62];
      leg = role === SRole.Medic ? [0.5, 0.05, 0.05] : [0.05, 0.08, 0.16]; kit = role === SRole.Flame ? 4 : 0; size = 1.08; kit += 200;
    }
    to.set(skin, o); to[o + 3] = Math.round(hair[0] * 255) / 256 + Math.round(hair[1] * 255) / 65536 + Math.round(hair[2] * 255) / 16777216;
    to.set(shirt, o + 4); to[o + 7] = 0; to.set(leg, o + 8); to[o + 11] = kit; to[o + 12] = size;
  }

  fallen(x: number, z: number, face: number, packed: number, push: number): void {
    const role = Math.floor(packed / 65536), kind = Math.floor((packed % 65536) / 4096), look = packed & 4095;
    if (this.dead.length >= DEAD) this.dead.shift();
    const row = new Float32Array(ROW);
    this.paint(row, 0, kind, role, look);
    this.dead.push({ x, z, f: push !== 0 ? push + Math.PI : face, t: 0, row });
  }

  /** pixels: how tall a person at the middle of the screen is; margin: metres past the screen edge to keep, for shadows */
  update(sim: Sim, k: number, dt: number, cam: THREE.Camera, pixels: number, grow: number, margin: number): void {
    const { iPos, iAnim, iSkin, iShirt, iLegs } = this.a;
    const P = iPos.array as Float32Array, A = iAnim.array as Float32Array, S = iSkin.array as Float32Array, T = iShirt.array as Float32Array, G = iLegs.array as Float32Array;
    const v = cam.matrixWorldInverse.elements, p = cam.projectionMatrix.elements, mx = margin * p[0], my = margin * p[5];
    const seen = (x: number, z: number): boolean => {
      const w = -(v[2] * x + v[6] + v[10] * z + v[14]);
      return w > -margin && Math.abs((v[0] * x + v[4] + v[8] * z + v[12]) * p[0]) < w + mx && Math.abs((v[1] * x + v[5] + v[9] * z + v[13]) * p[5]) < w + my;
    };
    const put = (o: number, row: Float32Array, r: number, sick: number, flash: number): void => {
      for (let c = 0; c < 4; c++) { S[o + c] = row[r + c]; T[o + c] = row[r + 4 + c]; G[o + c] = row[r + 8 + c]; }
      if (sick > 0) for (let c = 0; c < 3; c++) S[o + c] += (rot[0][c] - S[o + c]) * sick;
      T[o + 3] = flash;
    };
    let n = 0;
    for (let i = 0; i < sim.top; i++) {
      if (!sim.alive[i] || sim.inside[i]) continue;
      const what = sim.kind[i] * 8 + sim.role[i] + 1, fresh = this.seen[i] !== sim.uid[i];
      if (fresh) { this.seen[i] = sim.uid[i]; this.phase[i] = (sim.look[i] % 628) / 100; }
      if (fresh || this.was[i] !== what) { this.was[i] = what; this.paint(this.look, i * ROW, sim.kind[i], sim.role[i], sim.look[i]); }
      const x = sim.px[i] + (sim.x[i] - sim.px[i]) * k, z = sim.pz[i] + (sim.z[i] - sim.pz[i]) * k;
      const pose = sim.pose[i];
      this.phase[i] = (this.phase[i] + dt * (pose === 1 || pose === 2 ? 2 + sim.speed[i] * (pose === 2 ? 2.1 : 2.7) : pose === 3 ? 6 : 0.8)) % 6283;
      this.sx[i] = x; this.sz[i] = z;
      if (!seen(x, z)) continue;
      let df = sim.face[i] - sim.pface[i]; df -= Math.round(df / 6.2832) * 6.2832;
      const o = n * 4;
      put(o, this.look, i * ROW, sim.turning[i] > 0 ? 0.35 + 0.5 * Math.abs(Math.sin(this.phase[i] * 0.5)) : 0, sim.flash[i]);
      const rise = pose === 5 ? Math.min(1, Math.max(0, sim.busy[i] / 1.2)) : 0;
      P[o] = x; P[o + 1] = -rise * 2.2; P[o + 2] = z; P[o + 3] = sim.pface[i] + df * k;
      A[o] = this.phase[i]; A[o + 1] = pose; A[o + 2] = 0; A[o + 3] = this.look[i * ROW + 12] * 1.08 * grow;
      n++;
    }
    for (const d of this.dead) {
      d.t += dt;
      const slide = Math.min(1, d.t * 3) * 1.2, x = d.x - Math.sin(d.f) * slide * 0.5, z = d.z - Math.cos(d.f) * slide * 0.5;
      if (!seen(x, z)) continue;
      const o = n * 4;
      P[o] = x; P[o + 1] = d.t > 40 ? -(d.t - 40) * 0.1 : 0; P[o + 2] = z; P[o + 3] = d.f;
      A[o] = 0; A[o + 1] = 0; A[o + 2] = Math.max(0.01, Math.min(1, d.t / 0.45)); A[o + 3] = d.row[12];
      put(o, d.row, 0, 0, 0);
      n++;
    }
    while (this.dead.length && this.dead[0].t > 46) this.dead.shift();
    this.mesh.geometry = this.ghost.geometry = pixels < 40 ? this.far : this.near;
    this.near.instanceCount = this.far.instanceCount = (this.blobs.geometry as THREE.InstancedBufferGeometry).instanceCount = n;
    this.mesh.visible = this.ghost.visible = this.blobs.visible = n > 0;
    if (n) for (const at of [iPos, iAnim, iSkin, iShirt, iLegs]) { at.clearUpdateRanges(); at.addUpdateRange(0, n * 4); at.needsUpdate = true; }
  }
}
