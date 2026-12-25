import { Rng } from './rng';

/** The city is a square of N x N ground cells, each C metres wide. World origin is the centre. */
export const N = 120;
export const C = 2;
export const HALF = (N * C) / 2;

export const enum G { Paved, Road, Walk, Grass, Water, Bridge, Yard }

export type BuildingKind = 'house' | 'flats' | 'shop' | 'office' | 'tower' | 'warehouse' | 'hospital' | 'police' | 'church';

export interface Building {
  id: number;
  kind: BuildingKind;
  /** footprint in cells */
  cx: number; cz: number; cw: number; cd: number;
  /** centre and size in metres */
  x: number; z: number; w: number; d: number; h: number;
  /** ground cell outside the door, and the way the door faces */
  door: number; doorX: number; doorZ: number; face: 0 | 1 | 2 | 3;
  capacity: number;
  look: number;
}

export interface Prop { kind: 'tree' | 'lamp' | 'car' | 'bench' | 'manhole' | 'fountain' | 'pine'; x: number; z: number; r: number; s: number; look: number }

export interface City {
  seed: number;
  name: string;
  ground: Uint8Array;
  /** 0 = open, otherwise building id + 1 */
  solid: Int16Array;
  buildings: Building[];
  props: Prop[];
  roadsX: Road[];
  roadsZ: Road[];
  bridges: Road[];
  river: { x: number; amp: number; freq: number; phase: number; half: number };
  manholes: { x: number; z: number }[];
}
/** a street: first cell and width, across its direction */
export interface Road { at: number; w: number }

export const cellOf = (x: number, z: number): number => {
  const cx = Math.min(N - 1, Math.max(0, Math.floor((x + HALF) / C)));
  const cz = Math.min(N - 1, Math.max(0, Math.floor((z + HALF) / C)));
  return cz * N + cx;
};
export const cellX = (c: number): number => ((c % N) + 0.5) * C - HALF;
export const cellZ = (c: number): number => (Math.floor(c / N) + 0.5) * C - HALF;

export function riverX(city: Pick<City, 'river'>, z: number): number {
  const r = city.river;
  return r.x + Math.sin(z * r.freq + r.phase) * r.amp;
}

const FIRST = ['Port', 'North', 'East', 'New', 'Saint', 'Mount', 'Lower', 'Upper', 'Cape', 'Fort'];
const SECOND = ['Marlow', 'Ashby', 'Calder', 'Verity', 'Harrow', 'Lenox', 'Dunmore', 'Whitby', 'Osmond', 'Tarrant', 'Keswick', 'Brannock'];

function layStreets(rng: Rng, blocks: number, edge: number): Road[] {
  // streets and blocks alternate, starting and ending with a street
  const roads: Road[] = [];
  const mid = Math.floor((blocks + 1) / 2);
  const widths = Array.from({ length: blocks + 1 }, (_, i) => (i === mid ? 6 : i === 0 || i === blocks ? 4 : rng.pick([4, 5, 5])));
  const space = N - edge * 2 - widths.reduce((a, b) => a + b, 0);
  const weights = Array.from({ length: blocks }, () => rng.range(0.8, 1.25));
  const total = weights.reduce((a, b) => a + b, 0);
  let at = edge;
  let used = 0;
  for (let i = 0; i <= blocks; i++) {
    roads.push({ at, w: widths[i] });
    at += widths[i];
    if (i < blocks) {
      const size = i === blocks - 1 ? space - used : Math.round((space * weights[i]) / total);
      used += size;
      at += size;
    }
  }
  return roads;
}

export function generateCity(seed: number): City {
  const rng = new Rng(seed * 7919 + 13);
  const ground = new Uint8Array(N * N).fill(G.Paved);
  const solid = new Int16Array(N * N);
  const buildings: Building[] = [];
  const props: Prop[] = [];
  const roadsX = layStreets(rng, 6, 3);
  const roadsZ = layStreets(rng, 5, 3);
  const name = `${rng.pick(FIRST)} ${rng.pick(SECOND)}`;

  for (const r of roadsX) for (let x = r.at; x < r.at + r.w; x++) for (let z = 3; z < N - 3; z++) ground[z * N + x] = G.Road;
  for (const r of roadsZ) for (let z = r.at; z < r.at + r.w; z++) for (let x = 3; x < N - 3; x++) ground[z * N + x] = G.Road;

  // the river runs down one column of blocks, never the outermost
  const rc = rng.pick([1, 2, 3, 4]);
  const left = (roadsX[rc].at + roadsX[rc].w) * C - HALF;
  const right = roadsX[rc + 1].at * C - HALF;
  const river = {
    x: (left + right) / 2, half: 6.5, amp: Math.max(0.5, (right - left) / 2 - 6.5 - 3.5), freq: rng.range(0.028, 0.042), phase: rng.range(0, 6.28),
  };
  // three crossings, spread out
  const crossing = [1, rng.pick([2, 3]), 4].map((i) => roadsZ[i]);
  const isBridge = (z: number): boolean => crossing.some((r) => z >= r.at && z < r.at + r.w);
  for (let z = 0; z < N; z++) {
    const wz = (z + 0.5) * C - HALF;
    const rx = river.x + Math.sin(wz * river.freq + river.phase) * river.amp;
    for (let x = roadsX[rc].at + roadsX[rc].w; x < roadsX[rc + 1].at; x++) {
      const wx = (x + 0.5) * C - HALF;
      const inside = Math.abs(wx - rx) < river.half + 0.6;
      const i = z * N + x;
      if (inside) ground[i] = isBridge(z) ? G.Bridge : G.Water;
      else if (ground[i] !== G.Road || !isBridge(z)) ground[i] = G.Grass;
    }
  }

  const doorFor = (b: Building): void => {
    // the door goes on whichever side is nearest a street
    let best = 1e9;
    const tries: [number, number, 0 | 1 | 2 | 3][] = [
      [b.cx + (b.cw >> 1), b.cz + b.cd, 0], [b.cx + b.cw, b.cz + (b.cd >> 1), 1],
      [b.cx + (b.cw >> 1), b.cz - 1, 2], [b.cx - 1, b.cz + (b.cd >> 1), 3],
    ];
    const step = [[0, 1], [1, 0], [0, -1], [-1, 0]];
    for (const [x, z, f] of tries) {
      const c = z * N + x;
      if (x < 0 || z < 0 || x >= N || z >= N || solid[c] || ground[c] === G.Water) continue;
      let dist = 0;
      let px = x, pz = z;
      while (dist < 12 && px >= 0 && pz >= 0 && px < N && pz < N && ground[pz * N + px] !== G.Road) {
        if (solid[pz * N + px]) { dist += 20; break; }
        px += step[f][0]; pz += step[f][1]; dist++;
      }
      if (dist < best) { best = dist; b.door = c; b.face = f; }
    }
    b.doorX = cellX(b.door);
    b.doorZ = cellZ(b.door);
  };

  const put = (kind: BuildingKind, cx: number, cz: number, cw: number, cd: number, h: number): void => {
    const area = cw * cd * C * C;
    const id = buildings.length;
    const b: Building = {
      id, kind, cx, cz, cw, cd, w: cw * C, d: cd * C, x: (cx + cw / 2) * C - HALF, z: (cz + cd / 2) * C - HALF, h,
      door: 0, doorX: 0, doorZ: 0, face: 0,
      capacity: Math.round(Math.min(60, kind === 'house' ? 6 : (area * Math.max(1, h / 3.4)) / 24)),
      look: rng.int(0, 1023),
    };
    for (let z = cz; z < cz + cd; z++) for (let x = cx; x < cx + cw; x++) solid[z * N + x] = id + 1;
    buildings.push(b);
  };

  type Lot = { x: number; z: number; w: number; d: number };
  const split = (l: Lot, min: number, out: Lot[]): void => {
    const longX = l.w >= l.d;
    const len = longX ? l.w : l.d;
    if (len < min * 2 + 1) { out.push(l); return; }
    const cut = Math.round(len * rng.range(0.4, 0.6));
    const gap = 1;
    if (longX) { split({ ...l, w: cut }, min, out); split({ x: l.x + cut + gap, z: l.z, w: l.w - cut - gap, d: l.d }, min, out); }
    else { split({ ...l, d: cut }, min, out); split({ x: l.x, z: l.z + cut + gap, w: l.w, d: l.d - cut - gap }, min, out); }
  };

  // blocks
  const blocks: { x: number; z: number; w: number; d: number; dist: number }[] = [];
  for (let i = 0; i < 6; i++) {
    if (i === rc) continue;
    for (let j = 0; j < 5; j++) {
      const x = roadsX[i].at + roadsX[i].w, z = roadsZ[j].at + roadsZ[j].w;
      const w = roadsX[i + 1].at - x, d = roadsZ[j + 1].at - z;
      blocks.push({ x, z, w, d, dist: Math.hypot((x + w / 2) - N / 2, (z + d / 2) - N / 2) / (N / 2) });
    }
  }
  const byDist = [...blocks].sort((a, b) => a.dist - b.dist);
  const use = new Map<object, string>();
  use.set(byDist[0], 'plaza');
  const mids = byDist.slice(4, 14);
  use.set(mids.splice(rng.int(0, mids.length - 1), 1)[0], 'hospital');
  use.set(mids.splice(rng.int(0, mids.length - 1), 1)[0], 'park');
  use.set(mids.splice(rng.int(0, mids.length - 1), 1)[0], 'police');
  const outer = byDist.slice(14);
  use.set(outer.splice(rng.int(0, outer.length - 1), 1)[0], 'park');
  const wharfSide = rng.chance(0.5) ? 1 : -1;

  for (const b of blocks) {
    const fill = (g: G, inset = 1): void => {
      for (let z = b.z + inset; z < b.z + b.d - inset; z++) for (let x = b.x + inset; x < b.x + b.w - inset; x++) ground[z * N + x] = g;
    };
    for (let z = b.z; z < b.z + b.d; z++) for (let x = b.x; x < b.x + b.w; x++) ground[z * N + x] = G.Walk;
    const inner = { x: b.x + 1, z: b.z + 1, w: b.w - 2, d: b.d - 2 };
    const wx = (x: number): number => x * C - HALF;
    const kind = use.get(b);
    if (kind === 'park') {
      fill(G.Grass);
      const trees = Math.round(inner.w * inner.d * 0.16);
      for (let t = 0; t < trees; t++) {
        const x = rng.range(inner.x + 0.6, inner.x + inner.w - 0.6), z = rng.range(inner.z + 0.6, inner.z + inner.d - 0.6);
        if (Math.abs(x - (b.x + b.w / 2)) < 1.4 || Math.abs(z - (b.z + b.d / 2)) < 1.4) continue;
        props.push({ kind: rng.chance(0.3) ? 'pine' : 'tree', x: wx(x), z: wx(z), r: rng.range(0, 6), s: rng.range(0.85, 1.5), look: rng.int(0, 99) });
      }
      for (let i = 0; i < 6; i++) props.push({ kind: 'bench', x: wx(b.x + b.w / 2 + (i % 2 ? 1.8 : -1.8)), z: wx(b.z + b.d * (0.2 + 0.12 * i)), r: i % 2 ? Math.PI / 2 : -Math.PI / 2, s: 1, look: 0 });
      continue;
    }
    if (kind === 'plaza') {
      fill(G.Paved, 0);
      props.push({ kind: 'fountain', x: wx(b.x + b.w / 2), z: wx(b.z + b.d / 2), r: 0, s: 1, look: 0 });
      // a church closes one side, so the square is open but not empty
      const cd = Math.min(8, b.d - 6);
      if (b.w >= 13) put('church', b.x + 1, b.z + ((b.d - cd) >> 1), 4, cd, 8);
      for (let i = 0; i < 12; i++) {
        const top = i % 2 === 0;
        props.push({ kind: 'tree', x: wx(b.x + b.w * (0.12 + 0.07 * i)), z: wx(top ? b.z + 1.2 : b.z + b.d - 1.2), r: i, s: 0.9, look: i * 7 });
      }
      continue;
    }
    if (kind === 'hospital' || kind === 'police') {
      const w = Math.min(inner.w, kind === 'hospital' ? 12 : 9), d = Math.min(inner.d - 3, kind === 'hospital' ? 8 : 6);
      put(kind, inner.x + ((inner.w - w) >> 1), inner.z, w, d, kind === 'hospital' ? 13 : 7.5);
      fill(G.Paved);
      const rest = inner.d - d - 2;
      if (rest >= 5) {
        const lots: Lot[] = [];
        split({ x: inner.x, z: inner.z + d + 2, w: inner.w, d: rest }, 5, lots);
        for (const l of lots) put(rng.pick(['flats', 'shop'] as const), l.x, l.z, l.w, l.d, rng.range(5, 9));
      }
      continue;
    }
    const cxm = b.x + b.w / 2;
    const wharf = b.dist > 0.62 && (cxm - N / 2) * wharfSide > N * 0.3;
    const homes = !wharf && b.dist > 0.6;
    const lots: Lot[] = [];
    if (homes) {
      fill(G.Yard);
      split(inner, 5, lots);
      for (const l of lots) {
        const w = Math.min(l.w - 1, rng.int(4, 5)), d = Math.min(l.d - 1, rng.int(3, 5));
        if (w < 3 || d < 3) continue;
        put('house', l.x + rng.int(0, l.w - w), l.z + rng.int(0, l.d - d), w, d, rng.range(3.6, 5.6));
      }
      for (let i = 0; i < 9; i++) {
        const x = rng.range(inner.x, inner.x + inner.w), z = rng.range(inner.z, inner.z + inner.d);
        if (!solid[Math.floor(z) * N + Math.floor(x)]) props.push({ kind: rng.chance(0.4) ? 'pine' : 'tree', x: wx(x), z: wx(z), r: i, s: rng.range(0.6, 1), look: rng.int(0, 99) });
      }
    } else {
      fill(G.Paved);
      split(inner, wharf ? 7 : b.dist < 0.4 ? 6 : 5, lots);
      for (const l of lots) {
        if (l.w < 3 || l.d < 3) continue;
        const roll = rng.next();
        if (wharf) put('warehouse', l.x, l.z, l.w, l.d, rng.range(5, 7.5));
        else if (b.dist < 0.42) {
          if (roll < 0.42) put('tower', l.x, l.z, l.w, l.d, rng.range(15, 25));
          else if (roll < 0.75) put('office', l.x, l.z, l.w, l.d, rng.range(9, 14));
          else put('shop', l.x, l.z, l.w, l.d, rng.range(4.5, 6.5));
        } else if (roll < 0.5) put('flats', l.x, l.z, l.w, l.d, rng.range(7, 12));
        else if (roll < 0.8) put('shop', l.x, l.z, l.w, l.d, rng.range(4.2, 6.5));
        else put('office', l.x, l.z, l.w, l.d, rng.range(7, 11));
      }
    }
  }
  for (const b of buildings) doorFor(b);

  // riverside trees
  for (let z = -HALF + 8; z < HALF - 8; z += rng.range(4, 9)) {
    for (const side of [-1, 1]) {
      const x = river.x + Math.sin(z * river.freq + river.phase) * river.amp + side * (river.half + 2.4);
      const c = cellOf(x, z);
      if (ground[c] === G.Grass && !isBridge(Math.floor(c / N)) && !isBridge(Math.floor(c / N) + 1) && !isBridge(Math.floor(c / N) - 1)) props.push({ kind: 'tree', x, z, r: z, s: rng.range(0.7, 1.05), look: rng.int(0, 99) });
    }
  }

  // street lamps at the kerb, cars parked along it
  const manholes: { x: number; z: number }[] = [];
  const kerb = (along: number, across: number, vertical: boolean): [number, number] => (vertical ? [across, along] : [along, across]);
  for (const [roads, vertical] of [[roadsX, true], [roadsZ, false]] as [Road[], boolean][]) {
    for (const r of roads) {
      const lo = r.at * C - HALF, hi = (r.at + r.w) * C - HALF;
      let k = 0;
      for (let a = -HALF + 14; a < HALF - 12; a += 15, k++) {
        const [x, z] = kerb(a, k % 2 ? lo - 0.7 : hi + 0.7, vertical);
        const g = ground[cellOf(x, z)];
        if (g !== G.Road && g !== G.Water && g !== G.Bridge && !solid[cellOf(x, z)]) props.push({ kind: 'lamp', x, z, r: Math.atan2(k % 2 ? 1 : -1, 0) + (vertical ? 0 : Math.PI / 2) * (k % 2 ? -1 : 1), s: 1, look: k });
      }
      for (let a = -HALF + 12; a < HALF - 12; a += rng.range(5, 17)) {
        const sideHi = rng.chance(0.5);
        const [x, z] = kerb(a, sideHi ? hi - 1.3 : lo + 1.3, vertical);
        const [ox, oz] = kerb(a, sideHi ? hi + 1 : lo - 1, vertical);
        const here = ground[cellOf(x, z)], beside = ground[cellOf(ox, oz)];
        if (here !== G.Road || beside === G.Road || beside === G.Water || beside === G.Bridge) continue;
        props.push({ kind: 'car', x, z, r: (vertical ? 0 : Math.PI / 2) + (sideHi ? Math.PI : 0) + rng.range(-0.05, 0.05), s: 1, look: rng.int(0, 99) });
      }
    }
  }
  for (const vx of roadsX) for (const vz of roadsZ) {
    const x = (vx.at + vx.w / 2) * C - HALF, z = (vz.at + vz.w / 2) * C - HALF;
    if (Math.abs(x) < HALF - 14 && Math.abs(z) < HALF - 14) { manholes.push({ x, z }); props.push({ kind: 'manhole', x, z, r: 0, s: 1, look: 0 }); }
  }

  return { seed, name, ground, solid, buildings, props, roadsX, roadsZ, bridges: crossing, river, manholes };
}
