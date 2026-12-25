import { describe, expect, it } from 'vitest';
import { cellX, G, HALF, N, generateCity } from '../src/sim/world';
import { FAR, Field } from '../src/sim/fields';
import { Sim } from '../src/sim/sim';

const seeds = Array.from({ length: 24 }, (_, i) => i * 37 + 1);

describe('city generator', () => {
  it('builds the same city from the same number, and a different one from another', () => {
    const a = generateCity(7), b = generateCity(7), c = generateCity(8);
    expect(b.buildings).toEqual(a.buildings); expect(b.props).toEqual(a.props);
    expect(c.buildings).not.toEqual(a.buildings);
  });

  it.each(seeds)('city %i is complete and every door can be walked to', (seed) => {
    const sim = new Sim({ seed }), city = sim.city;
    const kinds = new Set(city.buildings.map((b) => b.kind));
    for (const k of ['hospital', 'police', 'house', 'warehouse'] as const) expect(kinds, `${k} missing`).toContain(k);
    expect(city.bridges).toHaveLength(3);
    expect(city.buildings.reduce((s, b) => s + b.capacity, 0)).toBeGreaterThan(700);
    const f = new Field(); f.begin(); f.seed(sim.nearOpen(0, 0), 0);
    const cost = Float32Array.from(sim.costH, (c) => (c >= FAR ? FAR : 2)); f.run(cost);
    for (const b of city.buildings) { expect(city.solid[b.door], `door of ${b.kind} ${b.id} is blocked`).toBe(0); expect(f.dist[b.door], `door of ${b.kind} ${b.id} is cut off`).toBeLessThan(FAR); }
  });

  it('keeps buildings out of the river and off the streets', () => {
    for (const seed of seeds) { const c = generateCity(seed); for (let i = 0; i < N * N; i++) if (c.solid[i]) expect([G.Water, G.Bridge, G.Road]).not.toContain(c.ground[i]); }
  });
});

describe('walking distance', () => {
  it('matches a straight walk on open ground and goes round walls', () => {
    const cost = new Float32Array(N * N).fill(2), f = new Field(), at = (x: number, z: number): number => z * N + x;
    f.begin(); f.seed(at(10, 10), 0); f.run(cost);
    expect(f.dist[at(20, 10)]).toBeCloseTo(20, 3);
    for (let z = 0; z < 40; z++) cost[at(15, z)] = FAR;
    f.begin(); f.seed(at(10, 10), 0); f.run(cost);
    expect(f.dist[at(20, 10)]).toBeGreaterThan(80); expect(cellX(0)).toBe(-HALF + 1);
  });
});
