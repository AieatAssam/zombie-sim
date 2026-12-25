import * as THREE from 'three';
import { Builder, patch } from './gfx';

const mat = (): THREE.MeshLambertMaterial => patch(new THREE.MeshLambertMaterial({ vertexColors: true }), { glow: 'totalEmissiveRadiance += vColor.rgb * 0.12;' });

export function helicopter(body: string, stripe: string): THREE.Group {
  const g = new THREE.Group(), b = new Builder();
  const c = b.color(body), k = b.color('#10151c'), s = b.color(stripe);
  b.box(0, 0.7, 0.4, 2.4, 2.2, 5, c, [], 0.82, true); b.box(0, 1.2, 3.1, 2, 1.3, 1.4, k, [], 0.7, true); b.box(0, 1.0, 0.4, 2.45, 0.5, 5.05, s, [], 1);
  b.box(0, 1.9, -4.4, 0.7, 0.7, 5.6, c, [], 1, true); b.box(0, 2, -7, 0.25, 2.1, 1.2, s, [], 0.7, true); b.box(0, 2.9, 0, 0.7, 0.7, 1.2, k);
  for (const x of [-1.2, 1.2]) { b.box(x, 0, 0.4, 0.18, 0.18, 4.6, k, [], 1, true); for (const z of [-1, 1.8]) b.box(x * 0.9, 0.1, z, 0.14, 0.8, 0.14, k); }
  const m = new THREE.Mesh(b.geometry(), mat()); m.castShadow = true; g.add(m);
  const r = new Builder(); r.box(0, 0, 0, 0.35, 0.07, 12, k, [], 1, true); r.box(0, 0, 0, 12, 0.07, 0.35, k, [], 1, true);
  const rotor = new THREE.Mesh(r.geometry(), mat()); rotor.position.y = 3.65; rotor.name = 'rotor'; g.add(rotor);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(6, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#cfd8e6', transparent: true, opacity: 0.05, depthWrite: false })); disc.position.y = 3.7; g.add(disc);
  return g;
}

export function jet(): THREE.Group {
  const g = new THREE.Group(), b = new Builder(), c = b.color('#59636f'), k = b.color('#1a2028');
  b.box(0, 0, 0, 1.3, 1.2, 9, c, [], 0.7, true); b.box(0, 0.2, 5.2, 0.7, 0.6, 2.4, k, [], 0.4, true);
  b.quad([-6, 0.4, -2.6], [0, 0.4, -2.6], [0, 0.4, 2.8], [-1, 0.4, 2.6], c); b.quad([0, 0.4, -2.6], [6, 0.4, -2.6], [1, 0.4, 2.6], [0, 0.4, 2.8], c);
  for (const x of [-0.6, 0.6]) b.box(x, 0.6, -3.7, 0.16, 1.9, 1.5, c, [], 0.6);
  const m = new THREE.Mesh(b.geometry(), mat()); m.castShadow = true; (m.material as THREE.Material).side = THREE.DoubleSide; g.add(m);
  return g;
}

/** one two-metre piece of street barricade, lying along x */
export function barrier(): THREE.BufferGeometry {
  const b = new Builder(), con = b.color('#b9b4aa'), sand = b.color('#a88a5c'), steel = b.color('#39424c');
  b.box(0, 0, 0, 2.02, 0.4, 1.1, con, [], 0.95); b.box(0, 0.4, 0, 1.98, 0.95, 0.5, con, [], 0.86);
  for (let k = 0; k < 4; k++) b.box(-0.74 + k * 0.5, 0.72, 0.24, 0.25, 0.42, 0.06, b.color(k % 2 ? '#15161b' : '#ffb800'), [], 1, true);
  for (let k = 0; k < 4; k++) b.box(-0.74 + k * 0.5, 0.72, -0.24, 0.25, 0.42, 0.06, b.color(k % 2 ? '#15161b' : '#ffb800'), [], 1, true);
  b.box(-0.45, 0, -0.85, 0.95, 0.34, 0.5, sand, [], 0.85); b.box(0.5, 0, -0.85, 0.95, 0.34, 0.5, sand, [], 0.85); b.box(0, 0.33, -0.83, 0.95, 0.32, 0.48, sand, [], 0.85);
  b.box(-0.9, 1.3, 0, 0.1, 0.9, 0.1, steel); b.box(0.9, 1.3, 0, 0.1, 0.9, 0.1, steel); b.box(0, 1.65, 0, 1.9, 0.05, 0.05, steel, [], 1, true); b.box(0, 2.0, 0, 1.9, 0.05, 0.05, steel, [], 1, true);
  return b.geometry();
}

export function sirenPost(): THREE.Mesh {
  const b = new Builder(), k = b.color('#22262e'), o = b.color('#ff5a1f');
  for (const a of [0, 2.1, 4.2]) b.box(Math.sin(a) * 0.6, 0, Math.cos(a) * 0.6, 0.16, 1.6, 0.16, k, [], 0.6);
  b.box(0, 1.4, 0, 0.3, 1.6, 0.3, k); for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) b.box(x * 0.6, 2.7, z * 0.6, 0.75, 0.75, 0.75, o, [], 0.8, true);
  const m = new THREE.Mesh(b.geometry(), mat()); m.castShadow = true; return m;
}
export const propMaterial = mat;
