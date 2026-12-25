import { cellX, cellZ, cellOf, G, HALF, N } from './world';
import { COST, Kind, STRIKE_R, type Command, type Sim, type ToolId } from './sim';

/** Runs the city when nobody else does: in watch mode, against a player infection, and in balance checks. */
export class Commander {
  private next = 1;
  private lastStrike = -99;
  private lureAt: { x: number; z: number; t: number } | null = null;
  constructor(private sim: Sim, private without: ReadonlySet<ToolId | 'lockdown'> = new Set(), private give?: (c: Command) => void) {}

  private can(t: ToolId): boolean { return !this.without.has(t) && this.sim.supplies >= this.sim.price(t); }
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

    // lure a crowd together, then hit it
    const big = packs.find((p) => p.n >= 12);
    if (this.lureAt) {
      let z = 0, h = 0;
      s.near(this.lureAt.x, this.lureAt.z, STRIKE_R, (i) => { if (s.kind[i] === Kind.Zom) z++; else h++; });
      if ((z > 14 && h < 6 || s.time - this.lureAt.t > 15) && this.can('strike') && z > 7) { this.order({ t: 'strike', x: this.lureAt.x, z: this.lureAt.z }); this.lastStrike = s.time; this.lureAt = null; }
      else if (s.time - this.lureAt.t > 21) this.lureAt = null;
    } else if (big && s.supplies >= COST.strike + 15 && s.time - this.lastStrike > 8) {
      let h = 0;
      s.near(big.x, big.z, STRIKE_R, (i) => { if (s.kind[i] !== Kind.Zom) h++; });
      if (this.can('siren')) { this.order({ t: 'siren', x: big.x, z: big.z }); this.lureAt = { x: big.x, z: big.z, t: s.time }; }
      else if (this.can('strike') && h < 5) { this.order({ t: 'strike', x: big.x, z: big.z }); this.lastStrike = s.time; }
    }
    if (s.supplies > 130) {
      const p = packs[0] ?? post;
      if (flamers < 2 && guards.length > 3 && this.can('flame')) this.order({ t: 'squad', type: 'flame', x: post.x - 5, z: post.z });
      else if (guards.length < 7 && this.can('rifle')) { const c = this.standOff(p); this.order({ t: 'squad', type: 'rifle', ...c }); }
    }

    // walls across the way in to the landing zone
    if (evac && this.can('barricade') && guards.length > 2 && s.barricades.length < 3) {
      const threat = packs.find((p) => p.n > 7 && Math.hypot(p.x - evac.x, p.z - evac.z) < 90);
      if (threat) {
        let c = cellOf(threat.x, threat.z);
        for (let k = 0; k < 60; k++) {
          const n = s.evacField.next(c, s.costH);
          if (n === c) break;
          c = n;
          const d = s.evacField.dist[c];
          if (d < 46 && d > 20) { const span = s.barricadeSpan(cellX(c), cellZ(c)); if (span && span.cells.length <= 8) { this.order({ t: 'barricade', x: cellX(c), z: cellZ(c) }); break; } }
        }
      }
    }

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
    for (const m of medics) if (evac && Math.hypot(m.x - evac.x, m.z - evac.z) > 7) this.order({ t: 'move', squad: m.id, x: evac.x - 4, z: evac.z });
  }

  private standOff(p: { x: number; z: number }, fx = 0, fz = 0): { x: number; z: number } {
    const d = Math.hypot(p.x - fx, p.z - fz) + 0.1, back = Math.min(16, d);
    const c = this.sim.nearOpen(p.x - ((p.x - fx) / d) * back, p.z - ((p.z - fz) / d) * back);
    return { x: cellX(c), z: cellZ(c) };
  }

  private packs(): { x: number; z: number; n: number }[] {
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
