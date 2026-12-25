import { Kind, SRole, ZRole, type Sim, type ToolId } from '../src/sim/sim';
import { HALF } from '../src/sim/world';

interface Group { x: number; z: number; n: number; walkers: number }

/** A simple player for the outbreak side, used by the balance script. It only knows what a player can see. */
export class PlagueBot {
  private next = 1;
  private last: Partial<Record<ToolId, number>> = {};
  constructor(private sim: Sim, private without: ReadonlySet<ToolId> = new Set()) {}

  /** place a tool unless it is left out, too dear, used a moment ago or refused */
  private use(t: ToolId, at: { x: number; z: number } | undefined | null, rest = 0): boolean {
    const s = this.sim;
    if (!at || this.without.has(t) || s.time - (this.last[t] ?? -99) < rest || s.problem(t, at.x, at.z)) return false;
    s.send({ t, x: at.x, z: at.z } as Parameters<Sim['send']>[0]);
    this.last[t] = s.time;
    return true;
  }

  update(): void {
    const s = this.sim;
    if (s.over || s.time < this.next) return;
    this.next = s.time + 1;
    const packs = this.groups(Kind.Zom), crowds = this.groups(Kind.Civ);
    const horde = packs.reduce((n, p) => n + p.n, 0), big = packs[0];

    // the first bites matter most: pick someone in company, with no soldier close by
    if (horde < 45 || s.biomass > 120) { if (this.use('infect', this.victim(crowds), horde < 25 ? 0 : 5)) return; }
    if (!big) return;

    const zone = s.evacs[0];
    const troops = s.squads.length > 1 ? zone ?? s.squads[0] : undefined;
    if (troops && s.night > 0.5 && s.squads.length > 1 && !s.city.buildings.some((b) => s.b[b.id].dark && Math.hypot(b.x - troops.x, b.z - troops.z) < 20) && this.use('blackout', troops, 40)) return;
    const near = (p: Group, r: number): number => crowds.reduce((n, c) => n + (Math.hypot(c.x - p.x, c.z - p.z) < r ? c.n : 0), 0);
    if (horde > 12 && this.use('brute', packs.find((p) => p.walkers > 2), 35)) return;
    if (horde > 12 && this.use('runners', packs.find((p) => p.walkers >= 5), 18)) return;
    if (horde > 15 && this.use('screamer', packs.filter((p) => p.walkers > 1).sort((a, b) => near(b, 40) - near(a, 40))[0], 50)) return;
    // bring everyone to the landing zone, or to the fullest building close to the horde
    if (horde > 18) {
      const full = s.city.buildings.filter((b) => s.b[b.id].inside > 4 && Math.hypot(b.x - big.x, b.z - big.z) < 70).sort((a, b) => s.b[b.id].inside - s.b[a.id].inside)[0];
      this.use('howl', horde > 60 && zone ? zone : full ? { x: full.doorX, z: full.doorZ } : zone ?? crowds[0], 24);
    }
  }

  private victim(crowds: Group[]): { x: number; z: number } | null {
    const s = this.sim;
    let best: Group | null = null, bs = 0;
    for (const c of crowds) {
      let guard = 0;
      s.near(c.x, c.z, 28, (i) => { if (s.kind[i] === Kind.Sol) guard += s.role[i] === SRole.Medic ? 3 : 1; }, 1);
      const score = Math.min(c.n, 14) - guard * 1.5;
      if (score > bs) { bs = score; best = c; }
    }
    return best;
  }

  private groups(kind: number): Group[] {
    const s = this.sim, seen = new Map<number, Group>();
    for (let i = 0; i < s.top; i++) {
      if (!s.alive[i] || s.kind[i] !== kind || s.inside[i] || s.turning[i]) continue;
      const k = Math.floor((s.x[i] + HALF) / 12) * 100 + Math.floor((s.z[i] + HALF) / 12);
      const p = seen.get(k) ?? { x: 0, z: 0, n: 0, walkers: 0 };
      p.x += s.x[i]; p.z += s.z[i]; p.n++; if (kind === Kind.Zom && s.role[i] === ZRole.Walker) p.walkers++;
      seen.set(k, p);
    }
    return [...seen.values()].map((p) => ({ ...p, x: p.x / p.n, z: p.z / p.n })).sort((a, b) => b.n - a.n);
  }
}
