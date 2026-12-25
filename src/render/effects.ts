import * as THREE from 'three';
import { SPAN, U, patch, Builder } from './gfx';

const quad = (): number[] => [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0];

/** One draw of instanced quads fed from plain arrays, rebuilt each frame. */
class Batch {
  n = 0;
  readonly geo = new THREE.InstancedBufferGeometry();
  readonly mesh: THREE.Mesh;
  private at: THREE.InstancedBufferAttribute[] = [];
  private raw: Float32Array[] = [];
  constructor(readonly cap: number, names: string[], mat: THREE.Material) {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(quad(), 3));
    for (const n of names) { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); a.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(n, a); this.at.push(a); this.raw.push(a.array as Float32Array); }
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
  }
  put(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i = 0, j = 0, k = 0, l = 0): void {
    if (this.n >= this.cap) return;
    const o = this.n++ * 4, [A, B, E] = this.raw;
    A[o] = a; A[o + 1] = b; A[o + 2] = c; A[o + 3] = d; B[o] = e; B[o + 1] = f; B[o + 2] = g; B[o + 3] = h;
    if (E) { E[o] = i; E[o + 1] = j; E[o + 2] = k; E[o + 3] = l; }
  }
  /** an empty upload range means the whole buffer to WebGL, so nothing is sent when there is nothing to draw */
  flush(): void { this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0; if (this.n) for (const a of this.at) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * 4); a.needsUpdate = true; } this.n = 0; }
}

const FLAT = `attribute vec4 a; attribute vec4 b; varying vec2 v; varying vec4 c;
  void main(){ v = position.xy; c = b; gl_Position = vec4((a.x + position.x * a.z) / ${(SPAN / 2).toFixed(1)}, -(a.y + position.y * a.w) / ${(SPAN / 2).toFixed(1)}, 0.0, 1.0); }`;

const LIGHTS = 900;
/** Lights and stains, both drawn from above into textures the whole city reads. */
export class Maps {
  readonly light = new THREE.WebGLRenderTarget(256, 256, { type: THREE.HalfFloatType, depthBuffer: false });
  readonly decal: THREE.WebGLRenderTarget;
  private lights: Batch;
  private stains: Batch;
  private cam = new THREE.Camera();
  private ls = new THREE.Scene();
  private ds = new THREE.Scene();
  private fresh = true;
  lamps: { x: number; z: number; on: number }[] = [];

  constructor(size: number) {
    this.decal = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
    this.lights = new Batch(LIGHTS, ['a', 'b'], new THREE.ShaderMaterial({ vertexShader: FLAT, fragmentShader: 'varying vec2 v; varying vec4 c; void main(){ float d = max(0.0, 1.0 - dot(v, v)); gl_FragColor = vec4(c.rgb * d * d, 1.0); }', blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide }));
    this.stains = new Batch(300, ['a', 'b'], new THREE.ShaderMaterial({
      vertexShader: FLAT, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      fragmentShader: `varying vec2 v; varying vec4 c; float h(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
        float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){ float r = length(v), k = n(v*3.0 + c.a*91.0 + c.r*7.0)*0.7 + n(v*8.0 + c.a*37.0)*0.3; float a = smoothstep(0.95, 0.35, r + (k - 0.4) * 0.9) * c.a; gl_FragColor = vec4(c.rgb * a, a); }`,
    }));
    this.ls.add(this.lights.mesh); this.ds.add(this.stains.mesh);
    U.uLight.value = this.light.texture; U.uDecal.value = this.decal.texture;
  }
  glow(x: number, z: number, r: number, cr: number, cg: number, cb: number): void { if (this.lights.n < LIGHTS - this.lamps.length) this.lights.put(x, z, r, r, cr, cg, cb, 1); } // the street lamps keep their places
  stain(x: number, z: number, r: number, cr: number, cg: number, cb: number, a: number): void { this.stains.put(x, z, r, r, cr, cg, cb, a); }
  reset(): void { this.fresh = true; this.stains.n = this.lights.n = 0; }
  render(r: THREE.WebGLRenderer): void {
    const lamp = U.uLamp.value;
    if (lamp > 0.01) for (const l of this.lamps) if (l.on > 0) this.lights.put(l.x, l.z, 11, 11, 1.0 * lamp * l.on, 0.56 * lamp * l.on, 0.2 * lamp * l.on, 1);
    this.lights.flush();
    const old = r.getRenderTarget(), auto = r.autoClear;
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(this.light); r.autoClear = true; r.render(this.ls, this.cam);
    r.autoClear = false; r.setRenderTarget(this.decal);
    if (this.fresh) { r.clear(); this.fresh = false; }
    if (this.stains.n) { this.stains.flush(); r.render(this.ds, this.cam); }
    r.autoClear = auto; r.setRenderTarget(old);
  }
}

const P = 14;
/** Smoke, sparks, fire, blood: soft sprites that can glow or cover, in a single draw. */
export class Particles {
  readonly mesh: THREE.Mesh;
  private batch: Batch;
  private d: Float32Array;
  private n = 0;
  constructor(readonly cap: number) {
    this.d = new Float32Array(cap * P); this.g = new Float32Array(cap); this.seed = new Float32Array(cap);
    this.batch = new Batch(cap, ['a', 'b', 'e'], new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime, uNight: U.uNight, uLight: U.uLight }, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      vertexShader: `attribute vec4 a; attribute vec4 b; attribute vec4 e; varying vec2 v; varying vec4 c; varying vec2 k; varying vec3 lit; varying float s; uniform sampler2D uLight; uniform float uNight;
        void main(){ v = position.xy; c = b; k = e.xy; s = e.w; vec4 p = viewMatrix * vec4(a.xyz, 1.0); p.xy += position.xy * a.w; float co = cos(e.z), si = sin(e.z); v = mat2(co, si, -si, co) * v; 
          p.xyz *= 1.0 - min(0.6, a.w * 1.2 / length(p.xyz)); // nearer, but the same size on screen: walls and ground no longer slice it
          gl_Position = projectionMatrix * p;
          vec3 lm = texture2D(uLight, vec2(a.x / 240.0 + 0.5, 0.5 - a.z / 240.0)).rgb; lm /= 1.0 + max(lm.r, max(lm.g, lm.b));
          float up = 0.5 + 0.5 * position.y; // the sky lights the top, the street lights the underside
          lit = mix(vec3(1.0, 0.8, 0.66), vec3(0.16, 0.2, 0.34), uNight) * (0.45 + 0.75 * up) + lm * (1.0 - 0.75 * up) * 0.9 * exp(-a.y * 0.1); }`,
      fragmentShader: `varying vec2 v; varying vec4 c; varying vec2 k; varying vec3 lit; varying float s; float h(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
        float n(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y); }
        void main(){ float d = 1.0 - length(v); if (d <= 0.0) discard; float t = k.y > 0.5 ? d * d : smoothstep(0.0, 0.75, d + (n(v * 2.6 + k.x + c.r * 13.0 + s) - 0.5) * 0.9 * step(0.02, c.a)); float a = t * c.a;
          vec3 col = k.x > 0.5 ? c.rgb : c.rgb * lit; gl_FragColor = vec4(col * a, k.x > 0.5 ? a * 0.25 : a); }`,
    }));
    this.mesh = this.batch.mesh; this.mesh.renderOrder = 8;
  }
  /** glow: lights itself; spark: small hot dot */
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, grow: number, life: number, r: number, g: number, b: number, alpha: number, glow = 0, grav = 0): void {
    // when full, the new replaces something old: a strike must never be missing its fire
    const i = this.n < this.cap ? this.n++ : (this.next = (this.next + 1) % this.cap), d = this.d, o = i * P;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz; d[o + 6] = size; d[o + 7] = grow; d[o + 8] = d[o + 9] = life; d[o + 10] = r; d[o + 11] = g; d[o + 12] = b; d[o + 13] = glow ? -alpha : alpha;
    this.g[i] = grav; this.seed[i] = Math.random() * 40;
  }
  private g: Float32Array;
  private seed: Float32Array;
  private next = 0;
  reset(): void { this.n = 0; }
  update(dt: number): void {
    const d = this.d;
    for (let i = 0; i < this.n; i++) {
      const o = i * P;
      d[o + 8] -= dt;
      if (d[o + 8] <= 0) { this.n--; d.copyWithin(o, this.n * P, this.n * P + P); this.g[i] = this.g[this.n]; this.seed[i] = this.seed[this.n]; i--; continue; }
      const drag = Math.exp(-dt * (this.g[i] > 0 ? 0.4 : 1.4));
      d[o + 3] *= drag; d[o + 5] *= drag; d[o + 4] = d[o + 4] * drag - this.g[i] * dt;
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
      if (d[o + 1] < 0.08) { d[o + 1] = 0.08; d[o + 3] *= 0.6; d[o + 5] *= 0.6; d[o + 4] = Math.abs(d[o + 4]) * 0.25; }
      d[o + 6] += d[o + 7] * dt;
      const t = d[o + 8] / d[o + 9], glow = d[o + 13] < 0 ? 1 : 0, al = Math.abs(d[o + 13]) * Math.min(1, t * (glow ? 2.2 : 1.7)) * Math.min(1, (1 - t) * 14 + 0.25);
      this.batch.put(d[o], d[o + 1], d[o + 2], d[o + 6], d[o + 10], d[o + 11], d[o + 12], al, glow, glow && d[o + 6] < 0.45 ? 1 : 0, this.seed[i] + t * 0.6, this.seed[i]);
    }
    this.batch.flush();
  }
}

/** Bullet trails and searchlight-like streaks. */
export class Beams {
  readonly mesh: THREE.Mesh;
  private batch: Batch;
  private list: number[][] = [];
  constructor() {
    this.batch = new Batch(260, ['a', 'b', 'e'], new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec4 a; attribute vec4 b; attribute vec4 e; varying vec2 v; varying vec4 c;
        void main(){ v = position.xy; c = e; vec4 p = viewMatrix * vec4(a.xyz, 1.0), q = viewMatrix * vec4(b.xyz, 1.0); vec2 d = normalize(q.xy - p.xy + 1e-5); vec4 m = mix(p, q, position.x * 0.5 + 0.5); m.xy += vec2(-d.y, d.x) * position.y * a.w; gl_Position = projectionMatrix * m; }`,
      fragmentShader: 'varying vec2 v; varying vec4 c; void main(){ float t = (1.0 - v.y * v.y); gl_FragColor = vec4(c.rgb * c.a * t * (0.35 + 0.65 * (v.x * 0.5 + 0.5)), 1.0); }',
    }));
    this.mesh = this.batch.mesh; this.mesh.renderOrder = 9;
  }
  add(x: number, y: number, z: number, X: number, Y: number, Z: number, w: number, r: number, g: number, b: number, life: number): void { if (this.list.length < 260) this.list.push([x, y, z, X, Y, Z, w, r, g, b, life, life]); }
  reset(): void { this.list.length = 0; }
  update(dt: number): void {
    for (const l of this.list) { l[10] -= dt; if (l[10] > 0) this.batch.put(l[0], l[1], l[2], l[6], l[3], l[4], l[5], 0, l[7], l[8], l[9], l[10] / l[11]); }
    if (this.list.some((l) => l[10] <= 0)) this.list = this.list.filter((l) => l[10] > 0);
    this.batch.flush();
  }
}

/** Rings, discs and dashes lying on the ground: orders, ranges, alarms. */
export class Marks {
  readonly mesh: THREE.Mesh;
  private batch: Batch;
  private fades: number[][] = [];
  constructor() {
    this.batch = new Batch(160, ['a', 'b'], new THREE.ShaderMaterial({
      uniforms: { uTime: U.uTime }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: 'attribute vec4 a; attribute vec4 b; varying vec2 v; varying vec4 c; varying vec2 k; void main(){ v = position.xy; c = b; k = a.zw; float r = a.z + 0.6; v *= r; gl_Position = projectionMatrix * viewMatrix * vec4(a.x + position.x * r, 0.14, a.y - position.y * r, 1.0); }',
      // style: 0 ring, 1 turning dashes, 2 filled disc and ring, 3 thin alarm ring
      fragmentShader: `varying vec2 v; varying vec4 c; varying vec2 k; uniform float uTime; void main(){ float r = length(v), w = k.y > 2.5 ? 0.22 : clamp(k.x * 0.07, 0.16, 0.42); float e = fwidth(r); float ring = smoothstep(w + e, w, abs(r - k.x));
        if (k.y > 0.5 && k.y < 1.5) ring *= step(0.4, fract((atan(v.y, v.x) / 6.2832) * max(8.0, floor(k.x * 2.2)) + uTime * 0.6));
        float a = ring; if (k.y > 1.5 && k.y < 2.5) a = max(a, step(r, k.x) * (0.16 + 0.1 * step(0.5, fract((v.x + v.y) * 0.45))));
        gl_FragColor = vec4(c.rgb, a * c.a); }`,
    }));
    this.mesh = this.batch.mesh; this.mesh.renderOrder = 6;
  }
  put(x: number, z: number, r: number, style: number, cr: number, cg: number, cb: number, a = 1): void { this.batch.put(x, z, r, style, cr, cg, cb, a); }
  pulse(x: number, z: number, r: number, cr: number, cg: number, cb: number, life: number): void { this.fades.push([x, z, r, cr, cg, cb, life, life]); }
  reset(): void { this.fades.length = 0; }
  update(dt: number): void {
    for (const f of this.fades) { f[6] -= dt; const t = f[6] / f[7]; if (t > 0) this.put(f[0], f[1], f[2] * (1 - t * t), 3, f[3], f[4], f[5], t); }
    if (this.fades.some((f) => f[6] <= 0)) this.fades = this.fades.filter((f) => f[6] > 0);
    this.batch.flush();
  }
}

/** Broken masonry, glass and worse. */
export class Debris {
  readonly mesh: THREE.InstancedMesh;
  private b: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; s: number; t: number; rest: boolean; long: number }[] = [];
  private at = 0;
  private moving = false;
  /** true for the one frame in which the last piece came to rest */
  settled = false;
  private o = new THREE.Object3D();
  private c = new THREE.Color();
  constructor(readonly cap = 420) {
    const g = new Builder(); g.box(0, -0.5, 0, 1, 1, 1, [1, 1, 1], [], 0.8, true);
    this.mesh = new THREE.InstancedMesh(g.geometry(), patch(new THREE.MeshLambertMaterial(), {}), cap);
    this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.count = 0;
    this.mesh.setColorAt(0, this.c);
  }
  throw(x: number, y: number, z: number, speed: number, size: number, color: string | number, up = 1, long = 1): void {
    const i = this.at++ % this.cap, a = Math.random() * 6.28, h = Math.random() * speed;
    this.b[i] = { p: new THREE.Vector3(x, y, z), v: new THREE.Vector3(Math.cos(a) * h, (0.4 + Math.random()) * speed * 0.7 * up, Math.sin(a) * h), r: new THREE.Euler(a, a * 3, a * 2), s: size * (0.5 + Math.random()), t: 0, rest: false, long };
    this.mesh.setColorAt(i, this.c.set(color).multiplyScalar(0.7 + Math.random() * 0.5));
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.mesh.count = Math.max(this.mesh.count, i + 1);
  }
  reset(): void { this.b.length = 0; this.at = 0; this.mesh.count = 0; }
  update(dt: number): void {
    let moved = false;
    this.b.forEach((d, i) => {
      if (d.rest) return;
      moved = true;
      d.t += dt; d.v.y -= 22 * dt; d.p.addScaledVector(d.v, dt); d.r.x += d.v.z * dt; d.r.z -= d.v.x * dt;
      if (d.p.y < d.s * 0.3) { d.p.y = d.s * 0.3; d.v.multiplyScalar(0.5); d.v.y = Math.abs(d.v.y) * 0.5; if (d.v.length() < 0.6 || d.t > 6) d.rest = true; }
      this.o.position.copy(d.p); this.o.rotation.copy(d.r); this.o.scale.set(d.s * d.long, d.s, d.s); this.o.updateMatrix(); this.mesh.setMatrixAt(i, this.o.matrix);
    });
    this.settled = this.moving && !moved; this.moving = moved;
    if (moved) this.mesh.instanceMatrix.needsUpdate = true;
  }
}
