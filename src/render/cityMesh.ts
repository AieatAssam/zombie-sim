import * as THREE from 'three';
import { Builder, patch, U } from './gfx';
import { C, G, HALF, N, riverX, type Building, type City } from '../sim/world';

const lambert = (o: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial(o);

// ---------- ground ----------

const PAINT: Record<number, string> = { [G.Paved]: '#6b6a70', [G.Road]: '#34373f', [G.Walk]: '#807c78', [G.Grass]: '#4c7038', [G.Water]: '#5b5d55', [G.Bridge]: '#3b3e46', [G.Yard]: '#587a3c' };

function paintGround(city: City, size: number): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d')!;
  const s = size / (HALF * 2);
  g.scale(s, s); g.translate(HALF, HALF); // now in metres
  const at = (x: number, z: number): number => (x < 0 || z < 0 || x >= N || z >= N ? G.Paved : city.ground[z * N + x]);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) { g.fillStyle = PAINT[at(x, z)]; g.fillRect(x * C - HALF - 0.03, z * C - HALF - 0.03, C + 0.06, C + 0.06); }
  // slabs on the pavement, tiles in the squares
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const k = at(x, z), px = x * C - HALF, pz = z * C - HALF;
    if (k === G.Walk) { g.strokeStyle = 'rgba(30,28,34,.22)'; g.lineWidth = 0.06; g.strokeRect(px, pz, 1, 1); g.strokeRect(px + 1, pz + 1, 1, 1); }
    if (k === G.Paved) { g.fillStyle = (x + z) % 2 ? 'rgba(255,244,225,.05)' : 'rgba(10,10,25,.08)'; g.fillRect(px, pz, C, C); }
    if (k !== G.Road && k !== G.Bridge) {
      // kerb wherever a street begins
      g.fillStyle = '#b9b3a8';
      if (at(x + 1, z) === G.Road && k !== G.Grass) g.fillRect(px + C - 0.22, pz, 0.22, C);
      if (at(x - 1, z) === G.Road && k !== G.Grass) g.fillRect(px, pz, 0.22, C);
      if (at(x, z + 1) === G.Road && k !== G.Grass) g.fillRect(px, pz + C - 0.22, C, 0.22);
      if (at(x, z - 1) === G.Road && k !== G.Grass) g.fillRect(px, pz, C, 0.22);
    }
  }
  const mid = (r: { at: number; w: number }): number => (r.at + r.w / 2) * C - HALF;
  const isRoad = (x: number, z: number): boolean => { const k = at(Math.floor((x + HALF) / C), Math.floor((z + HALF) / C)); return k === G.Road || k === G.Bridge; };
  const cross = (v: number, roads: { at: number; w: number }[], pad: number): boolean => roads.some((r) => Math.abs(v - mid(r)) < r.w * C * 0.5 + pad);
  for (const [roads, others, vertical] of [[city.roadsX, city.roadsZ, true], [city.roadsZ, city.roadsX, false]] as const) {
    for (const r of roads) {
      const m = mid(r), w = r.w * C;
      for (let a = -HALF + 7; a < HALF - 7; a += 4.5) {
        if (cross(a + 1, others, 3.2)) continue;
        const [x, z] = vertical ? [m, a] : [a, m];
        if (!isRoad(x, z)) continue;
        g.fillStyle = r.w >= 6 ? '#e3b03a' : '#d8d6cf';
        if (vertical) { g.fillRect(m - 0.1, a, 0.2, 2.2); if (r.w >= 6) g.fillRect(m + 0.3, a, 0.2, 2.2); } else { g.fillRect(a, m - 0.1, 2.2, 0.2); if (r.w >= 6) g.fillRect(a, m + 0.3, 2.2, 0.2); }
      }
      // zebra crossings at each junction
      for (const o of others) for (const side of [-1, 1]) {
        const a = mid(o) + side * (o.w * C * 0.5 + 1.5);
        if (Math.abs(a) > HALF - 8) continue;
        const [x, z] = vertical ? [m, a] : [a, m];
        if (!isRoad(x, z)) continue;
        g.fillStyle = 'rgba(226,224,216,.88)';
        for (let k = -w / 2 + 0.6; k < w / 2 - 0.5; k += 1.15) if (vertical) g.fillRect(m + k, a - 0.95, 0.62, 1.9); else g.fillRect(a - 0.95, m + k, 1.9, 0.62);
      }
    }
  }
  // paths through the parks
  for (const p of city.props) if (p.kind === 'bench') { g.fillStyle = '#a08a68'; g.beginPath(); g.arc(p.x, p.z, 1.6, 0, 7); g.fill(); }
  for (const p of city.props) if (p.kind === 'fountain') {
    for (let r = 13; r > 3; r -= 2) { g.strokeStyle = r % 4 === 1 ? 'rgba(226,205,170,.28)' : 'rgba(20,18,30,.25)'; g.lineWidth = 0.7; g.beginPath(); g.arc(p.x, p.z, r * 0.8, 0, 7); g.stroke(); }
  }
  for (const b of city.buildings) {
    // dark seam where walls meet the ground, and a path to the door
    g.fillStyle = 'rgba(12,10,20,.42)'; g.fillRect(b.x - b.w / 2 - 0.55, b.z - b.d / 2 - 0.55, b.w + 1.1, b.d + 1.1);
    g.fillStyle = b.kind === 'house' ? '#9a8f80' : '#8d8880'; g.fillRect(b.doorX - 0.9, b.doorZ - 0.9, 1.8, 1.8);
    if (b.kind === 'hospital' || b.kind === 'police') {
      for (let k = -b.w / 2 + 1; k < b.w / 2; k += 2.6) { g.fillStyle = 'rgba(235,235,225,.6)'; g.fillRect(b.x + k, b.z + b.d / 2 + 1, 0.14, 3); }
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function groundMesh(city: City, size: number): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(HALF * 2, HALF * 2).rotateX(-Math.PI / 2);
  const r = city.river;
  const bridges = city.bridges.map((b) => new THREE.Vector2(b.at * C - HALF, (b.at + b.w) * C - HALF));
  const mat = patch(lambert({ map: paintGround(city, size) }), {
    uniforms: { uRiver: { value: new THREE.Vector4(r.x, r.amp, r.freq, r.phase) }, uHalf: { value: r.half }, uBridge: { value: bridges } },
    fragHead: 'uniform vec4 uRiver; uniform float uHalf; uniform vec2 uBridge[3];',
    color: `
      if (abs(vWorld.x - uRiver.x - sin(vWorld.z * uRiver.z + uRiver.w) * uRiver.y) < uHalf) {
        bool over = false; for (int i = 0; i < 3; i++) if (vWorld.z > uBridge[i].x && vWorld.z < uBridge[i].y) over = true;
        if (!over) discard;
      }
      float gr = vnoise(vWorld.xz * 7.0) * 0.5 + vnoise(vWorld.xz * 0.35) * 0.9 + vnoise(vWorld.xz * 23.0) * 0.35;
      diffuseColor.rgb *= 0.62 + gr * 0.44;
      vec4 dc = texture2D(uDecal, vec2(vWorld.x / 240.0 + 0.5, 0.5 - vWorld.z / 240.0));
      diffuseColor.rgb = diffuseColor.rgb * (1.0 - dc.a) + dc.rgb;`,
  });
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

function banks(city: City): THREE.Mesh {
  const b = new Builder();
  const wall = b.color('#77706a'), cap = b.color('#a69c8f'), rail = b.color('#c4553a'), beam = b.color('#8d8578');
  const over = (z: number): boolean => city.bridges.some((r) => z > r.at * C - HALF - 0.4 && z < (r.at + r.w) * C - HALF + 0.4);
  const h = city.river.half;
  for (let z = -HALF; z < HALF; z += 2) {
    const x0 = riverX(city, z), x1 = riverX(city, z + 2);
    for (const s of [-1, 1]) {
      const a = [x0 + s * h, 0, z], c = [x1 + s * h, 0, z + 2];
      const lo = -4;
      if (s < 0) b.quad([a[0], lo, a[2]], [c[0], lo, c[2]], c, a, wall); else b.quad([c[0], lo, c[2]], [a[0], lo, a[2]], a, c, wall);
      b.quad([c[0], lo, c[2]], [a[0], lo, a[2]], a, c, wall);
      if (!over(z + 1)) b.box((a[0] + c[0]) / 2 + s * 0.25, 0, z + 1, 0.5, 0.55, 2.05, cap);
    }
  }
  for (const r of city.bridges) {
    const z0 = r.at * C - HALF, z1 = (r.at + r.w) * C - HALF, x = riverX(city, (z0 + z1) / 2), w = h * 2 + 4;
    for (const z of [z0 + 0.2, z1 - 0.2]) {
      b.box(x, -0.6, z, w, 0.6, 0.5, beam);
      b.box(x, 0.95, z, w, 0.2, 0.28, rail);
      for (let k = -w / 2 + 0.4; k <= w / 2; k += 2.1) b.box(x + k, 0, z, 0.24, 1, 0.24, rail);
      for (const k of [-w / 2, w / 2]) b.box(x + k, 0, z, 1, 2.3, 1, cap, [], 0.8);
    }
    for (const k of [-3.2, 3.2]) b.box(x + k, -4, (z0 + z1) / 2, 1.1, 3.6, z1 - z0, beam);
  }
  // the edge of the island
  const e = HALF;
  for (const [ax, az, bx, bz] of [[-e, e, e, e], [e, e, e, -e], [e, -e, -e, -e], [-e, -e, -e, e]]) b.quad([ax, -4, az], [bx, -4, bz], [bx, 0, bz], [ax, 0, az], wall);
  for (let k = -e; k < e; k += 6) for (const [x, z] of [[k + 3, e - 0.4], [k + 3, -e + 0.4]]) if (Math.abs(x - riverX(city, z)) > h + 2) b.box(x, 0, z, 5.4, 0.7, 0.5, cap);
  for (let k = -e; k < e; k += 6) for (const x of [e - 0.4, -e + 0.4]) b.box(x, 0, k + 3, 0.5, 0.7, 5.4, cap);
  const m = new THREE.Mesh(b.geometry(), patch(lambert({ vertexColors: true }), {}));
  m.receiveShadow = m.castShadow = true;
  return m;
}

function water(): THREE.Mesh {
  const mat = new THREE.ShaderMaterial({
    uniforms: U as unknown as Record<string, THREE.IUniform>,
    vertexShader: 'varying vec3 w; void main(){ vec4 p = modelMatrix * vec4(position,1.0); w = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: `
      uniform float uTime, uNight; uniform sampler2D uLight; uniform vec3 uSun; varying vec3 w;
      float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      float wave(vec2 p){ return n(p*0.35+uTime*vec2(0.22,0.31)) + 0.6*n(p*0.9-uTime*vec2(0.3,0.12)) + 0.35*n(p*2.3+uTime*vec2(-0.4,0.5)); }
      void main(){
        vec2 p = w.xz; float a = wave(p), dx = wave(p+vec2(0.25,0.0)) - a, dz = wave(p+vec2(0.0,0.25)) - a;
        float far = smoothstep(35.0, 150.0, distance(cameraPosition, w)); // ripples smaller than a pixel turn to static
        vec3 nor = normalize(vec3(-dx, 0.45 + far * 0.9, -dz));
        vec3 v = normalize(cameraPosition - w);
        vec3 deep = mix(vec3(0.012,0.075,0.105), vec3(0.004,0.012,0.032), uNight);
        vec3 sky = mix(vec3(0.62,0.30,0.20), vec3(0.03,0.05,0.13), uNight);
        float fr = pow(1.0 - clamp(dot(nor, v), 0.0, 1.0), 4.0);
        float sp = pow(max(dot(reflect(-normalize(uSun), nor), v), 0.0), mix(60.0, 22.0, far)) * mix(1.0, 0.3, far);
        vec3 c = mix(deep * (0.75 + a * 0.5), sky, clamp(fr + 0.06, 0.0, 0.8)) + sp * mix(vec3(1.5,0.8,0.4), vec3(0.25,0.32,0.5), uNight);
        vec2 q = p + vec2(dx, dz) * 7.0; vec3 l = vec3(0.0);
        for (int i = 0; i < 4; i++) { vec2 r = q + normalize(w.xz - cameraPosition.xz + 0.001) * float(i) * 2.6; if (abs(r.x) < 120.0 && abs(r.y) < 120.0) l += texture2D(uLight, vec2(r.x/240.0+0.5, 0.5-r.y/240.0)).rgb; }
        c += l * 0.15 * (0.35 + a * 0.4);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600).rotateX(-Math.PI / 2), mat);
  m.position.y = -1.7;
  return m;
}

// ---------- buildings ----------

const WALLS: Record<string, string[]> = {
  house: ['#d09a68', '#d8caa8', '#a8604a', '#86a3ab', '#c4868a'], flats: ['#a4523f', '#c07f5a', '#7f6275', '#a8956f'], shop: ['#b57a58', '#6f8a92', '#bd9560', '#96647a'],
  office: ['#6f87a0', '#8d97a3', '#5d7c86'], tower: ['#4a6690', '#5a6f94', '#3d6078', '#6f659a'], warehouse: ['#7a6a5c', '#6a7378', '#86604c'], hospital: ['#c3c6c4'], police: ['#4d6188'], church: ['#a59a88'],
};
const TILES = ['#7b3f33', '#5c4a4a', '#46505c', '#8a5138'];
const AWNING = ['#c8412f', '#2f7d74', '#d9a02c', '#35598f', '#8b3a62'];

/** ext = building id, u, v, surface: 0 plain, 1 windows, 2 shopfront, 3 glass tower, 4 glowing sign */
function buildingMesh(city: City): THREE.Mesh {
  const B = new Builder(4);
  for (const b of city.buildings) {
    const L = b.look, pick = <T,>(a: T[], k = 1): T => a[(L * k + (L >> 3)) % a.length];
    const wall = B.color(pick(WALLS[b.kind])), dark = B.color(pick(WALLS[b.kind]), 0.6), roof = B.color(['#4d5058', '#5c5a5c', '#3f4a50', '#6a625a', '#474650', '#54606a'][L % 6], 0.9 + (L % 5) * 0.06), grey = B.color('#8f9297');
    const w = b.w - 0.5, d = b.d - 0.5;
    const X = b.x, Z = b.z;
    const plain = [b.id, 0, 0, 0];
    const walls = (cx: number, cz: number, ww: number, dd: number, y0: number, y1: number, surf: number, col: [number, number, number]): void => {
      const a = ww / 2, e = dd / 2;
      const side = (x0: number, z0: number, x1: number, z1: number, len: number, k: number): void => {
        const uv = [[0, y0], [len, y0], [len, y1], [0, y1]];
        B.quad([cx + x0, y0, cz + z0], [cx + x1, y0, cz + z1], [cx + x1, y1, cz + z1], [cx + x0, y1, cz + z0], col, (c) => [b.id, uv[c][0] + k * 37, uv[c][1], surf]);
      };
      side(-a, e, a, e, ww, 0); side(a, e, a, -e, dd, 1); side(a, -e, -a, -e, ww, 2); side(-a, -e, -a, e, dd, 3);
    };
    const flat = (cx: number, cz: number, ww: number, dd: number, y: number, col: [number, number, number]): void => {
      const a = ww / 2, e = dd / 2;
      B.quad([cx - a, y, cz + e], [cx + a, y, cz + e], [cx + a, y, cz - e], [cx - a, y, cz - e], col, () => [b.id, cx, cz, 5]);
    };
    const parapet = (cx: number, cz: number, ww: number, dd: number, y: number, col: [number, number, number]): void => {
      const t = 0.35, h = 0.7;
      B.box(cx, y - 0.15, cz + dd / 2 - t / 2 + 0.12, ww + 0.24, h, t, col, plain); B.box(cx, y - 0.15, cz - dd / 2 + t / 2 - 0.12, ww + 0.24, h, t, col, plain);
      B.box(cx + ww / 2 - t / 2 + 0.12, y - 0.15, cz, t, h, dd, col, plain); B.box(cx - ww / 2 + t / 2 - 0.12, y - 0.15, cz, t, h, dd, col, plain);
    };
    const outX = [0, 1, 0, -1][b.face], outZ = [1, 0, -1, 0][b.face];
    const doorX = b.doorX - outX * 1, doorZ = b.doorZ - outZ * 1;

    if (b.kind === 'house') {
      const eave = b.h * 0.62, tile = B.color(pick(TILES, 3));
      walls(X, Z, w, d, 0, eave, 1, wall);
      const along = w >= d, a = w / 2 + 0.4, e = d / 2 + 0.4, t = b.h + 0.8;
      if (along) {
        B.quad([X - a, eave, Z + e], [X + a, eave, Z + e], [X + a, t, Z], [X - a, t, Z], tile, () => plain); B.quad([X + a, eave, Z - e], [X - a, eave, Z - e], [X - a, t, Z], [X + a, t, Z], tile, () => plain);
        B.tri([X + w / 2, eave, Z + d / 2], [X + w / 2, eave, Z - d / 2], [X + w / 2, t - 0.3, Z], wall, plain); B.tri([X - w / 2, eave, Z - d / 2], [X - w / 2, eave, Z + d / 2], [X - w / 2, t - 0.3, Z], wall, plain);
      } else {
        B.quad([X + a, eave, Z + e], [X + a, eave, Z - e], [X, t, Z - e], [X, t, Z + e], tile, () => plain); B.quad([X - a, eave, Z - e], [X - a, eave, Z + e], [X, t, Z + e], [X, t, Z - e], tile, () => plain);
        B.tri([X - w / 2, eave, Z + d / 2], [X + w / 2, eave, Z + d / 2], [X, t - 0.3, Z + d / 2], wall, plain); B.tri([X + w / 2, eave, Z - d / 2], [X - w / 2, eave, Z - d / 2], [X, t - 0.3, Z - d / 2], wall, plain);
      }
      B.box(X + w * 0.25, eave, Z + d * 0.18, 0.8, b.h * 0.6 + 0.6, 0.8, dark, plain);
    } else if (b.kind === 'church') {
      const eave = b.h * 0.6, slate = B.color('#4c5566');
      walls(X, Z, w, d, 0, eave, 1, wall);
      const a = w / 2 + 0.3, e = d / 2 + 0.2, t = b.h + 1.5;
      B.quad([X + a, eave, Z + e], [X + a, eave, Z - e], [X, t, Z - e], [X, t, Z + e], slate, () => plain); B.quad([X - a, eave, Z - e], [X - a, eave, Z + e], [X, t, Z + e], [X, t, Z - e], slate, () => plain);
      for (const s of [1, -1]) B.tri([X - s * w / 2, eave, Z + s * d / 2], [X + s * w / 2, eave, Z + s * d / 2], [X, t - 0.2, Z + s * d / 2], wall, plain);
      B.box(X, 0, Z + d / 2 - 1.6, 4, b.h + 5, 4, wall, plain); B.box(X, b.h + 5, Z + d / 2 - 1.6, 4.5, 8, 4.5, slate, plain, 0.02); B.box(X, b.h + 13, Z + d / 2 - 1.6, 0.22, 1.6, 0.22, B.color('#e8c558'), plain); B.box(X, b.h + 13.8, Z + d / 2 - 1.6, 0.9, 0.22, 0.22, B.color('#e8c558'), plain);
    } else {
      const glass = b.kind === 'tower' && L % 3 !== 0;
      const front = b.kind === 'shop' || ((b.kind === 'office' || b.kind === 'tower' || b.kind === 'flats') && L % 2 === 0);
      const base = front ? 3.4 : 0;
      if (front) walls(X, Z, w, d, 0, base, 2, dark);
      const step = b.kind === 'tower' && b.h > 17 && w > 8 && d > 8;
      const h1 = step ? b.h * 0.66 : b.h;
      walls(X, Z, w, d, base, h1, b.kind === 'warehouse' ? 6 : glass ? 3 : 1, wall);
      flat(X, Z, w, d, h1, roof); parapet(X, Z, w, d, h1, dark);
      let rw = w, rd = d, ry = h1;
      if (step) { rw = w * 0.68; rd = d * 0.68; ry = b.h; walls(X, Z, rw, rd, h1, ry, glass ? 3 : 1, wall); flat(X, Z, rw, rd, ry, roof); parapet(X, Z, rw, rd, ry, dark); }
      if (front) {
        const aw = B.color(pick(AWNING, 5));
        const y = 3.05;
        if (b.face % 2 === 0) B.quad([X - w / 2 + 0.6, y, Z + outZ * (d / 2 + 1.3)], [X + w / 2 - 0.6, y, Z + outZ * (d / 2 + 1.3)], [X + w / 2 - 0.6, y + 0.75, Z + outZ * d / 2], [X - w / 2 + 0.6, y + 0.75, Z + outZ * d / 2], aw, () => plain);
        else B.quad([X + outX * (w / 2 + 1.3), y, Z - d / 2 + 0.6], [X + outX * (w / 2 + 1.3), y, Z + d / 2 - 0.6], [X + outX * w / 2, y + 0.75, Z + d / 2 - 0.6], [X + outX * w / 2, y + 0.75, Z - d / 2 + 0.6], aw, () => plain);
        if (b.kind === 'shop') { const sg = B.color(pick(['#ff5a3c', '#ffd23f', '#38d6c4', '#ff4f9a'], 7)); if (b.face % 2 === 0) B.box(X, 4.0, Z + outZ * (d / 2 + 0.1), Math.min(5, w * 0.6), 0.8, 0.3, sg, [b.id, 0, 0, 4]); else B.box(X + outX * (w / 2 + 0.1), 4.0, Z, 0.3, 0.8, Math.min(5, d * 0.6), sg, [b.id, 0, 0, 4]); }
      }
      // things people leave on roofs
      const units = Math.min(5, Math.floor((rw * rd) / 28));
      for (let k = 0; k < units; k++) {
        const ox = (((L * (k + 3) * 13) % 100) / 100 - 0.5) * (rw - 3), oz = (((L * (k + 5) * 29) % 100) / 100 - 0.5) * (rd - 3);
        if (b.kind !== 'hospital' || Math.abs(ox) > 5) B.box(X + ox, ry, Z + oz, 1.5, 0.95, 1.1, grey, plain);
      }
      if ((b.kind === 'flats' || b.kind === 'office') && L % 3 === 0) {
        const tx = X + rw * 0.24, tz = Z - rd * 0.24, wood = B.color('#7a4f35');
        for (const [i, j] of [[-0.8, -0.8], [0.8, -0.8], [0.8, 0.8], [-0.8, 0.8]]) B.box(tx + i, ry, tz + j, 0.18, 1.4, 0.18, dark, plain);
        B.add(new THREE.CylinderGeometry(1.25, 1.35, 2.1, 9).translate(tx, ry + 2.4, tz), wood, plain); B.add(new THREE.ConeGeometry(1.5, 0.9, 9).translate(tx, ry + 3.9, tz), dark, plain);
      }
      if (b.kind === 'tower') { B.box(X + rw * 0.2, ry, Z, 2.6, 2.2, 2.6, dark, plain); B.box(X + rw * 0.2, ry + 2.2, Z, 0.16, 5, 0.16, grey, plain); B.box(X + rw * 0.2, ry + 7.1, Z, 0.45, 0.45, 0.45, B.color('#ff2d1a'), [b.id, 0, 0, 4]); }
      if (b.kind === 'warehouse') for (let k = -w / 2 + 2; k < w / 2 - 1; k += 4) B.box(X + k, ry, Z, 1.3, 0.55, d * 0.7, B.color('#9fb4bd'), plain);
      if (b.kind === 'hospital') {
        const red = B.color('#e0322b'), white = B.color('#eceae2');
        B.add(new THREE.CylinderGeometry(4.2, 4.2, 0.35, 20).translate(X, ry + 0.2, Z), white, plain);
        B.box(X, ry + 0.38, Z, 1.3, 0.08, 5, red, [b.id, 0, 0, 4]); B.box(X, ry + 0.38, Z, 5, 0.08, 1.3, red, [b.id, 0, 0, 4]);
        B.box(X, 7.4, Z + d / 2 + 0.1, 0.8, 2.6, 0.35, red, [b.id, 0, 0, 4]); B.box(X, 8.3, Z + d / 2 + 0.1, 2.6, 0.8, 0.35, red, [b.id, 0, 0, 4]);
      }
      if (b.kind === 'police') { B.box(X, 5.2, Z + d / 2 + 0.1, 5, 1, 0.3, B.color('#4aa8ff'), [b.id, 0, 0, 4]); B.box(X - 3, ry, Z, 0.2, 6, 0.2, grey, plain); }
    }
    // door
    const dc = B.color(pick(['#7d3b2c', '#2f4c54', '#4d3a2c', '#3d4d33'], 3));
    if (b.face % 2 === 0) { B.box(doorX, 0, doorZ - outZ * 0.22, 1.7, 2.5, 0.35, dc, [b.id, 0, 0, 7]); B.box(doorX, 2.5, doorZ - outZ * 0.05, 2.3, 0.25, 0.9, dark, plain); }
    else { B.box(doorX - outX * 0.22, 0, doorZ, 0.35, 2.5, 1.7, dc, [b.id, 0, 0, 7]); B.box(doorX - outX * 0.05, 2.5, doorZ, 0.9, 0.25, 2.3, dark, plain); }
  }
  const crush = `
    vec4 st = texture2D(uState, vec2((ext.x + 0.5) / uStates, 0.25));
    vec4 st2 = texture2D(uState, vec2((ext.x + 0.5) / uStates, 0.75));
    { float r = fract(sin(dot(position.xz + position.y, vec2(12.99, 78.23))) * 43758.5);
      float left = 0.25 + r * 1.7; float c = st.x;
      transformed.y = mix(transformed.y, min(transformed.y, left), smoothstep(0.0, 1.0, c * 1.25 - r * 0.25));
      transformed.xz += (vec2(r, fract(r * 7.7)) - 0.5) * 2.2 * c; }`;
  const mat = patch(lambert({ vertexColors: true }), {
    head: 'attribute vec4 ext; varying vec4 vExt; varying vec4 vSt; varying vec4 vSt2;',
    vertex: `${crush} vExt = ext; vSt = st; vSt2 = st2;`,
    fragHead: 'varying vec4 vExt; varying vec4 vSt; varying vec4 vSt2; vec3 winGlow;',
    color: `
      float cut = 0.0;
      if (uClear.w > 0.0) { // open a hole in whatever stands between the camera and the spot that matters
        vec3 ray = uClear.xyz - cameraPosition; float len = length(ray); ray /= len; vec3 rel = vWorld - cameraPosition; float along = dot(rel, ray);
        float off = length(rel - ray * along);
        cut = max(max(off - uClear.w * 0.86, along - len), 1.6 - vWorld.y);
        float line = 0.05 + fwidth(cut) * 1.6;
        if (cut < 0.0) discard;
        cut = 1.0 - smoothstep(0.0, line, cut);
      }
      winGlow = vec3(0.0);
      float surf = floor(vExt.w + 0.5); vec2 uv = vExt.yz; float id = floor(vExt.x + 0.5);
      float lit = vSt.z, sick = vSt.w, soot = vSt.y;
      float grime = vnoise(uv * vec2(1.4, 0.45) + id) ;
      diffuseColor.rgb *= 0.78 + grime * 0.34;
      vec3 warm = mix(vec3(1.0, 0.62, 0.26), vec3(1.0, 0.82, 0.52), h21(vec2(id, 3.0)));
      if (surf == 1.0 || surf == 3.0) {
        vec2 cell = surf == 3.0 ? vec2(1.7, 3.1) : vec2(2.5, 3.0);
        vec2 q = vec2(uv.x, uv.y - 0.2) / cell; vec2 c = floor(q), f = fract(q);
        vec2 lo = surf == 3.0 ? vec2(0.07, 0.10) : vec2(0.27, 0.26), hi = surf == 3.0 ? vec2(0.93, 0.86) : vec2(0.73, 0.80);
        vec2 fw = fwidth(q) * 0.8;
        float win = smoothstep(lo.x - fw.x, lo.x + fw.x, f.x) * smoothstep(hi.x + fw.x, hi.x - fw.x, f.x) * smoothstep(lo.y - fw.y, lo.y + fw.y, f.y) * smoothstep(hi.y + fw.y, hi.y - fw.y, f.y);
        float r = h21(c + id * 1.7);
        vec3 pane = mix(vec3(0.05, 0.08, 0.13), vec3(0.16, 0.22, 0.30), f.y * 0.6 + r * 0.3);
        if (surf == 1.0) diffuseColor.rgb *= 1.0 - 0.35 * smoothstep(0.06, 0.0, abs(f.y - lo.y + 0.03)) * step(0.2, f.x) * step(f.x, 0.8);
        diffuseColor.rgb = mix(diffuseColor.rgb, pane, win);
        float on = step(r, lit) * (0.55 + 0.45 * h21(c * 3.1 + id));
        float fl = step(0.45, fract(sin(floor(uTime * 7.0 + r * 40.0) * 12.9) * 43758.5));
        winGlow = win * mix(warm * on * (0.25 + 0.95 * uNight), vec3(1.0, 0.08, 0.05) * fl * step(r, 0.65) * 1.6, sick);
        winGlow = mix(winGlow, vec3(1.0, 0.35, 0.05) * win * (0.7 + 0.6 * vnoise(c * 3.0 + uTime * 5.0)) * 2.2, step(0.001, vSt2.x) * step(r, 0.25 + vSt2.x));
      } else if (surf == 2.0) {
        float f = fract(uv.x / 3.2); float win = step(0.06, f) * step(f, 0.94) * step(0.5, uv.y) * step(uv.y, 2.9);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.11, 0.14), win);
        winGlow = win * mix(warm * step(0.05, lit) * (0.3 + 0.75 * uNight) * (0.55 + 0.45 * vnoise(uv * vec2(3.0, 2.0) + id)), vec3(1.0, 0.08, 0.05) * step(0.5, vnoise(vec2(uTime * 9.0, id))) * 1.4, sick);
      } else if (surf == 4.0) { winGlow = vColor.rgb * (0.25 + 1.5 * uNight) * (1.0 - vSt2.y) * (1.0 - vSt.x); }
      else if (surf == 5.0) { diffuseColor.rgb *= 0.75 + 0.35 * vnoise(vWorld.xz * 1.3) + 0.12 * step(0.93, fract(vWorld.x * 0.4)); }
      else if (surf == 6.0) { diffuseColor.rgb *= 0.8 + 0.2 * step(0.5, fract(uv.x * 1.6)); }
      else if (surf == 7.0) { winGlow = vec3(1.0, 0.1, 0.05) * sick * 0.7; }
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035, 0.03, 0.035), clamp(soot * (0.45 + 0.75 * vnoise(vWorld.xz * 0.6 + vWorld.y * 0.5)), 0.0, 0.92));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.13, 0.12) * (0.5 + 0.6 * h21(floor(mat2(0.8, 0.6, -0.6, 0.8) * vWorld.xz * 0.7)) + 0.5 * h21(floor(mat2(0.6, -0.8, 0.8, 0.6) * vWorld.xz * 1.6))), vSt.x * 0.85);
      winGlow *= 1.0 - vSt.x;
      diffuseColor.rgb *= 1.0 - cut * 0.7; winGlow = mix(winGlow, vec3(0.42, 0.62, 0.85), cut * 0.8); // a clean lit edge around the hole`,
    glow: 'totalEmissiveRadiance += winGlow;',
  });
  const geo = B.geometry();
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = m.receiveShadow = true;
  m.customDepthMaterial = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), { head: 'attribute vec4 ext;', vertex: crush });
  m.frustumCulled = false;
  return m;
}

// ---------- street furniture ----------

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, list: { x: number; z: number; r: number; s: number; look: number }[], tint?: (l: number) => THREE.Color): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  const o = new THREE.Object3D();
  list.forEach((p, i) => { o.position.set(p.x, 0, p.z); o.rotation.y = p.r; o.scale.setScalar(p.s); o.updateMatrix(); m.setMatrixAt(i, o.matrix); if (tint) m.setColorAt(i, tint(p.look)); });
  m.count = list.length; m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
  return m;
}

export interface CityView { group: THREE.Group; cars: THREE.InstancedMesh; lamps: { x: number; z: number }[]; dispose(): void }

export function buildCity(city: City, texture: number): CityView {
  const group = new THREE.Group();
  const sway = 'float sw = position.y * position.y * 0.004; transformed.x += sin(uTime * 1.3 + instanceMatrix[3].x) * sw; transformed.z += cos(uTime * 1.1 + instanceMatrix[3].z) * sw;';
  const vc = (h: Parameters<typeof patch>[1] = {}): THREE.MeshLambertMaterial => patch(lambert({ vertexColors: true }), h);
  // nearest and tallest first, so what they hide is never shaded; the water covers the whole screen and goes last
  const layers: [THREE.Mesh, number][] = [[buildingMesh(city), -3], [banks(city), 1], [groundMesh(city, texture), 2], [water(), 3]];
  for (const [m, order] of layers) { m.renderOrder = order; group.add(m); }

  const by = (k: string): typeof city.props => city.props.filter((p) => p.kind === k);
  const t = new Builder();
  const bark = t.color('#5a4030');
  t.box(0, 0, 0, 0.42, 2.2, 0.42, bark, [], 0.7);
  const blob = (r: number, x: number, y: number, z: number, c: string): void => t.add(new THREE.IcosahedronGeometry(r, 0).scale(1, 0.86, 1).rotateY(x * 3 + y).translate(x, y, z), t.color(c));
  blob(1.75, 0, 3.2, 0, '#44702f'); blob(1.2, 0.85, 2.7, 0.5, '#3a6229'); blob(1.15, -0.7, 2.8, -0.6, '#4f7f36'); blob(1.0, 0.1, 4.4, 0.1, '#5c8f3f');
  const greens = ['#ffffff', '#e8e08a', '#ffc070', '#d5f0c0', '#ffffff'].map((c) => new THREE.Color(c));
  group.add(instanced(t.geometry(), vc({ vertex: sway }), by('tree'), (l) => greens[l % 5]));
  const p = new Builder();
  p.box(0, 0, 0, 0.36, 1.2, 0.36, bark);
  for (let k = 0; k < 3; k++) p.add(new THREE.ConeGeometry(1.7 - k * 0.42, 2.2, 7).rotateY(k).translate(0, 2 + k * 1.35, 0), p.color('#2c5538', 0.9 + k * 0.18));
  group.add(instanced(p.geometry(), vc({ vertex: sway }), by('pine')));

  const l = new Builder();
  const iron = l.color('#2c3036');
  l.box(0, 0, 0, 0.35, 0.5, 0.35, iron); l.box(0, 0.4, 0, 0.16, 5, 0.16, iron); l.box(0, 5.3, 0.7, 0.14, 0.14, 1.6, iron);
  l.box(0, 5.12, 1.4, 0.34, 0.18, 0.7, l.color('#ffffff'));
  group.add(instanced(l.geometry(), vc({ glow: 'totalEmissiveRadiance += step(0.9, vColor.r) * vec3(2.4, 1.5, 0.7) * uLamp;' }), by('lamp')));

  const c = new Builder();
  const body = c.color('#ffffff'), glassy = c.color('#141a24'), tyre = c.color('#15151a');
  c.box(0, 0.32, 0, 1.85, 0.62, 4.1, body, [], 0.96); c.box(0, 0.94, -0.25, 1.6, 0.6, 2.2, glassy, [], 0.8); c.box(0, 1.5, -0.25, 1.28, 0.08, 1.7, body);
  for (const x of [-0.85, 0.85]) for (const z of [-1.3, 1.3]) c.box(x, 0, z, 0.28, 0.66, 0.7, tyre);
  for (const x of [-0.6, 0.6]) { c.box(x, 0.6, 2.03, 0.35, 0.18, 0.08, c.color('#fff3c8')); c.box(x, 0.6, -2.05, 0.35, 0.18, 0.08, c.color('#d3261c')); }
  const paints = ['#c23b2c', '#2f6f9e', '#d7d2c4', '#3a3f47', '#d99a2b', '#4c7a5a', '#8b8f96', '#7a3350'].map((x) => new THREE.Color(x));
  const cars = instanced(c.geometry(), vc(), by('car'), (k) => paints[k % paints.length]);
  group.add(cars);

  const b = new Builder();
  const wood = b.color('#9a6b42');
  b.box(0, 0.42, 0, 1.9, 0.1, 0.55, wood); b.box(0, 0.6, -0.26, 1.9, 0.45, 0.08, wood); for (const x of [-0.75, 0.75]) b.box(x, 0, 0, 0.12, 0.42, 0.5, iron);
  group.add(instanced(b.geometry(), vc(), by('bench')));
  const h = new Builder();
  h.add(new THREE.CylinderGeometry(0.75, 0.75, 0.05, 14).translate(0, 0.04, 0), h.color('#1b1c21'));
  h.add(new THREE.TorusGeometry(0.75, 0.07, 4, 14).rotateX(Math.PI / 2).translate(0, 0.05, 0), h.color('#8b7a55'));
  group.add(instanced(h.geometry(), vc(), by('manhole')));
  const f = new Builder();
  const stone = f.color('#b7ad9c');
  f.add(new THREE.CylinderGeometry(3.1, 3.3, 0.7, 14).translate(0, 0.35, 0), stone); f.add(new THREE.CylinderGeometry(2.7, 2.7, 0.06, 14).translate(0, 0.72, 0), f.color('#2c7f95')); f.add(new THREE.CylinderGeometry(0.35, 0.6, 2, 8).translate(0, 1.4, 0), stone); f.add(new THREE.CylinderGeometry(1.3, 0.5, 0.4, 10).translate(0, 2.5, 0), stone);
  group.add(instanced(f.geometry(), vc(), by('fountain')));

  return {
    group, cars, lamps: by('lamp').map((q) => ({ x: q.x + Math.sin(q.r) * 1.4, z: q.z + Math.cos(q.r) * 1.4 })),
    dispose() { group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); const m = o.material as THREE.MeshLambertMaterial; m.map?.dispose(); m.dispose(); o.customDepthMaterial?.dispose(); if (o instanceof THREE.InstancedMesh) o.dispose(); } }); },
  };
}

export function buildingOf(city: City, id: number): Building { return city.buildings[id]; }
