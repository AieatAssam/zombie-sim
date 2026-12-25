import { cellX, cellZ, cellOf, G, HALF, N } from './world';
import { BOARD_R, COST, Kind, STRIKE_R, type Command, type Sim, type ToolId } from './sim';

interface Pack { x: number; z: number; n: number }

/** Runs the city when nobody else does: in watch mode, against a player infection, and in balance checks. */
export class Commander {
  private next = 1;
  private lastStrike = -99;
  private lureAt: { x: number; z: number; t: number; most: number } | null = null;
  private lastSiren = -99;
  private lastWall = -99;
  constructor(private sim: Sim, private without: ReadonlySet<ToolId | 'lockdown'> = new Set(), private give?: (c: Command) => void) {}

  private can(t: ToolId): boolean {
    // once a siren is gathering a crowd, the strike that ends it comes first
    const kept = this.lureAt && t !== 'strike' && t !== 'evac' && !this.without.has('strike') ? COST.strike : 0;
    return !this.without.has(t) && this.sim.supplies >= this.sim.price(t) + kept;
  }
  private order(c: Command): void { if (this.give) this.give(c); else this.sim.asCommander(c); }

  update(): void {
    const s = this.sim;
    if (s.over || s.time < this.next) return;
    this.next = s.time + 1.2;
    const packs = this.packs();
    const evac = s.evacs[0];

    if (!evac && this.can('evac')) { const p = this.landing(packs); if (p) this.order({ t: 'evac', ...p }); }
    else if (evac && s.time > 170 && s.evacs.length < 2 && s.supplies > 110 && this.can('evac')) { const p = this.landing(packs, evac); if (p) this.order({ t: 'evac', ...p }); }
    if (evac) {
      // give up a zone that has been overrun
      let z = 0;
      s.near(evac.x, evac.z, 16, (i) => { if (s.kind[i] === Kind.Zom) z++; });
      if (z > 16) this.order({ t: 'removeEvac', id: evac.id });
    }

    const guards = s.squads.filter((q) => q.type !== 'medic');
    const medics = s.squads.filter((q) => q.type === 'medic');
    const post = evac ?? { x: 0, z: 0 };
    const flamers = guards.filter((q) => q.type === 'flame').length;
    if (guards.length === 2 && !flamers && !this.without.has('flame')) { if (this.can('flame')) this.order({ t: 'squad', type: 'flame', x: post.x - 5, z: post.z }); }
    else if (guards.length < 2 && this.can('rifle')) this.order({ t: 'squad', type: 'rifle', x: post.x + 6, z: post.z + 4 });
    else if (!medics.length && guards.length >= 2 && this.can('medic')) this.order({ t: 'squad', type: 'medic', x: post.x, z: post.z });

    this.lure(packs, evac);
    if (s.supplies > 130) {
      const p = packs[0] ?? post;
      if (flamers < 2 && guards.length > 3 && this.can('flame')) this.order({ t: 'squad', type: 'flame', x: post.x - 5, z: post.z });
      else if (guards.length < 7 && this.can('rifle')) { const c = this.standOff(p); this.order({ t: 'squad', type: 'rifle', ...c }); }
    }

    // most people are still at home early on, which is when walls and boarded doors save the most
    if (guards.length) this.wall(packs);

    guards.forEach((q, k) => {
      const lead = q.members[0];
      if (lead === undefined) return;
      if (k === 0 && evac) { if (Math.hypot(q.x - evac.x, q.z - evac.z) > 9) this.order({ t: 'move', squad: q.id, x: evac.x + 5, z: evac.z + 4 }); return; }
      if (q.type === 'flame' && evac) {
        // a short reach, so they stand in the way of whatever is coming for the landing zone
        let t = packs[0], td = 1e9;
        for (const p of packs) { const d = Math.hypot(p.x - evac.x, p.z - evac.z); if (d < td) { td = d; t = p; } }
        if (!t) return;
        const c = this.sim.nearOpen(evac.x + ((t.x - evac.x) / (td + 0.1)) * 11, evac.z + ((t.z - evac.z) / (td + 0.1)) * 11);
        if (Math.hypot(cellX(c) - q.x, cellZ(c) - q.z) > 7) this.order({ t: 'move', squad: q.id, x: cellX(c), z: cellZ(c) });
        return;
      }
      // the others go to the closest pack they can handle
      let best: { x: number; z: number } | null = null, bd = 1e9;
      for (const p of packs) { const d = Math.hypot(p.x - s.x[lead], p.z - s.z[lead]) + (p.n > 25 ? 50 : 0); if (d < bd) { bd = d; best = p; } }
      if (best && bd > 15) { const c = this.standOff(best, s.x[lead], s.z[lead]); if (Math.hypot(c.x - q.x, c.z - q.z) > 9) this.order({ t: 'move', squad: q.id, ...c }); }
    });
    // medics go where people have just been bitten, and wait by the landing zone otherwise
    const calls = s.city.buildings.filter((b) => s.b[b.id].infested > 0 && s.b[b.id].inside > 3).map((b) => ({ x: b.doorX, z: b.doorZ, n: s.b[b.id].inside }));
    for (const m of medics) {
      let to = evac ? { x: evac.x - 4, z: evac.z } : null, bs = 0;
      for (const c of calls) { const score = c.n - Math.hypot(c.x - m.x, c.z - m.z) * 0.25; if (score > bs) { bs = score; to = this.standOff(c, m.x, m.z, 8); } }
      if (to && Math.hypot(m.x - to.x, m.z - to.z) > 7) this.order({ t: 'move', squad: m.id, ...to });
    }
  }

  /** gather a crowd in the open and hit it, or at least pull it away from the landing zone */
  private lure(packs: Pack[], evac?: { x: number; z: number }): void {
    const s = this.sim, l = this.lureAt;
    if (l) {
      const { z, h } = this.within(l.x, l.z), age = s.time - l.t;
      // wait until no more are coming
      if (z >= 9 && z > h * 2 && (age > 13 || (age > 5 && z <= l.most)) && this.can('strike')) { this.order({ t: 'strike', x: l.x, z: l.z }); this.lastStrike = s.time; this.lureAt = null; }
      else { l.most = Math.max(l.most, z); if (age > 19) this.lureAt = null; }
      return;
    }
    const big = packs.find((p) => p.n >= 8);
    if (!big) return;
    const threat = evac && packs.find((p) => p.n >= 8 && Math.hypot(p.x - evac.x, p.z - evac.z) < 48);
    const rich = s.supplies >= COST.strike + COST.siren && !this.without.has('strike');
    if (this.can('siren') && s.time - this.lastSiren > (rich ? 20 : 45) && (rich || threat)) {
      const p = threat ?? big, spot = this.open(p, evac);
      if (spot) { this.order({ t: 'siren', ...spot }); this.lastSiren = s.time; this.lureAt = { ...spot, t: s.time, most: 0 }; return; }
    }
    if (s.supplies < COST.strike + 15 || s.time - this.lastStrike < 8 || !this.can('strike')) return;
    const hit = packs.find((p) => { const w = this.within(p.x, p.z); return w.z >= 11 && w.h < 5; });
    if (hit) { this.order({ t: 'strike', x: hit.x, z: hit.z }); this.lastStrike = s.time; }
  }

  private within(x: number, z: number): { z: number; h: number } {
    const s = this.sim, w = { z: 0, h: 0 };
    s.near(x, z, STRIKE_R, (i) => { if (s.kind[i] === Kind.Zom) w.z++; else w.h++; });
    return w;
  }

  /** a piece of road near a pack with nobody on it, well away from the landing zone */
  private open(p: Pack, evac?: { x: number; z: number }): { x: number; z: number } | null {
    const s = this.sim;
    let best: { x: number; z: number } | null = null, bs = 1e9;
    for (let dz = -28; dz <= 28; dz += 4) for (let dx = -28; dx <= 28; dx += 4) {
      const c = cellOf(p.x + dx, p.z + dz), x = cellX(c), z = cellZ(c);
      if (s.city.ground[c] !== G.Road || !s.passable(c) || Math.abs(x) > HALF - 8 || Math.abs(z) > HALF - 8) continue;
      const away = evac ? Math.hypot(x - evac.x, z - evac.z) : 99;
      if (away < 34) continue;
      const score = this.within(x, z).h * 8 + Math.hypot(dx, dz) * 0.5 - Math.min(away, 70) * 0.5;
      if (score < bs) { bs = score; best = { x, z }; }
    }
    return best;
  }

  /** wall off and board up the fullest homes that a pack is getting close to */
  private wall(packs: Pack[]): void {
    const s = this.sim, all = s.city.buildings;
    if (!this.can('barricade') || s.time - this.lastWall < 40) return;
    const due = s.surges.filter((q) => q.warned && !q.done).map((q) => ({ x: q.x, z: q.z, n: q.n }));
    const near = [...due, ...packs.filter((p) => p.n >= 4)];
    const open = all.filter((b) => { const q = s.b[b.id]; return !q.gone && !q.infested && !q.burning && q.inside > 3 && !s.boarded(b.id); });
    let best: { x: number; z: number } | null = null, bs = 14; // people worth the price
    for (const b of open) {
      const d = near.reduce((m, p) => Math.min(m, Math.hypot(p.x - b.doorX, p.z - b.doorZ)), 99);
      if (d > 50) continue;
      for (let k = 0; k < 25; k++) {
        const dx = (k % 5) * 6 - 12, dz = Math.floor(k / 5) * 6 - 12;
        const span = s.barricadeSpan(b.doorX + dx, b.doorZ + dz);
        if (!span) continue;
        const n = span.cells.length, x = span.cells.reduce((t, c) => t + cellX(c), 0) / n, z = span.cells.reduce((t, c) => t + cellZ(c), 0) / n;
        const score = open.reduce((t, o) => t + (Math.hypot(o.doorX - x, o.doorZ - z) < BOARD_R ? s.b[o.id].inside : 0), 0) - d * 0.2;
        if (score > bs) { bs = score; best = { x: b.doorX + dx, z: b.doorZ + dz }; }
      }
    }
    if (best) { this.order({ t: 'barricade', ...best }); this.lastWall = s.time; }
  }

  private standOff(p: { x: number; z: number }, fx = 0, fz = 0, gap = 16): { x: number; z: number } {
    const d = Math.hypot(p.x - fx, p.z - fz) + 0.1, back = Math.min(gap, d);
    const c = this.sim.nearOpen(p.x - ((p.x - fx) / d) * back, p.z - ((p.z - fz) / d) * back);
    return { x: cellX(c), z: cellZ(c) };
  }

  private packs(): Pack[] {
    const s = this.sim;
    const seen = new Map<number, { x: number; z: number; n: number }>();
    for (let i = 0; i < s.top; i++) {
      if (!s.alive[i] || s.kind[i] !== Kind.Zom) continue;
      const k = Math.floor((s.x[i] + HALF) / 16) * 100 + Math.floor((s.z[i] + HALF) / 16);
      const p = seen.get(k);
      if (p) { p.x += s.x[i]; p.z += s.z[i]; p.n++; } else seen.set(k, { x: s.x[i], z: s.z[i], n: 1 });
    }
    return [...seen.values()].map((p) => ({ x: p.x / p.n, z: p.z / p.n, n: p.n })).sort((a, b) => b.n - a.n);
  }

  private landing(packs: { x: number; z: number }[], other?: { x: number; z: number }): { x: number; z: number } | null {
    const s = this.sim;
    let best: { x: number; z: number } | null = null, bs = -1e9;
    for (let c = 7 * N; c < N * (N - 7); c += 3) {
      const x = cellX(c), z = cellZ(c), g = s.city.ground[c];
      if (g === G.Water || Math.abs(x) > HALF - 14 || (c / N | 0) % 3 || s.problem('evac', x, z)) continue;
      const near = packs.reduce((m, p) => Math.min(m, Math.hypot(p.x - x, p.z - z)), 80);
      const apart = other ? Math.min(60, Math.hypot(other.x - x, other.z - z)) : 0;
      const score = near * 1.2 - Math.hypot(x, z) * 0.7 + apart;
      if (score > bs) { bs = score; best = { x, z }; }
    }
    return best;
  }
}
