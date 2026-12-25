import { Rng } from './rng';
import { Field, FAR } from './fields';
import { C, G, HALF, N, cellOf, cellX, cellZ, generateCity, type City } from './world';

export const DT = 1 / 30;
export const MAX = 1500;
export const Kind = { Civ: 0, Zom: 1, Sol: 2 } as const;
export const ZRole = { Walker: 0, Runner: 1, Brute: 2, Screamer: 3 } as const;
export const SRole = { Rifle: 0, Flame: 1, Medic: 2, Police: 3 } as const;
/** what the body is doing, for the renderer */
export const Pose = { Stand: 0, Walk: 1, Run: 2, Attack: 3, Aim: 4, Rise: 5 } as const;

export type Side = 'command' | 'plague' | 'watch';
export type Level = 'calm' | 'hard' | 'nightmare';
export type SquadType = 'rifle' | 'flame' | 'medic';
export type ToolId =
  | SquadType | 'barricade' | 'siren' | 'strike' | 'evac'
  | 'infect' | 'howl' | 'runners' | 'brute' | 'screamer' | 'blackout';

export const COST: Record<ToolId, number> = {
  rifle: 40, flame: 55, medic: 30, barricade: 10, siren: 15, strike: 70, evac: 30,
  infect: 25, howl: 10, runners: 25, brute: 30, screamer: 20, blackout: 35,
};
export const STRIKE_R = 11;
export const MUTATE_R = 10;
export const BLACKOUT_R = 34;
export const HEAL_R = 12;
/** a barricade crew also boards up the doors this close to it */
export const BOARD_R = 20;
export const BOARDS = 180;
export const HOURS_START = 18;
export const HOURS = 12;
export const GAME_LENGTH = 420;
/** seconds a sewer takes to empty */
const SURGE_TIME = 12;
/** how many metres closer than it is a siren sounds */
const SIREN_PULL = 28;
const HOWL_R = 40;

export type Command =
  | { t: 'squad'; type: SquadType; x: number; z: number }
  | { t: 'move'; squad: number; x: number; z: number }
  | { t: 'barricade' | 'siren' | 'strike' | 'evac' | 'infect' | 'howl' | 'runners' | 'brute' | 'screamer' | 'blackout'; x: number; z: number }
  | { t: 'removeEvac'; id: number }
  | { t: 'lockdown'; on: boolean }
  | { t: 'control'; uid: number; mx: number; mz: number; run: boolean; act: boolean; ax: number; az: number }
  | { t: 'release' };

export interface Squad { id: number; type: SquadType; x: number; z: number; members: number[]; field: Field; goal: number; arriving: number; size: number; kills: number }
export interface Barricade { id: number; cells: number[]; hp: number; max: number; x: number; z: number; alongX: boolean; len: number; age: number }
export interface Siren { id: number; x: number; z: number; t: number; howl?: boolean }
export interface Strike { x: number; z: number; t: number }
export interface Evac { id: number; x: number; z: number; phase: 'coming' | 'loading' | 'away'; t: number; aboard: number; saved: number }
export interface Flame { x: number; z: number; t: number; b: number }
export interface BState { hp: number; door: number; inside: number; infested: number; burning: number; gone: boolean; dark: boolean; fuse: number; reveal: number }
export interface News { t: number; text: string; tone: 'info' | 'bad' | 'good'; x?: number; z?: number }
export interface Fx { k: string; x: number; z: number; a: number; b: number; h: number }
export interface Surge { at: number; x: number; z: number; n: number; warned: boolean; done: boolean; left?: number }
export interface Result { won: boolean; reason: 'dawn' | 'contained' | 'fallen'; saved: number; share: number }

const SPEED = { civWalk: 1.7, civRun: 5, civTired: 3.5, sol: 4.4, zom: [2.5, 5.6, 2.2, 3.6] };
const ZHP = [3, 2, 34, 4];
const LEVELS: Record<Level, { start: number; surge: number; income: number; bank: number; turn: number; speed: number }> = {
  calm: { start: 6, surge: 0.6, income: 1.3, bank: 150, turn: 1.25, speed: 0.92 },
  hard: { start: 13, surge: 1.45, income: 0.92, bank: 115, turn: 1, speed: 1 },
  nightmare: { start: 16, surge: 1.5, income: 0.85, bank: 100, turn: 0.75, speed: 1.1 },
};
/** when a player runs the infection the levels turn round: calm means a weak defence, nightmare a strong one */
const PLAGUE_LEVELS: typeof LEVELS = {
  calm: { start: 8, surge: 0, income: 0.8, bank: 90, turn: 0.85, speed: 1.05 },
  hard: { start: 6, surge: 0, income: 1.05, bank: 130, turn: 1, speed: 1 },
  nightmare: { start: 5, surge: 0, income: 1.2, bank: 140, turn: 1.1, speed: 1 },
};
const PLAGUE: ReadonlySet<ToolId> = new Set<ToolId>(['infect', 'howl', 'runners', 'brute', 'screamer', 'blackout']);
const HG = 60; // spatial hash is HG x HG, 4 m cells

export class Sim {
  readonly city: City;
  readonly rng: Rng;
  time = 0;
  tick = 0;
  supplies: number;
  /** what the infection spends when it is the one playing */
  biomass = 80;
  lockdown = false;
  over: Result | null = null;

  // agents, one slot each
  readonly alive = new Uint8Array(MAX);
  readonly uid = new Int32Array(MAX);
  readonly kind = new Uint8Array(MAX);
  readonly role = new Uint8Array(MAX);
  readonly x = new Float32Array(MAX);
  readonly z = new Float32Array(MAX);
  readonly px = new Float32Array(MAX);
  readonly pz = new Float32Array(MAX);
  readonly face = new Float32Array(MAX);
  readonly pface = new Float32Array(MAX);
  readonly pose = new Uint8Array(MAX);
  readonly speed = new Float32Array(MAX);
  readonly hp = new Float32Array(MAX);
  /** seconds until a bitten person turns; 0 = healthy */
  readonly turning = new Float32Array(MAX);
  readonly fear = new Float32Array(MAX);
  readonly breath = new Float32Array(MAX);
  readonly cool = new Float32Array(MAX);
  readonly busy = new Float32Array(MAX);
  readonly inside = new Int16Array(MAX); // building id + 1
  readonly squad = new Int16Array(MAX); // squad id, 0 = none
  readonly goalX = new Float32Array(MAX);
  readonly goalZ = new Float32Array(MAX);
  readonly look = new Uint16Array(MAX);
  readonly kills = new Uint16Array(MAX);
  readonly flash = new Float32Array(MAX);
  /** the cured cannot be infected again until this time */
  private readonly safe = new Float32Array(MAX);
  private readonly vx = new Float32Array(MAX);
  private readonly vz = new Float32Array(MAX);
  private readonly target = new Int32Array(MAX);
  /** where someone last got stuck on a car, and for how long */
  private readonly pinX = new Float32Array(MAX);
  private readonly pinZ = new Float32Array(MAX);
  private readonly pin = new Float32Array(MAX);
  top = 0;
  private free: number[] = [];
  private nextUid = 1;
  private nextId = 1;

  readonly b: BState[];
  squads: Squad[] = [];
  barricades: Barricade[] = [];
  sirens: Siren[] = [];
  strikes: Strike[] = [];
  evacs: Evac[] = [];
  flames: Flame[] = [];
  surges: Surge[] = [];
  drops: { x: number; z: number; t: number; squad: number }[] = [];
  readonly cars: { x: number; z: number; r: number; wrecked: boolean; fuse: number }[] = [];
  news: News[] = [];
  fx: Fx[] = [];
  history: { civ: number; zom: number }[] = [];

  count = { civ: 0, inside: 0, zom: 0, sol: 0, bitten: 0, bittenCiv: 0, evacuated: 0, lost: 0, killed: 0, cured: 0, start: 0, peak: 0 };
  readonly level: Level;
  readonly side: Side;
  private readonly rules: (typeof LEVELS)[Level];
  control: Extract<Command, { t: 'control' }> | null = null;

  readonly barAt = new Int16Array(N * N);
  readonly carAt = new Int16Array(N * N);
  private readonly danger = new Float32Array(N * N);
  readonly costZ = new Float32Array(N * N);
  readonly costH = new Float32Array(N * N);
  private readonly costS = new Float32Array(N * N);
  readonly prey = new Field();
  readonly shelter = new Field();
  readonly evacField = new Field();
  private noises: { cell: number; loud: number; t: number }[] = [];
  private headH = new Int32Array(HG * HG);
  private headZ = new Int32Array(HG * HG);
  /** buildings whose door can be reached from a cell */
  private readonly doors = new Map<number, number[]>();
  private waiting = 0;
  private doorAt = 0;
  private link = new Int32Array(MAX);
  private readonly queue: Command[] = [];

  constructor(opts: { seed: number; level?: Level; side?: Side; people?: number }) {
    this.city = generateCity(opts.seed);
    this.rng = new Rng(opts.seed ^ 0x5bd1e995);
    this.level = opts.level ?? 'hard';
    this.side = opts.side ?? 'command';
    const L = this.rules = (this.side === 'plague' ? PLAGUE_LEVELS : LEVELS)[this.level];
    this.supplies = L.bank;
    this.b = this.city.buildings.map((b) => ({ hp: 100, door: this.doorMax(b.kind), inside: 0, infested: 0, burning: 0, gone: false, dark: false, fuse: 0, reveal: 0 }));
    for (const p of this.city.props) {
      if (p.kind !== 'car') continue;
      this.cars.push({ x: p.x, z: p.z, r: p.r, wrecked: false, fuse: 0 });
      for (const s of [-1, 1]) this.carAt[cellOf(p.x + Math.sin(p.r) * s, p.z + Math.cos(p.r) * s)] = this.cars.length;
    }
    for (const b of this.city.buildings) for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const c = b.door + dz * N + dx;
      if (!this.city.solid[c]) this.doors.set(c, [...(this.doors.get(c) ?? []), b.id]);
    }
    this.refreshCost();
    this.populate(opts.people ?? 640);
    this.seedOutbreak(L.start);
    if (this.side !== 'plague') this.planSurges(L.surge);
    this.hash();
    this.fields(true);
    this.recount();
    this.count.start = this.count.civ;
  }

  /** true when the door is stronger than it was built */
  boarded(id: number): boolean { return this.b[id].door > this.doorMax(this.city.buildings[id].kind) + BOARDS * 0.3; }

  private doorMax(kind: string): number { return kind === 'police' ? 160 : kind === 'hospital' ? 110 : kind === 'warehouse' ? 90 : kind === 'shop' ? 40 : 60; }

  get hour(): number { return (HOURS_START + (this.time / GAME_LENGTH) * HOURS) % 24; }
  /** 0 = full day, 1 = deep night */
  get night(): number {
    const p = this.time / GAME_LENGTH;
    return Math.min(1, Math.max(0, p < 0.5 ? (p - 0.03) / 0.15 : (0.99 - p) / 0.12));
  }

  // ---------- setup ----------

  spawn(kind: number, role: number, x: number, z: number): number {
    const i = this.free.length ? this.free.pop()! : this.top < MAX ? this.top++ : -1;
    if (i < 0) return -1;
    this.alive[i] = 1; this.uid[i] = this.nextUid++; this.kind[i] = kind; this.role[i] = role;
    this.x[i] = this.px[i] = x; this.z[i] = this.pz[i] = z;
    this.face[i] = this.pface[i] = this.rng.range(0, 6.28);
    this.hp[i] = kind === Kind.Zom ? ZHP[role] : kind === Kind.Sol ? 3 : 1;
    this.turning[i] = this.fear[i] = this.cool[i] = this.busy[i] = this.flash[i] = 0;
    this.safe[i] = 0;
    this.breath[i] = this.rng.range(5, 10); this.inside[i] = 0; this.squad[i] = 0; this.kills[i] = 0;
    this.look[i] = this.rng.int(0, 65535); this.vx[i] = this.vz[i] = 0; this.speed[i] = 0; this.pose[i] = 0; this.target[i] = -1; this.pin[i] = 0;
    this.goalX[i] = x; this.goalZ[i] = z;
    return i;
  }

  private remove(i: number): void {
    if (!this.alive[i]) return;
    this.alive[i] = 0;
    if (this.inside[i]) { this.b[this.inside[i] - 1].inside--; this.inside[i] = 0; }
    this.free.push(i);
  }

  private openCell(): number {
    for (;;) {
      const c = this.rng.int(0, N * N - 1);
      const g = this.city.ground[c];
      if (!this.city.solid[c] && (g === G.Walk || g === G.Paved || g === G.Grass) && cellX(c) > -HALF + 8 && cellX(c) < HALF - 8) return c;
    }
  }

  private populate(people: number): void {
    const homes = this.city.buildings;
    const room = homes.reduce((s, b) => s + b.capacity, 0);
    for (let n = 0; n < people; n++) {
      if (n < people * 0.66) {
        let pick = this.rng.range(0, room);
        let b = homes[0];
        for (const h of homes) { pick -= h.capacity; if (pick <= 0) { b = h; break; } }
        if (this.b[b.id].inside < b.capacity) {
          const i = this.spawn(Kind.Civ, 0, b.doorX, b.doorZ);
          this.enter(i, b.id);
          continue;
        }
      }
      const c = this.openCell();
      const i = this.spawn(Kind.Civ, 0, cellX(c), cellZ(c));
      this.goalX[i] = this.x[i]; this.goalZ[i] = this.z[i];
    }
    const station = homes.find((b) => b.kind === 'police');
    if (station) for (let k = 0; k < 8; k++) this.spawn(Kind.Sol, SRole.Police, station.doorX + this.rng.range(-2, 2), station.doorZ + this.rng.range(-1, 1));
  }

  private seedOutbreak(n: number): void {
    // away from the middle, so there is a moment to react
    let c = this.openCell();
    for (let t = 0; t < 60; t++) { c = this.openCell(); const d = Math.hypot(cellX(c), cellZ(c)); if (d > 55 && d < 95) break; }
    const x = cellX(c), z = cellZ(c);
    // a few at each of several corners, so that no single air strike ends it
    let gx = x, gz = z;
    for (let k = 0; k < n; k++) {
      if (k % 4 === 0 && k) { const a = this.rng.range(0, 6.28), d = this.rng.range(22, 38); gx = Math.max(12 - HALF, Math.min(HALF - 12, x + Math.cos(a) * d)); gz = Math.max(12 - HALF, Math.min(HALF - 12, z + Math.sin(a) * d)); }
      const p = this.nearOpen(gx + this.rng.range(-4, 4), gz + this.rng.range(-4, 4));
      const i = this.spawn(Kind.Zom, k === 1 ? ZRole.Runner : ZRole.Walker, cellX(p), cellZ(p));
      this.pose[i] = Pose.Rise; this.busy[i] = 1.5;
    }
    this.say('First attacks reported here.', 'bad', x, z);
  }

  private planSurges(scale: number): void {
    const used: { x: number; z: number }[] = [];
    [[0.17, 26], [0.35, 48], [0.54, 64], [0.74, 95]].forEach(([p, n]) => {
      let m = this.rng.pick(this.city.manholes);
      for (let t = 0; t < 30 && used.some((u) => Math.hypot(u.x - m.x, u.z - m.z) < 60); t++) m = this.rng.pick(this.city.manholes);
      used.push(m);
      this.surges.push({ at: p * GAME_LENGTH, x: m.x, z: m.z, n: Math.round(n * scale), warned: false, done: false });
    });
  }

  nearOpen(x: number, z: number): number {
    const c0 = cellOf(x, z);
    if (this.costH[c0] < FAR) return c0;
    const cx = c0 % N, cz = (c0 / N) | 0;
    let best = c0, bd = 1e9;
    for (let r = 1; r < 14; r++) {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const nx = cx + dx, nz = cz + dz;
        if (nx < 1 || nz < 1 || nx >= N - 1 || nz >= N - 1) continue;
        const c = nz * N + nx;
        if (this.costH[c] >= FAR) continue;
        const d = Math.hypot(cellX(c) - x, cellZ(c) - z);
        if (d < bd) { bd = d; best = c; }
      }
      if (bd < 1e9) return best;
    }
    return best;
  }

  // ---------- helpers ----------

  say(text: string, tone: News['tone'], x?: number, z?: number): void {
    this.news.push({ t: this.time, text, tone, x, z });
    if (this.news.length > 80) this.news.shift();
  }
  private emit(k: string, x: number, z: number, a = 0, b = 0, h = 0): void { if (this.fx.length < 1200) this.fx.push({ k, x, z, a, b, h }); }
  private noise(x: number, z: number, loud: number, t = 3): void {
    const cell = this.nearOpen(x, z);
    const same = this.noises.find((n) => n.cell === cell);
    if (same) { same.loud = Math.max(same.loud, loud); same.t = Math.max(same.t, t); } else if (this.noises.length < 40) this.noises.push({ cell, loud, t });
  }

  /** every squad already in the city makes the next one dearer */
  price(t: ToolId): number { return COST[t] + (t === 'rifle' || t === 'flame' || t === 'medic' ? this.squads.length * 8 : 0); }

  passable(c: number): boolean { return this.costH[c] < FAR; }

  private refreshCost(): void {
    const { ground, solid } = this.city;
    for (let c = 0; c < N * N; c++) {
      const x = c % N, z = (c / N) | 0;
      const wall = solid[c] > 0 || ground[c] === G.Water || x < 1 || z < 1 || x >= N - 1 || z >= N - 1;
      const slow = this.carAt[c] ? 9 : 0; // dear enough to walk round a parked car where there is room
      this.costH[c] = wall ? FAR : C + slow;
      this.costZ[c] = wall ? FAR : C + slow + (this.barAt[c] ? 26 : 0);
      this.costS[c] = this.costH[c];
    }
  }

  private hash(): void {
    this.headH.fill(-1); this.headZ.fill(-1);
    for (let i = 0; i < this.top; i++) {
      if (!this.alive[i] || this.inside[i]) continue;
      const h = this.hcell(this.x[i], this.z[i]);
      const head = this.kind[i] === Kind.Zom ? this.headZ : this.headH;
      this.link[i] = head[h]; head[h] = i;
    }
  }
  private hcell(x: number, z: number): number {
    const hx = Math.min(HG - 1, Math.max(0, ((x + HALF) / 4) | 0)), hz = Math.min(HG - 1, Math.max(0, ((z + HALF) / 4) | 0));
    return hz * HG + hx;
  }
  /** visit everyone in the open within r of a point; who: 1 = people, 2 = infected, 3 = both */
  near(x: number, z: number, r: number, visit: (i: number, d2: number) => void, who = 3): void {
    const x0 = Math.max(0, ((x - r + HALF) / 4) | 0), x1 = Math.min(HG - 1, ((x + r + HALF) / 4) | 0);
    const z0 = Math.max(0, ((z - r + HALF) / 4) | 0), z1 = Math.min(HG - 1, ((z + r + HALF) / 4) | 0);
    const r2 = r * r;
    for (let hz = z0; hz <= z1; hz++) for (let hx = x0; hx <= x1; hx++) {
      for (let pass = 1; pass <= 2; pass++) {
        if (!(who & pass)) continue;
        for (let i = (pass === 1 ? this.headH : this.headZ)[hz * HG + hx]; i >= 0; i = this.link[i]) {
          if (!this.alive[i] || this.inside[i]) continue;
          const dx = this.x[i] - x, dz = this.z[i] - z, d2 = dx * dx + dz * dz;
          if (d2 <= r2) visit(i, d2);
        }
      }
    }
  }
  private nearest(x: number, z: number, r: number, who: number, ok: (i: number) => boolean): number {
    let best = -1, bd = 1e9;
    this.near(x, z, r, (i, d2) => { if (d2 < bd && ok(i)) { bd = d2; best = i; } }, who);
    return best;
  }

  clear(x0: number, z0: number, x1: number, z1: number): boolean {
    const d = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.ceil(d / 1);
    for (let k = 1; k < n; k++) if (this.city.solid[cellOf(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n)]) return false;
    return true;
  }

  private enter(i: number, id: number): void {
    this.inside[i] = id + 1; this.b[id].inside++;
    this.vx[i] = this.vz[i] = 0; this.busy[i] = this.rng.range(12, 60); this.fear[i] = 0;
  }
  private leave(i: number, scared: number): void {
    const id = this.inside[i] - 1;
    if (id < 0) return;
    const b = this.city.buildings[id];
    this.inside[i] = 0; this.b[id].inside--;
    this.x[i] = this.px[i] = b.doorX + this.rng.range(-0.8, 0.8); this.z[i] = this.pz[i] = b.doorZ + this.rng.range(-0.8, 0.8);
    this.goalX[i] = this.x[i]; this.goalZ[i] = this.z[i];
    this.fear[i] = scared; this.busy[i] = 0; this.breath[i] = this.rng.range(5, 10);
  }

  // ---------- harm ----------

  private bite(i: number, by: number): void {
    if (this.kind[i] === Kind.Sol && --this.hp[i] > 0) { this.flash[i] = 0.25; this.emit('blood', this.x[i], this.z[i], 0.5); return; }
    if (this.turning[i] > 0 || this.safe[i] > this.time) return;
    this.turning[i] = this.rng.range(7, 13) * this.rules.turn;
    this.fear[i] = 12; this.flash[i] = 0.3;
    if (by >= 0) { this.kills[by]++; this.busy[by] = this.role[by] === ZRole.Brute ? 0.4 : 1.1; }
    this.biomass += 3;
    this.emit('bite', this.x[i], this.z[i], this.kind[i]);
  }

  private turn(i: number): void {
    const wasIn = this.inside[i];
    if (wasIn) this.b[wasIn - 1].inside--;
    this.inside[i] = 0;
    if (this.kind[i] === Kind.Sol) this.say('A soldier has turned.', 'bad', this.x[i], this.z[i]);
    const roll = this.rng.next();
    const late = this.time / GAME_LENGTH;
    this.role[i] = roll < 0.1 + late * 0.12 ? ZRole.Runner : roll > 0.985 ? ZRole.Screamer : roll > 0.97 ? ZRole.Brute : ZRole.Walker;
    this.kind[i] = Kind.Zom; this.hp[i] = ZHP[this.role[i]]; this.turning[i] = 0; this.squad[i] = 0; this.fear[i] = 0;
    this.pose[i] = Pose.Rise; this.busy[i] = 1.2; this.kills[i] = 0; this.count.lost++;
    if (wasIn) this.b[wasIn - 1].infested++, this.remove(i);
    else this.emit('turn', this.x[i], this.z[i]);
  }

  hurtZombie(i: number, dmg: number, by: number, dx = 0, dz = 0): void {
    if (this.role[i] === ZRole.Brute && by >= 0 && this.role[by] !== SRole.Flame) dmg *= 0.4; // bullets hardly slow a brute
    this.hp[i] -= dmg; this.flash[i] = 0.12;
    if (this.role[i] !== ZRole.Brute) { this.vx[i] += dx * 5; this.vz[i] += dz * 5; }
    if (this.hp[i] > 0) { this.emit('hit', this.x[i], this.z[i], dx, dz); return; }
    this.count.killed++;
    if (by >= 0) { this.kills[by]++; const s = this.squads.find((q) => q.id === this.squad[by]); if (s) s.kills++; }
    this.emit('die', this.x[i], this.z[i], this.face[i], this.kind[i] * 4096 + this.role[i] * 65536 + (this.look[i] & 4095), Math.atan2(dx, dz));
    this.remove(i);
  }

  private killHuman(i: number, dx = 0, dz = 0): void {
    this.count.lost++;
    this.emit('die', this.x[i], this.z[i], this.face[i], this.kind[i] * 4096 + this.role[i] * 65536 + (this.look[i] & 4095), Math.atan2(dx, dz));
    this.remove(i);
  }

  private explode(x: number, z: number, r: number, power: number): void {
    this.emit('boom', x, z, r);
    this.noise(x, z, 34, 6);
    const hit: number[] = [];
    this.near(x, z, r, (i) => hit.push(i));
    for (const i of hit) {
      const dx = this.x[i] - x, dz = this.z[i] - z, d = Math.hypot(dx, dz) + 0.01;
      if (this.kind[i] === Kind.Zom) this.hurtZombie(i, power >= 1 ? 99 : power * (1.3 - d / r) * 30, -1, dx / d, dz / d);
      else if (d < r * 0.85) this.killHuman(i, dx / d, dz / d);
    }
    for (const b of this.city.buildings) {
      const dx = Math.max(Math.abs(b.x - x) - b.w / 2, 0), dz = Math.max(Math.abs(b.z - z) - b.d / 2, 0), d = Math.hypot(dx, dz);
      if (d < r) this.hurtBuilding(b.id, power * 130 * (1 - d / (r * 1.1)));
    }
    for (const b of this.barricades) if (Math.hypot(b.x - x, b.z - z) < r + b.len / 3) b.hp -= power * 200;
    for (const c of this.cars) if (!c.wrecked && Math.hypot(c.x - x, c.z - z) < r) c.fuse = c.fuse || this.rng.range(0.1, 0.7);
    if (power > 0.6) for (let k = 0; k < 4; k++) this.ignite(x + this.rng.range(-r, r) * 0.6, z + this.rng.range(-r, r) * 0.6, 7);
  }

  private ignite(x: number, z: number, t: number): void {
    const c = cellOf(x, z);
    if (this.city.ground[c] === G.Water || this.flames.length > 90) return;
    const same = this.flames.find((f) => Math.hypot(f.x - x, f.z - z) < 1.3);
    if (same) { same.t = Math.max(same.t, t); return; }
    this.flames.push({ x, z, t, b: 0 });
  }

  hurtBuilding(id: number, dmg: number): void {
    const s = this.b[id];
    if (s.gone) return;
    s.hp -= dmg;
    if (s.hp <= 0) this.collapse(id);
    else if (s.hp < 60 && !s.burning && dmg > 5) s.burning = 0.01;
  }

  private collapse(id: number): void {
    const s = this.b[id], b = this.city.buildings[id];
    s.gone = true; s.burning = 0; s.infested = 0;
    let lost = 0;
    for (let i = 0; i < this.top; i++) if (this.alive[i] && this.inside[i] === id + 1) {
      if (this.rng.chance(0.35)) this.leave(i, 10); else { this.count.lost++; lost++; this.remove(i); }
    }
    s.inside = 0;
    for (let i = 0; i < this.top; i++) if (this.alive[i] && this.inside[i] === id + 1) s.inside++;
    for (let z = b.cz; z < b.cz + b.cd; z++) for (let x = b.cx; x < b.cx + b.cw; x++) this.city.solid[z * N + x] = 0;
    this.refreshCost();
    this.emit('collapse', b.x, b.z, id, b.h, Math.max(b.w, b.d));
    this.noise(b.x, b.z, 30, 6);
    if (lost) this.say(`${NAMES[b.kind]} collapsed with ${lost} inside.`, 'bad', b.x, b.z);
  }

  // ---------- orders ----------

  send(c: Command): void { this.queue.push(c); }

  /** the wall a barricade would make here, or null where the gap is too wide */
  barricadeSpan(x: number, z: number): { cells: number[]; alongX: boolean } | null {
    const c0 = cellOf(x, z);
    if (!this.passable(c0) || this.barAt[c0]) return null;
    let best: { cells: number[]; alongX: boolean } | null = null;
    for (const alongX of [true, false]) {
      const cells = [c0];
      const step = alongX ? 1 : N;
      let ok = true;
      for (const dir of [step, -step]) {
        for (let c = c0 + dir, n = 0; ; c += dir) {
          if (!this.passable(c) || this.barAt[c]) break;
          cells.push(c);
          if (++n > 12) { ok = false; break; }
        }
      }
      if (ok && cells.length <= 13 && (!best || cells.length < best.cells.length)) best = { cells: cells.sort((a, b) => a - b), alongX };
    }
    return best;
  }

  /** null when the order is fine, otherwise the reason in plain words */
  problem(tool: ToolId, x: number, z: number): string | null {
    // each side has its own purse, whoever is asking: the computer commander also checks its orders here
    const plague = PLAGUE.has(tool);
    if ((plague ? this.biomass : this.supplies) < this.price(tool)) return `Needs ${this.price(tool)} ${plague ? 'biomass' : 'supplies'}`;
    if (!(Math.abs(x) <= HALF - 3 && Math.abs(z) <= HALF - 3)) return 'Outside the city';
    if (tool === 'barricade' && !this.barricadeSpan(x, z)) return 'Too wide to block here';
    if (tool === 'evac') {
      if (this.evacs.length >= 2) return 'Only two landing zones at once';
      const c = cellOf(x, z);
      let open = 0;
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) if (this.costH[c + dz * N + dx] < FAR) open++;
      if (open < 20) return 'Needs open ground to land';
    }
    if ((tool === 'rifle' || tool === 'flame' || tool === 'medic') && this.squads.length >= 8) return 'Eight squads is the limit';
    if ((tool === 'infect') && this.nearest(x, z, 7, 1, (i) => this.kind[i] === Kind.Civ && !this.turning[i]) < 0) return 'No one in the open here';
    if ((tool === 'runners' || tool === 'brute' || tool === 'screamer') && this.nearest(x, z, MUTATE_R, 2, (i) => this.kind[i] === Kind.Zom && this.role[i] === 0) < 0) return 'Needs walkers nearby';
    return null;
  }

  private obey(c: Command, boss = false): void {
    if (this.over) return;
    // a player can only use their own side's tools
    if (!boss && PLAGUE.has((c.t === 'squad' ? c.type : c.t) as ToolId) !== (this.side === 'plague') && (c.t === 'squad' || c.t in COST)) return;
    // the defence belongs to the commander unless the player is saving the city
    if (!boss && this.side !== 'command' && (c.t === 'lockdown' || c.t === 'move' || c.t === 'removeEvac')) return;
    switch (c.t) {
      case 'lockdown': if (this.lockdown !== c.on) { this.lockdown = c.on; this.say(c.on ? 'Lockdown. Doors are being braced.' : 'Lockdown lifted. People are moving again.', 'info'); } return;
      case 'removeEvac': this.evacs = this.evacs.filter((e) => e.id !== c.id); return;
      case 'control': this.control = c; return;
      case 'release': this.control = null; return;
      case 'move': {
        const s = this.squads.find((q) => q.id === c.squad);
        if (s && Number.isFinite(c.x) && Number.isFinite(c.z)) this.orderSquad(s, c.x, c.z);
        return;
      }
      case 'squad': if (this.problem(c.type, c.x, c.z)) return; this.pay(c.type); this.dropSquad(c.type, c.x, c.z); return;
      default: break;
    }
    if (this.problem(c.t, c.x, c.z)) return;
    this.pay(c.t);
    const { x, z } = c;
    if (c.t === 'barricade') {
      const span = this.barricadeSpan(x, z)!;
      const id = this.nextId++;
      let sx = 0, sz = 0;
      for (const cell of span.cells) { this.barAt[cell] = id; sx += cellX(cell); sz += cellZ(cell); }
      const n = span.cells.length;
      this.barricades.push({ id, cells: span.cells, hp: 800, max: 800, x: sx / n, z: sz / n, alongX: span.alongX, len: n * C, age: 0 });
      for (const b of this.city.buildings) if (Math.hypot(b.doorX - sx / n, b.doorZ - sz / n) < BOARD_R && !this.b[b.id].infested) this.b[b.id].door = Math.max(this.b[b.id].door, this.doorMax(b.kind) + BOARDS);
      this.refreshCost();
      this.emit('build', sx / n, sz / n, n * C, span.alongX ? 1 : 0);
    } else if (c.t === 'siren' || c.t === 'howl') this.sirens.push({ id: this.nextId++, x, z, t: 22, howl: c.t === 'howl' });
    else if (c.t === 'strike') { this.strikes.push({ x, z, t: 3.2 }); this.emit('strike', x, z); }
    else if (c.t === 'evac') { this.evacs.push({ id: this.nextId++, x, z, phase: 'coming', t: 7, aboard: 0, saved: 0 }); this.say('Landing zone set. People nearby will make for it.', 'info', x, z); }
    else if (c.t === 'infect') { const i = this.nearest(x, z, 7, 1, (k) => this.kind[k] === Kind.Civ && !this.turning[k]); if (i >= 0) { this.bite(i, -1); this.turning[i] = 4; } }
    else if (c.t === 'blackout') {
      for (const b of this.city.buildings) if (Math.hypot(b.x - x, b.z - z) < BLACKOUT_R) this.b[b.id].dark = true;
      this.emit('blackout', x, z, BLACKOUT_R);
    } else {
      const want = c.t === 'runners' ? 8 : 1, role = c.t === 'runners' ? ZRole.Runner : c.t === 'brute' ? ZRole.Brute : ZRole.Screamer;
      for (let k = 0; k < want; k++) {
        const i = this.nearest(x, z, MUTATE_R, 2, (q) => this.kind[q] === Kind.Zom && this.role[q] === 0);
        if (i < 0) break;
        this.role[i] = role; this.hp[i] = ZHP[role]; this.emit('turn', this.x[i], this.z[i]);
      }
    }
  }

  private pay(tool: ToolId): void { if (PLAGUE.has(tool)) this.biomass -= COST[tool]; else this.supplies -= this.price(tool); }
  /** orders from the computer commander, which spends supplies even when the player is the infection */
  asCommander(c: Command): void { this.obey(c, true); }

  private dropSquad(type: SquadType, x: number, z: number): void {
    const c = this.nearOpen(x, z);
    const s: Squad = { id: this.nextId++, type, x: cellX(c), z: cellZ(c), members: [], field: new Field(), goal: c, arriving: 3.5, size: type === 'rifle' ? 5 : 3, kills: 0 };
    this.squads.push(s);
    this.drops.push({ x: s.x, z: s.z, t: 3.5, squad: s.id });
    this.pathSquad(s);
  }
  private pathSquad(s: Squad): void { s.field.begin(); s.field.seed(s.goal, 0); s.field.run(this.costS); }
  private orderSquad(s: Squad, x: number, z: number): void { s.goal = this.nearOpen(x, z); s.x = cellX(s.goal); s.z = cellZ(s.goal); this.pathSquad(s); }

  // ---------- step ----------

  step(): void {
    for (const c of this.queue) this.obey(c);
    this.queue.length = 0;
    if (this.over) return;
    this.tick++;
    this.time += DT;
    const L = this.rules;
    this.supplies = Math.min(400, this.supplies + DT * L.income * (this.lockdown ? 0.65 : 1.05));
    this.biomass = Math.min(400, this.biomass + DT);
    this.px.set(this.x); this.pz.set(this.z); this.pface.set(this.face);
    this.fields();
    this.hash();
    this.world();
    if (this.control) {
      const i = this.indexOf(this.control.uid);
      if (i < 0) this.control = null;
      else if (this.inside[i] && this.control.act && this.time > this.doorAt) { this.leave(i, 0); this.doorAt = this.time + 0.8; }
    }
    if (this.tick % 15 === 0) this.indoors();
    for (let i = 0; i < this.top; i++) {
      if (!this.alive[i] || this.inside[i]) continue;
      if (this.kind[i] === Kind.Civ) this.civ(i); else if (this.kind[i] === Kind.Zom) this.zombie(i); else this.soldier(i);
      if (this.alive[i] && !this.inside[i]) this.move(i);
    }
    if (this.tick % 10 === 0) { this.recount(); this.judge(); }
    if (this.tick % 60 === 0) this.history.push({ civ: this.count.civ + this.count.evacuated, zom: this.count.zom });
  }

  /** each map is refreshed a few times a second, on different ticks so no frame pays for all of them */
  private fields(all = false): void {
    const turn = this.tick % 16;
    if (all || turn % 8 === 0) this.updatePrey();
    if (all || turn === 4) {
      this.shelter.begin();
      for (const b of this.city.buildings) {
        const s = this.b[b.id];
        if (!s.gone && !s.burning && !s.infested && s.inside < b.capacity) this.shelter.seed(b.door, s.reveal > 0 ? 40 : 0);
      }
      this.shelter.run(this.costH, 300);
    }
    if (all || turn === 12) {
      this.waiting = 0;
      this.evacField.begin();
      for (const e of this.evacs) {
        this.evacField.seed(this.nearOpen(e.x, e.z), 0);
        this.near(e.x, e.z, 14, (i) => { if (this.kind[i] === Kind.Civ) this.waiting++; }, 1);
      }
      this.evacField.run(this.costH, 300);
    }
  }

  private updatePrey(): void {
    const dg = this.danger;
    dg.fill(0);
    this.prey.begin();
    for (let i = 0; i < this.top; i++) {
      if (!this.alive[i] || this.inside[i]) continue;
      const c = cellOf(this.x[i], this.z[i]);
      if (this.kind[i] === Kind.Zom) {
        const cx = c % N, cz = (c / N) | 0;
        for (let nz = Math.max(0, cz - 3); nz <= Math.min(N - 1, cz + 3); nz++) for (let nx = Math.max(0, cx - 3); nx <= Math.min(N - 1, cx + 3); nx++) {
          dg[nz * N + nx] = Math.min(60, dg[nz * N + nx] + 9 - ((nx - cx) ** 2 + (nz - cz) ** 2) * 0.4);
        }
      } else if (!this.turning[i]) this.prey.seed(c, this.fear[i] > 1 ? 0 : 5);
    }
    for (const b of this.city.buildings) {
      const s = this.b[b.id];
      if (!s.gone && s.inside > 0) this.prey.seed(b.door, (this.lockdown ? 30 : 22) - Math.min(10, s.inside * 0.3));
    }
    for (const n of this.noises) this.prey.seed(n.cell, 30 - n.loud);
    for (const s of this.sirens) this.prey.seed(this.nearOpen(s.x, s.z), -SIREN_PULL);
    this.prey.run(this.costZ, 95);
    for (let c = 0; c < dg.length; c++) this.costH[c] = this.costS[c] >= FAR ? FAR : this.costS[c] + dg[c];
    for (const f of this.flames) { const c = cellOf(f.x, f.z); if (this.costH[c] < FAR) this.costH[c] += 60; }
  }

  private world(): void {
    const t = this.time;
    for (const n of this.noises) n.t -= DT;
    if (this.tick % 30 === 0) this.noises = this.noises.filter((n) => n.t > 0);
    for (const s of this.sirens) { s.t -= DT; if (this.tick % 20 === 0) this.emit('siren', s.x, s.z); }
    if (this.sirens.some((s) => s.t <= 0)) this.sirens = this.sirens.filter((s) => s.t > 0);
    for (const s of this.strikes) { s.t -= DT; if (s.t <= 0) { this.emit('bigboom', s.x, s.z); this.explode(s.x, s.z, STRIKE_R, 1); } }
    if (this.strikes.some((s) => s.t <= 0)) this.strikes = this.strikes.filter((s) => s.t > 0);
    this.cars.forEach((c) => {
      if (!c.wrecked && c.fuse > 0 && (c.fuse -= DT) <= 0) { c.wrecked = true; this.explode(c.x, c.z, 5, 0.35); this.ignite(c.x, c.z, 14); }
    });
    for (const d of this.drops) {
      d.t -= DT;
      if (d.t > 0) continue;
      const s = this.squads.find((q) => q.id === d.squad)!;
      s.arriving = 0;
      const role = s.type === 'rifle' ? SRole.Rifle : s.type === 'flame' ? SRole.Flame : SRole.Medic;
      for (let k = 0; k < s.size; k++) {
        const c = this.nearOpen(d.x + Math.cos(k * 1.3) * 2, d.z + Math.sin(k * 1.3) * 2);
        const i = this.spawn(Kind.Sol, role, cellX(c), cellZ(c));
        if (i >= 0) { this.squad[i] = s.id; s.members.push(i); }
      }
      this.emit('land', d.x, d.z);
    }
    if (this.drops.length && this.drops[0].t <= 0) this.drops = this.drops.filter((d) => d.t > 0);
    if (this.tick % 5 === 0) {
      for (const s of this.squads) s.members = s.members.filter((i) => this.alive[i] && this.squad[i] === s.id);
      const lost = this.squads.filter((s) => !s.members.length && s.arriving <= 0);
      if (lost.length) { for (const s of lost) this.say('A squad has been wiped out.', 'bad', s.x, s.z); this.squads = this.squads.filter((s) => !lost.includes(s)); }
    }
    let broke = false;
    for (const b of this.barricades) {
      b.age += DT;
      if (b.hp <= 0) { broke = true; for (const c of b.cells) this.barAt[c] = 0; this.emit('break', b.x, b.z, b.len, b.alongX ? 1 : 0); this.say('A barricade has given way.', 'bad', b.x, b.z); }
    }
    if (broke) { this.barricades = this.barricades.filter((b) => b.hp > 0); this.refreshCost(); }

    for (const s of this.surges) {
      if (!s.warned && t > s.at - 16) { s.warned = true; this.say('Movement in the sewers. They will surface here soon.', 'bad', s.x, s.z); this.emit('warn', s.x, s.z); }
      if (!s.done && t > s.at) {
        s.done = true;
        this.emit('surge', s.x, s.z);
        s.left = s.n;
        this.say(`${s.n} infected are breaking out of the sewers.`, 'bad', s.x, s.z);
      }
      // they climb out one after another, so an air strike on the spot cannot catch them all
      while (s.left && s.n - s.left <= ((t - s.at) / SURGE_TIME) * s.n) {
        const k = s.n - s.left--;
        const c = this.nearOpen(s.x + this.rng.range(-5, 5), s.z + this.rng.range(-5, 5));
        const r = this.rng.next();
        const i = this.spawn(Kind.Zom, k === 0 && s.n > 18 ? ZRole.Brute : k === 1 ? ZRole.Screamer : r < 0.25 ? ZRole.Runner : ZRole.Walker, cellX(c), cellZ(c));
        if (i >= 0) { this.pose[i] = Pose.Rise; this.busy[i] = this.rng.range(0.8, 2); }
      }
    }

    this.evacuate();
    this.burn();
  }

  private evacuate(): void {
    for (const e of this.evacs) {
      e.t -= DT;
      if (e.phase === 'loading') {
        if (this.tick % 7 === 0 && e.aboard < 16) {
          const i = this.nearest(e.x, e.z, 7.5, 1, (k) => this.kind[k] === Kind.Civ && !this.turning[k]);
          if (i >= 0) { this.remove(i); e.aboard++; e.saved++; this.count.evacuated++; this.supplies = Math.min(400, this.supplies + 0.9); this.emit('board', e.x, e.z); }
        }
        if (this.tick % 30 === 0) this.noise(e.x, e.z, 16, 1.5);
        if (e.t <= 0 || e.aboard >= 16) { e.phase = 'away'; e.t = 9; if (e.aboard) this.say(`${e.aboard} ${e.aboard === 1 ? 'person' : 'people'} flown out.`, 'good', e.x, e.z); e.aboard = 0; }
      } else if (e.t <= 0) {
        if (e.phase === 'away') { e.phase = 'coming'; e.t = 4; } else { e.phase = 'loading'; e.t = 9; }
      }
    }
  }

  private burn(): void {
    for (const f of this.flames) f.t -= DT;
    if (this.tick % 10 === 0) {
      for (const f of this.flames) {
        const hit: number[] = [];
        this.near(f.x, f.z, 1.8, (i) => hit.push(i));
        for (const i of hit) if (this.kind[i] === Kind.Zom) this.hurtZombie(i, 0.9, -1); else if (this.rng.chance(0.05)) this.killHuman(i);
      }
      this.flames = this.flames.filter((f) => f.t > 0);
    }
    if (this.tick % 30 !== 0) return;
    for (const b of this.city.buildings) {
      const s = this.b[b.id];
      if (s.gone) continue;
      if (s.reveal > 0) s.reveal--;
      if (s.burning > 0) {
        s.burning += 1; s.hp -= 2.1;
        if (this.rng.chance(0.02)) {
          const o = this.city.buildings.find((q) => q.id !== b.id && !this.b[q.id].burning && !this.b[q.id].gone && Math.abs(q.x - b.x) < (q.w + b.w) / 2 + 3.5 && Math.abs(q.z - b.z) < (q.d + b.d) / 2 + 3.5);
          if (o) this.b[o.id].burning = 0.01;
        }
        if (s.hp <= 0) this.collapse(b.id);
      } else if (this.flames.some((f) => Math.abs(f.x - b.x) < b.w / 2 + 1.5 && Math.abs(f.z - b.z) < b.d / 2 + 1.5) && this.rng.chance(0.05)) s.burning = 0.01;
    }
  }

  /** what happens behind closed doors, twice a second */
  private indoors(): void {
    const outAtRisk = this.count.zom > 0;
    for (let i = 0; i < this.top; i++) {
      if (!this.alive[i] || !this.inside[i]) continue;
      const id = this.inside[i] - 1, b = this.city.buildings[id], s = this.b[id];
      this.busy[i] -= 0.5;
      if (this.turning[i] > 0 && (this.turning[i] -= 0.5) <= 0) { this.turn(i); continue; }
      if (this.kind[i] !== Kind.Civ) continue;
      if (this.control?.uid === this.uid[i] && s.infested === 0 && s.burning < 2) continue;
      if (s.burning > 2 && this.rng.chance(0.3)) { this.leave(i, 8); continue; }
      if (s.infested > 0) {
        if (this.turning[i]) continue;
        if (this.safe[i] > this.time) { if (this.rng.chance(0.2)) this.leave(i, 12); continue; } // cured in time, so get out
        const roll = this.rng.next();
        if (roll < Math.min(0.5, (s.infested / (s.inside + 1)) * 0.5)) { this.turning[i] = this.rng.range(2, 5); this.biomass += 3; }
        else if (roll > 0.88) this.leave(i, 12);
        continue;
      }
      const dangerHere = this.danger[b.door];
      if (this.evacs.length && this.waiting < 45 * this.evacs.length && !this.lockdown && dangerHere < 2 && this.evacField.dist[b.door] < 150 && this.rng.chance(0.045)) { this.leave(i, 0); continue; }
      if (!this.lockdown && this.busy[i] <= 0 && dangerHere < 1) { if (outAtRisk && this.rng.chance(0.75)) this.busy[i] = this.rng.range(8, 30); else this.leave(i, 0); }
    }
    for (const b of this.city.buildings) {
      const s = this.b[b.id];
      if (s.gone) continue;
      if (s.infested > 0) {
        s.reveal = 20;
        if (s.inside === 0 || this.rng.chance(0.06)) {
          const n = Math.min(s.infested, 2);
          for (let k = 0; k < n; k++) {
            s.infested--;
            const r = this.rng.next();
            const i = this.spawn(Kind.Zom, r < 0.14 ? ZRole.Runner : r > 0.99 ? ZRole.Brute : ZRole.Walker, b.doorX + this.rng.range(-0.7, 0.7), b.doorZ + this.rng.range(-0.7, 0.7));
            if (i < 0) s.infested++;
          }
          this.emit('door', b.doorX, b.doorZ);
          if (s.infested === 0 && s.inside === 0) s.door = this.doorMax(b.kind) * 0.5;
        }
      } else if (s.door < this.doorMax(b.kind) * (this.lockdown ? 2 : 1) && s.inside > 0 && this.danger[b.door] < 2) s.door += this.lockdown ? 2.5 : 1;
    }
  }

  private wish(i: number, tx: number, tz: number, sp: number): void {
    const dx = tx - this.x[i], dz = tz - this.z[i], d = Math.hypot(dx, dz);
    if (d < 0.05) return;
    this.vx[i] += (dx / d) * sp; this.vz[i] += (dz / d) * sp;
  }
  private follow(i: number, f: Field, sp: number, cost: Float32Array): number {
    const c = cellOf(this.x[i], this.z[i]);
    const n = f.next(c, cost);
    if (n === c) return c;
    // look one step further for smoother lines, but keep to the cells beside a parked car: the short cut runs into it
    const m = f.next(n, cost);
    const dx = (n % N) - (c % N), dz = ((n / N) | 0) - ((c / N) | 0);
    if (this.carAt[m] || this.carAt[c + dx] || this.carAt[c + dz * N]) {
      const side = dx && dz && !this.carAt[n] ? (this.carAt[c + dx] ? c + dz * N : this.carAt[c + dz * N] ? c + dx : n) : n;
      this.wish(i, cellX(side), cellZ(side), sp);
      return n;
    }
    this.wish(i, (cellX(n) + cellX(m)) / 2, (cellZ(n) + cellZ(m)) / 2, sp);
    return n;
  }

  private steered(i: number): boolean {
    const k = this.control;
    if (!k || k.uid !== this.uid[i]) return false;
    const kind = this.kind[i];
    const top = kind === Kind.Civ ? (this.breath[i] > 0 ? SPEED.civRun * 1.15 : SPEED.civTired) : kind === Kind.Sol ? SPEED.sol * 1.25 : SPEED.zom[this.role[i]] * 1.45;
    const len = Math.hypot(k.mx, k.mz);
    const sp = top * (k.run ? 1 : 0.6);
    if (kind === Kind.Civ) this.breath[i] = Math.min(10, this.breath[i] + (k.run && len > 0.1 ? -DT : DT * 1.4));
    if (len > 0.1 && this.busy[i] <= 0) { this.vx[i] += (k.mx / len) * sp * Math.min(1, len); this.vz[i] += (k.mz / len) * sp * Math.min(1, len); }
    this.pose[i] = len > 0.1 ? (k.run ? Pose.Run : Pose.Walk) : Pose.Stand;
    if (kind === Kind.Civ && k.act && this.time > this.doorAt) {
      const c = cellOf(this.x[i], this.z[i]);
      const home = this.city.buildings.find((b) => !this.b[b.id].gone && !this.b[b.id].infested && this.b[b.id].inside < b.capacity && (b.door === c || Math.hypot(b.doorX - this.x[i], b.doorZ - this.z[i]) < 2.6));
      if (home) { this.enter(i, home.id); this.doorAt = this.time + 0.8; }
    }
    return true;
  }

  private civ(i: number): void {
    this.vx[i] = this.vz[i] = 0;
    if (this.flash[i] > 0) this.flash[i] -= DT;
    if (this.turning[i] > 0 && (this.turning[i] -= DT) <= 0) { this.turn(i); return; }
    if (this.steered(i)) return;
    if ((this.tick + i) % 7 === 0) {
      const t = this.nearest(this.x[i], this.z[i], 15, 2, (k) => this.kind[k] === Kind.Zom);
      this.target[i] = t;
      if (t >= 0 && this.clear(this.x[i], this.z[i], this.x[t], this.z[t])) {
        if (this.fear[i] < 2) this.emit('scream', this.x[i], this.z[i]);
        this.fear[i] = 7;
        this.near(this.x[i], this.z[i], 7, (k) => { if (this.kind[k] === Kind.Civ && this.fear[k] < 3) this.fear[k] = 4; });
      }
    }
    const scared = this.fear[i] > 0;
    if (scared) this.fear[i] -= DT;
    const running = scared && this.breath[i] > 0;
    this.breath[i] = Math.min(10, this.breath[i] + (scared ? -DT : DT * 0.8));
    const sp = scared ? (running ? SPEED.civRun : SPEED.civTired) : SPEED.civWalk;
    this.pose[i] = scared ? Pose.Run : Pose.Walk;
    const c = cellOf(this.x[i], this.z[i]);

    if (this.turning[i] > 0) {
      // the bitten look for a medic, or just run
      const m = this.nearest(this.x[i], this.z[i], 26, 1, (k) => this.kind[k] === Kind.Sol && this.role[k] === SRole.Medic);
      if (m >= 0 && this.clear(this.x[i], this.z[i], this.x[m], this.z[m])) this.wish(i, this.x[m], this.z[m], Math.hypot(this.x[m] - this.x[i], this.z[m] - this.z[i]) > 1.5 ? sp : 0.1);
      else if (this.turning[i] > 3) this.wander(i, sp * 0.8); else this.pose[i] = Pose.Stand;
      return;
    }
    const evac = this.evacs.length > 0 && !this.lockdown ? this.evacField.dist[c] : FAR;
    const door = this.shelter.dist[c];
    if (evac < 150 && (!scared || evac < door * 1.6 + 12)) {
      const boarding = evac < 14 && this.evacs.some((e) => e.phase === 'loading' && Math.hypot(e.x - this.x[i], e.z - this.z[i]) < 14);
      if (evac < (boarding ? 3 : 7 + Math.sqrt(this.waiting) * 0.6)) { this.pose[i] = Pose.Stand; if (this.rng.chance(0.02)) this.face[i] += this.rng.range(-1, 1); return; }
      this.follow(i, this.evacField, scared ? sp : 2.9, this.costH);
      if (!scared) this.pose[i] = Pose.Run;
    } else if ((scared || this.lockdown || this.time > 22) && door < FAR) {
      // a door that was broken into lately counts as far away, so also go in on reaching the end of the trail
      if (door < 3 || this.follow(i, this.shelter, scared ? sp : 2.6, this.costH) === c) { this.home(i, c); return; }
    } else this.wander(i, sp);
    const t = this.target[i];
    if (scared && t >= 0 && this.alive[t] && this.kind[t] === Kind.Zom) {
      const dx = this.x[i] - this.x[t], dz = this.z[i] - this.z[t], d = Math.hypot(dx, dz) + 0.01;
      if (d < 6) { this.vx[i] += (dx / d) * sp * 0.9; this.vz[i] += (dz / d) * sp * 0.9; }
    }
  }

  private home(i: number, c: number): void {
    const ok = (id: number): boolean => { const s = this.b[id]; return !s.gone && !s.infested && !s.burning && s.inside < this.city.buildings[id].capacity; };
    const near = this.doors.get(c)?.filter(ok);
    if (near?.length) this.enter(i, near.find((id) => this.city.buildings[id].door === c) ?? near[0]);
  }

  private wander(i: number, sp: number): void {
    if (Math.hypot(this.goalX[i] - this.x[i], this.goalZ[i] - this.z[i]) < 1.5 || this.rng.chance(0.004)) {
      for (let k = 0; k < 6; k++) {
        const a = this.rng.range(0, 6.28), d = this.rng.range(6, 22);
        const x = this.x[i] + Math.cos(a) * d, z = this.z[i] + Math.sin(a) * d;
        const c = cellOf(x, z);
        if (Math.abs(x) > HALF - 4 || Math.abs(z) > HALF - 4 || !this.passable(c) || (k < 4 && this.kind[i] === Kind.Civ && this.city.ground[c] === G.Road)) continue;
        if (!this.clear(this.x[i], this.z[i], x, z)) continue;
        this.goalX[i] = x; this.goalZ[i] = z; break;
      }
    }
    this.wish(i, this.goalX[i], this.goalZ[i], sp);
  }

  private zombie(i: number): void {
    this.vx[i] *= 0.6; this.vz[i] *= 0.6;
    if (this.flash[i] > 0) this.flash[i] -= DT;
    if (this.busy[i] > 0) { this.busy[i] -= DT; if (this.pose[i] !== Pose.Rise) this.pose[i] = Pose.Attack; return; }
    if (this.cool[i] > 0) this.cool[i] -= DT;
    const role = this.role[i];
    // a howl also drives on whoever hears it close by
    const driven = this.sirens.some((q) => q.howl && Math.abs(q.x - this.x[i]) < HOWL_R && Math.abs(q.z - this.z[i]) < HOWL_R) ? 1.45 : 1;
    const sp = driven * SPEED.zom[role] * (1 + this.night * 0.18) * this.rules.speed * (0.88 + (this.look[i] & 63) / 260);
    const steered = this.steered(i);
    if ((this.tick + i) % 5 === 0 || steered) {
      const t = this.nearest(this.x[i], this.z[i], steered ? 2.2 : 13, 1, (k) => this.kind[k] !== Kind.Zom && !this.turning[k] && this.safe[k] < this.time);
      this.target[i] = t >= 0 && this.clear(this.x[i], this.z[i], this.x[t], this.z[t]) ? t : -1;
    }
    const t = this.target[i];
    if (t >= 0 && this.alive[t] && this.kind[t] !== Kind.Zom && !this.inside[t] && !this.turning[t]) {
      const d = Math.hypot(this.x[t] - this.x[i], this.z[t] - this.z[i]) + 0.001;
      if (role === ZRole.Screamer && !steered && this.cool[i] <= 0) { this.scream(i); return; }
      if (d < 1.35 && this.cool[i] <= 0) { this.cool[i] = 0.9; this.pose[i] = Pose.Attack; this.face[i] = Math.atan2(this.x[t] - this.x[i], this.z[t] - this.z[i]); this.bite(t, i); return; }
      if (steered) return;
      this.pose[i] = role === ZRole.Runner ? Pose.Run : Pose.Walk;
      if (this.sirens.length && this.prey.dist[cellOf(this.x[i], this.z[i])] < -8 && d > 4) { /* the siren wins */ } else {
        const c = cellOf(this.x[i] + (this.x[t] - this.x[i]) / d * 1.4, this.z[i] + (this.z[t] - this.z[i]) / d * 1.4);
        if (this.barAt[c]) this.smash(i, c); else this.wish(i, this.x[t], this.z[t], sp * 1.12);
        return;
      }
    }
    const c = cellOf(this.x[i], this.z[i]);
    if (steered) {
      if (this.control!.act && this.cool[i] <= 0) {
        if (role === ZRole.Screamer) { this.scream(i); return; }
        const ahead = cellOf(this.x[i] + Math.sin(this.face[i]) * 1.6, this.z[i] + Math.cos(this.face[i]) * 1.6);
        if (this.barAt[ahead]) this.smash(i, ahead); else this.batter(i, c, 3);
      }
      return;
    }
    const want = this.prey.dist[c];
    const smell = 62 + this.night * 25;
    this.pose[i] = role === ZRole.Runner && want < 40 ? Pose.Run : Pose.Walk;
    if (want < smell) {
      const n = this.prey.next(c, this.costZ);
      if (this.barAt[n] && !this.barAt[c]) { this.smash(i, n); this.wish(i, cellX(n), cellZ(n), 0.4); return; }
      // a siren pulls them past the doors on the way
      if (n === c || (want < 26 && !(this.sirens.length && want < 5))) { if (this.batter(i, c, 1)) return; }
      if (n !== c) this.follow(i, this.prey, sp, this.costZ); else this.wander(i, sp * 0.5);
    } else {
      this.wander(i, sp * 0.5);
      // stragglers drift together
      if ((this.tick + i) % 40 === 0) { const m = this.nearest(this.x[i], this.z[i], 16, 2, (k) => k !== i && this.kind[k] === Kind.Zom && Math.hypot(this.x[k] - this.x[i], this.z[k] - this.z[i]) > 4); if (m >= 0) { this.goalX[i] = this.x[m]; this.goalZ[i] = this.z[m]; } }
    }
  }

  private scream(i: number): void {
    this.cool[i] = 9; this.busy[i] = 1.4; this.pose[i] = Pose.Attack;
    this.noise(this.x[i], this.z[i], 60, 5); this.emit('shriek', this.x[i], this.z[i]);
    this.near(this.x[i], this.z[i], 14, (k) => { if (this.kind[k] === Kind.Civ) this.fear[k] = 8; else if (this.kind[k] === Kind.Sol) this.cool[k] = Math.max(this.cool[k], 2); }); // soldiers cover their ears
  }
  private smash(i: number, c: number): void {
    const bar = this.barricades.find((b) => b.id === this.barAt[c]);
    this.pose[i] = Pose.Attack; this.face[i] = Math.atan2(cellX(c) - this.x[i], cellZ(c) - this.z[i]);
    if (!bar) return;
    bar.hp -= (this.role[i] === ZRole.Brute ? 26 : 2.6) * DT;
    if (this.rng.chance(0.02)) this.emit('bang', this.x[i], this.z[i]);
  }
  /** beat on the nearest door; true while there is one to beat on */
  private batter(i: number, c: number, force: number): boolean {
    const near = this.doors.get(c);
    if (!near) return false;
    for (const id of near) {
      const b = this.city.buildings[id], s = this.b[id];
      if (s.gone || s.inside === 0) continue;
      if (!s.infested) {
        s.door -= (this.role[i] === ZRole.Brute ? 30 : 3) * DT * force;
        this.pose[i] = Pose.Attack; this.face[i] = Math.atan2(b.x - this.x[i], b.z - this.z[i]);
        if (this.rng.chance(0.03)) this.emit('bang', b.doorX, b.doorZ);
        if (s.door > 0) return true;
        this.say(`They are inside ${ARTICLE[b.kind]}. ${s.inside} trapped.`, 'bad', b.doorX, b.doorZ);
        this.emit('breach', b.doorX, b.doorZ);
      }
      s.infested++; s.reveal = 20;
      if (this.control?.uid === this.uid[i]) { s.infested--; s.infested = Math.max(s.infested, 1); return true; }
      this.remove(i);
      return true;
    }
    return false;
  }

  private soldier(i: number): void {
    this.vx[i] = this.vz[i] = 0;
    if (this.flash[i] > 0) this.flash[i] -= DT;
    if (this.turning[i] > 0 && (this.turning[i] -= DT) <= 0) { this.turn(i); return; }
    if (this.cool[i] > 0) this.cool[i] -= DT;
    const role = this.role[i];
    const range = role === SRole.Flame ? 8.5 : role === SRole.Rifle ? 25 : 15;
    if (this.steered(i)) {
      const k = this.control!;
      this.face[i] = Math.atan2(k.ax - this.x[i], k.az - this.z[i]);
      if (k.act && this.cool[i] <= 0) {
        this.pose[i] = Pose.Aim;
        // hit whatever is closest to the line of fire
        const fx = Math.sin(this.face[i]), fz = Math.cos(this.face[i]);
        let best = -1, bs = 1e9;
        this.near(this.x[i], this.z[i], range + 5, (q) => {
          if (this.kind[q] !== Kind.Zom) return;
          const dx = this.x[q] - this.x[i], dz = this.z[q] - this.z[i], along = dx * fx + dz * fz, off = Math.abs(dx * fz - dz * fx);
          if (along > 0 && off < 0.9 + along * 0.06 && along < bs && this.clear(this.x[i], this.z[i], this.x[q], this.z[q])) { bs = along; best = q; }
        });
        this.fire(i, best, role, 2, this.x[i] + fx * range, this.z[i] + fz * range);
      }
      return;
    }
    const s = this.squads.find((q) => q.id === this.squad[i]);
    if ((this.tick + i) % 4 === 0) {
      let best = -1, bs = 1e9;
      this.near(this.x[i], this.z[i], range, (k, d2) => {
        if (this.kind[k] !== Kind.Zom) return;
        const score = d2 - (this.role[k] === ZRole.Runner ? 60 : 0) + ((k * 31 + i * 17) % 40);
        if (score < bs && this.clear(this.x[i], this.z[i], this.x[k], this.z[k])) { bs = score; best = k; }
      }, 2);
      this.target[i] = best;
    }
    const t = this.target[i];
    const foe = t >= 0 && this.alive[t] && this.kind[t] === Kind.Zom;
    let gap = 99;
    if (foe) {
      const dx = this.x[t] - this.x[i], dz = this.z[t] - this.z[i]; gap = Math.hypot(dx, dz) + 0.001;
      if (gap < 4.2 && role !== SRole.Flame) { this.vx[i] -= (dx / gap) * SPEED.sol * 0.75; this.vz[i] -= (dz / gap) * SPEED.sol * 0.75; }
      if (this.cool[i] <= 0) this.fire(i, t, role, 1, this.x[t], this.z[t]);
    }
    if (role === SRole.Medic && (this.tick + i) % 6 === 0) this.heal(i);
    this.pose[i] = foe ? Pose.Aim : Pose.Stand;
    if (s) {
      const c = cellOf(this.x[i], this.z[i]);
      const left = s.field.dist[c];
      // stand in a loose ring around the marker
      const slot = s.members.indexOf(i);
      const gx = s.x + Math.cos(slot * 1.26 + 0.4) * 2.1, gz = s.z + Math.sin(slot * 1.26 + 0.4) * 2.1;
      const sp = SPEED.sol * (foe && gap < 14 ? 0.5 : 1);
      if (left > 5) { this.follow(i, s.field, sp, this.costS); if (!foe) this.pose[i] = Pose.Run; }
      else if (gap > 5 && Math.hypot(gx - this.x[i], gz - this.z[i]) > 0.7 && this.passable(cellOf(gx, gz))) { this.wish(i, gx, gz, 2.4); if (!foe) this.pose[i] = Pose.Walk; }
    } else if (!foe) {
      // police walk towards trouble on their own
      const c = cellOf(this.x[i], this.z[i]);
      const n = (this.tick + i) % 30 === 0 ? this.nearest(this.x[i], this.z[i], 40, 2, (k) => this.kind[k] === Kind.Zom && this.clear(this.x[i], this.z[i], this.x[k], this.z[k])) : -1;
      if (n >= 0) { this.goalX[i] = this.x[n]; this.goalZ[i] = this.z[n]; }
      if (this.passable(c)) this.wander(i, 1.8);
      this.pose[i] = Pose.Walk;
    }
    if (foe) this.face[i] = Math.atan2(this.x[t] - this.x[i], this.z[t] - this.z[i]);
  }

  private fire(i: number, t: number, role: number, skill: number, ax: number, az: number): void {
    const dx = ax - this.x[i], dz = az - this.z[i], d = Math.hypot(dx, dz) + 0.01;
    const f = Math.atan2(dx, dz);
    if (role === SRole.Flame) {
      this.cool[i] = 0.2;
      this.emit('flame', this.x[i], this.z[i], f);
      const hit: number[] = [];
      this.near(this.x[i], this.z[i], 8.5, (k) => { if (this.kind[k] === Kind.Zom && Math.abs(angle(Math.atan2(this.x[k] - this.x[i], this.z[k] - this.z[i]) - f)) < 0.42) hit.push(k); });
      for (const k of hit) this.hurtZombie(k, 0.65 * skill, i);
      if (this.rng.chance(0.14)) this.ignite(this.x[i] + Math.sin(f) * this.rng.range(3, 7), this.z[i] + Math.cos(f) * this.rng.range(3, 7), 5);
      if (this.tick % 9 === 0) this.noise(this.x[i], this.z[i], 6, 1.5);
      return;
    }
    this.cool[i] = (role === SRole.Rifle ? 0.78 : 0.95) * this.rng.range(0.85, 1.2) / (skill > 1 ? 1.8 : 1);
    const dark = this.night > 0.5 && this.darkAt(ax, az);
    const hit = t >= 0 && this.rng.chance(skill > 1 ? 0.95 : (0.8 - d * 0.014) * (dark ? 0.45 : 1));
    const miss = hit ? 0 : this.rng.range(-0.08, 0.08);
    this.emit('shot', this.x[i], this.z[i], hit || t < 0 ? ax : ax + dz * miss * 3, hit || t < 0 ? az : az - dx * miss * 3, role);
    if (hit) this.hurtZombie(t, role === SRole.Rifle ? 1.15 : 0.9, i, dx / d, dz / d);
    if (this.rng.chance(0.3)) this.noise(this.x[i], this.z[i], role === SRole.Rifle ? 14 : 8, 2.5);
  }
  private darkAt(x: number, z: number): boolean {
    for (const b of this.city.buildings) if (this.b[b.id].dark && Math.abs(b.x - x) < b.w / 2 + 8 && Math.abs(b.z - z) < b.d / 2 + 8) return true;
    return false;
  }

  private heal(i: number): void {
    const p = this.nearest(this.x[i], this.z[i], HEAL_R, 1, (k) => this.kind[k] !== Kind.Zom && (this.turning[k] > 0 || (this.kind[k] === Kind.Sol && this.hp[k] < 3)));
    if (this.cool[i] > 0.4) return;
    if (p < 0) { this.houseCall(i); return; }
    this.cool[i] = 0.9;
    if (this.turning[p] > 0) { this.turning[p] = 0; this.safe[p] = this.time + 10; this.count.cured++; this.fear[p] = 3; if (this.kind[p] === Kind.Sol) this.hp[p] = 2; } else this.hp[p]++;
    this.emit('heal', this.x[p], this.z[p], this.x[i], this.z[i]);
  }

  /** with no one to treat outside, reach the bitten behind a broken door */
  private houseCall(i: number): void {
    for (const b of this.city.buildings) {
      if (!this.b[b.id].infested || !this.b[b.id].inside || Math.hypot(b.doorX - this.x[i], b.doorZ - this.z[i]) > HEAL_R) continue;
      for (let k = 0; k < this.top; k++) if (this.alive[k] && this.inside[k] === b.id + 1 && this.turning[k] > 0) {
        this.cool[i] = 0.9; this.turning[k] = 0; this.safe[k] = this.time + 10; this.count.cured++;
        this.emit('heal', b.doorX, b.doorZ, this.x[i], this.z[i]);
        return;
      }
    }
  }

  private move(i: number): void {
    const zom = this.kind[i] === Kind.Zom;
    const big = zom && this.role[i] === ZRole.Brute;
    const r = big ? 1.5 : 0.85;
    let sx = 0, sz = 0;
    const gx = Math.min(HG - 1, Math.max(0, ((this.x[i] + HALF) / 4) | 0)), gz = Math.min(HG - 1, Math.max(0, ((this.z[i] + HALF) / 4) | 0));
    const fx = (this.x[i] + HALF) / 4 - gx, fz = (this.z[i] + HALF) / 4 - gz, e = r / 4;
    for (let hz = Math.max(0, fz < e ? gz - 1 : gz); hz <= Math.min(HG - 1, fz > 1 - e ? gz + 1 : gz); hz++) for (let hx = Math.max(0, fx < e ? gx - 1 : gx); hx <= Math.min(HG - 1, fx > 1 - e ? gx + 1 : gx); hx++) {
      for (let pass = 0; pass < 2; pass++) for (let k = (pass ? this.headZ : this.headH)[hz * HG + hx]; k >= 0; k = this.link[k]) {
        if (k === i || !this.alive[k] || this.inside[k]) continue;
        const dx = this.x[i] - this.x[k], dz = this.z[i] - this.z[k], d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 < 1e-4) { const a = i * 2.4; sx += Math.sin(a); sz += Math.cos(a); continue; } // dropped on the same spot
        const d = Math.sqrt(d2), push = (r - d) / r;
        sx += (dx / d) * push; sz += (dz / d) * push;
      }
    }
    const rising = zom && this.pose[i] === Pose.Rise;
    let vx = this.vx[i] + (rising ? 0 : sx * 8), vz = this.vz[i] + (rising ? 0 : sz * 8);
    const car = this.carAt[cellOf(this.x[i], this.z[i])];
    if (car) {
      const k = this.cars[car - 1];
      const ax = Math.sin(k.r), az = Math.cos(k.r);
      const along = Math.max(-1.2, Math.min(1.2, (this.x[i] - k.x) * ax + (this.z[i] - k.z) * az));
      const dx = this.x[i] - k.x - ax * along, dz = this.z[i] - k.z - az * along, d = Math.hypot(dx, dz) + 0.01;
      if (Math.hypot(this.x[i] - this.pinX[i], this.z[i] - this.pinZ[i]) > 1.6) { this.pinX[i] = this.x[i]; this.pinZ[i] = this.z[i]; this.pin[i] = 0; }
      const ox = dx / d, oz = dz / d, into = -(this.vx[i] * ox + this.vz[i] * oz);
      if (into > 0) this.pin[i] += DT;
      // hemmed in between a car and a wall: squeeze over the bonnet
      if (d < 1.25 && this.pin[i] < 2) {
        // slide round the nearer end instead of leaning on it for ever
        if (into > 0) { const side = (Math.abs(along) < 1.2 ? (ax * oz - az * ox) * along : this.vx[i] * oz - this.vz[i] * ox) >= 0 ? 1 : -1; vx += (ox + oz * side) * into; vz += (oz - ox * side) * into; }
        vx += ox * (1.25 - d) * 9; vz += oz * (1.25 - d) * 9;
      }
    }
    if (rising && this.busy[i] <= 0) this.pose[i] = Pose.Walk;
    const nx = this.x[i] + vx * DT, nz = this.z[i] + vz * DT;
    const open = (x: number, z: number): boolean => {
      const c = cellOf(x, z);
      return this.costS[c] < FAR && !(zom && this.barAt[c] && !this.barAt[cellOf(this.x[i], this.z[i])]);
    };
    const pad = 0.35;
    if (open(nx + Math.sign(vx) * pad, this.z[i])) this.x[i] = nx; else this.x[i] += (cellX(cellOf(this.x[i], this.z[i])) - this.x[i]) * 0.02;
    if (open(this.x[i], nz + Math.sign(vz) * pad)) this.z[i] = nz; else this.z[i] += (cellZ(cellOf(this.x[i], this.z[i])) - this.z[i]) * 0.02;
    if (this.costS[cellOf(this.x[i], this.z[i])] >= FAR) { const c = this.nearOpen(this.x[i], this.z[i]); this.x[i] = cellX(c); this.z[i] = cellZ(c); }
    const v = Math.hypot(this.x[i] - this.px[i], this.z[i] - this.pz[i]) / DT;
    this.speed[i] += (v - this.speed[i]) * 0.25;
    const aiming = this.pose[i] === Pose.Aim || this.pose[i] === Pose.Attack || (this.control?.uid === this.uid[i] && this.kind[i] === Kind.Sol);
    if (v > 0.4 && !aiming) this.face[i] += angle(Math.atan2(vx, vz) - this.face[i]) * 0.22;
    if (v < 0.25 && (this.pose[i] === Pose.Walk || this.pose[i] === Pose.Run)) this.pose[i] = Pose.Stand;
  }

  recount(): void {
    const n = this.count;
    n.civ = n.inside = n.zom = n.sol = n.bitten = n.bittenCiv = 0;
    for (let i = 0; i < this.top; i++) {
      if (!this.alive[i]) continue;
      if (this.kind[i] === Kind.Zom) n.zom++;
      else { if (this.kind[i] === Kind.Civ) { n.civ++; if (this.inside[i]) n.inside++; if (this.turning[i] > 0) n.bittenCiv++; } else n.sol++; if (this.turning[i] > 0) n.bitten++; }
    }
    for (const s of this.b) n.zom += s.infested;
    n.peak = Math.max(n.peak, n.zom);
  }

  private judge(): void {
    const n = this.count;
    const well = n.civ - n.bittenCiv;
    const done = (city: boolean, reason: Result['reason']): void => {
      const won = this.side === 'plague' ? !city : city;
      const saved = n.evacuated + (reason === 'fallen' ? 0 : well);
      this.over = { won, reason, saved, share: saved / Math.max(1, n.start) };
      this.emit('end', 0, 0, won ? 1 : 0);
    };
    if (well === 0) return done(n.evacuated > n.start * 0.5, 'fallen');
    if (this.time >= GAME_LENGTH) return done((n.evacuated + well) / n.start >= 0.5, 'dawn');
    if (this.side === 'plague' && (n.zom > 0 || this.biomass >= COST.infect)) return;
    if (n.zom === 0 && n.bitten === 0 && this.surges.every((s) => s.done && !s.left) && this.drops.length === 0) done((n.evacuated + well) / n.start >= 0.5, 'contained');
  }

  indexOf(uid: number): number { for (let i = 0; i < this.top; i++) if (this.alive[i] && this.uid[i] === uid) return i; return -1; }
}

const angle = (a: number): number => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

export const NAMES: Record<string, string> = { house: 'A house', flats: 'A block of flats', shop: 'A shop', office: 'An office', tower: 'A tower', warehouse: 'A warehouse', hospital: 'The hospital', police: 'The police station', church: 'The church' };
export const ARTICLE: Record<string, string> = { house: 'a house', flats: 'a block of flats', shop: 'a shop', office: 'an office', tower: 'a tower', warehouse: 'a warehouse', hospital: 'the hospital', police: 'the police station', church: 'the church' };
