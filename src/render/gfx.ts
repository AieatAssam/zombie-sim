import * as THREE from 'three';
import { HALF } from '../sim/world';

/** Values every material can read. One object, so a change shows everywhere. */
export const U = {
  uTime: { value: 0 },
  uNight: { value: 0 },
  uLamp: { value: 0 },
  uLight: { value: null as THREE.Texture | null },
  uDecal: { value: null as THREE.Texture | null },
  uState: { value: null as THREE.Texture | null },
  uStates: { value: 1 },
  /** x, y, z, radius of the spot that buildings must not hide */
  uClear: { value: new THREE.Vector4(0, 0, 0, 0) },
  uSun: { value: new THREE.Vector3(0.5, 0.8, 0.3) },
};
export const SPAN = HALF * 2;

type Hooks = { head?: string; normal?: string; vertex?: string; fragHead?: string; color?: string; glow?: string; uniforms?: Record<string, THREE.IUniform>; lamp?: number };

/**
 * Three's Lambert shading, plus our own touches: a top-down light map that carries every
 * street lamp, fire and muzzle flash at the price of one texture read.
 */
export function patch<T extends THREE.Material>(mat: T, h: Hooks): T {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U, h.uniforms ?? {});
    const depth = !s.fragmentShader.includes('#include <emissivemap_fragment>');
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime; uniform float uNight; uniform sampler2D uState; uniform float uStates;\nvarying vec3 vWorld;\n${h.head ?? ''}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${depth ? '' : h.normal ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${h.vertex ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 w = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          w = instanceMatrix * w;
        #endif
        vWorld = (modelMatrix * w).xyz; }`);
    if (depth) return;
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform float uNight; uniform float uLamp; uniform sampler2D uLight; uniform sampler2D uDecal; uniform sampler2D uState; uniform float uStates; uniform vec4 uClear;
        varying vec3 vWorld;
        float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
        ${h.fragHead ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${h.color ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { vec3 lm = texture2D(uLight, vec2(vWorld.x / ${SPAN.toFixed(1)} + 0.5, 0.5 - vWorld.z / ${SPAN.toFixed(1)})).rgb;
          lm /= 1.0 + 0.45 * max(0.0, max(lm.r, max(lm.g, lm.b)) - 0.8); // ten fires are not ten times as bright
          totalEmissiveRadiance += diffuseColor.rgb * lm * ${(h.lamp ?? 2.7).toFixed(2)} * exp(-max(vWorld.y, 0.0) * 0.13); }
        ${h.glow ?? ''}`);
  };
  const key = JSON.stringify([h.head, h.normal, h.vertex, h.fragHead, h.color, h.glow, h.lamp]);
  mat.customProgramCacheKey = () => key;
  return mat;
}

/** Collects coloured boxes and prisms into one mesh. */
export class Builder {
  pos: number[] = []; nor: number[] = []; col: number[] = []; ext: number[] = [];
  private c = new THREE.Color();
  constructor(private extSize = 0) {}

  color(hex: number | string, shade = 1): [number, number, number] { this.c.set(hex); return [this.c.r * shade, this.c.g * shade, this.c.b * shade]; }

  quad(a: number[], b: number[], c: number[], d: number[], col: [number, number, number], ext: (corner: number) => number[] = () => []): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const P = [a, b, c, a, c, d], K = [0, 1, 2, 0, 2, 3];
    for (let i = 0; i < 6; i++) {
      this.pos.push(P[i][0], P[i][1], P[i][2]); this.nor.push(nx, ny, nz); this.col.push(col[0], col[1], col[2]);
      if (this.extSize) this.ext.push(...ext(K[i]));
    }
  }
  tri(a: number[], b: number[], c: number[], col: [number, number, number], ext: number[] = []): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (const p of [a, b, c]) { this.pos.push(p[0], p[1], p[2]); this.nor.push(nx, ny, nz); this.col.push(col[0], col[1], col[2]); if (this.extSize) this.ext.push(...ext); }
  }
  /** box from centre-bottom; taper shrinks the top */
  box(x: number, y: number, z: number, w: number, h: number, d: number, col: [number, number, number], ext: number[] = [], taper = 1, bottom = false): void {
    const a = w / 2, b = d / 2, A = a * taper, B = b * taper, t = y + h;
    const e = (): number[] => ext;
    this.quad([x - a, y, z + b], [x + a, y, z + b], [x + A, t, z + B], [x - A, t, z + B], col, e);
    this.quad([x + a, y, z - b], [x - a, y, z - b], [x - A, t, z - B], [x + A, t, z - B], col, e);
    this.quad([x + a, y, z + b], [x + a, y, z - b], [x + A, t, z - B], [x + A, t, z + B], col, e);
    this.quad([x - a, y, z - b], [x - a, y, z + b], [x - A, t, z + B], [x - A, t, z - B], col, e);
    this.quad([x - A, t, z + B], [x + A, t, z + B], [x + A, t, z - B], [x - A, t, z - B], col, e);
    if (bottom) this.quad([x - a, y, z - b], [x + a, y, z - b], [x + a, y, z + b], [x - a, y, z + b], col, e);
  }
  /** add another geometry, moved and coloured */
  add(g: THREE.BufferGeometry, col: [number, number, number], ext: number[] = []): void {
    const n = g.index ? g.toNonIndexed() : g;
    n.computeVertexNormals();
    this.pos.push(...(n.attributes.position.array as Float32Array)); this.nor.push(...(n.attributes.normal.array as Float32Array));
    for (let i = 0; i < n.attributes.position.count; i++) { this.col.push(...col); if (this.extSize) this.ext.push(...ext); }
  }
  /** the same mesh with shared corners, a third fewer to work out; only for meshes made purely of quads */
  indexed(): THREE.BufferGeometry {
    const g = this.geometry(), n = this.pos.length / 18, index: number[] = [];
    for (const [k, a] of Object.entries(g.attributes)) {
      const w = a.itemSize, from = a.array, to = new Float32Array(n * 4 * w);
      for (let q = 0; q < n; q++) [0, 1, 2, 5].forEach((c, i) => { for (let j = 0; j < w; j++) to[(q * 4 + i) * w + j] = from[(q * 6 + c) * w + j]; });
      g.setAttribute(k, new THREE.BufferAttribute(to, w));
    }
    for (let q = 0; q < n; q++) index.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3);
    g.setIndex(index);
    return g;
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.extSize) g.setAttribute('ext', new THREE.Float32BufferAttribute(this.ext, this.extSize));
    return g;
  }
}
