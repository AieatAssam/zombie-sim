import { describe, expect, it } from 'vitest';
import { Kind, SRole, Sim, STRIKE_R, ZRole } from '../src/sim/sim';
import { Commander } from '../src/sim/commander';
import { cellOf, cellX, cellZ, G, N } from '../src/sim/world';

const run = (s: Sim, secs: number): void => { const end = s.time + secs; while (s.time < end && !s.over) { s.step(); s.fx.length = 0; } };
/** an empty city to stage things in */
function stage(side: 'command' | 'plague' = 'command'): Sim {
  const s = new Sim({ seed: 11, side, people: 640 });
  for (let i = 0; i < s.top; i++) if (s.alive[i] && !(s.inside[i] && s.kind[i] === Kind.Civ)) { s.alive[i] = 0; }
  s.surges = [{ at: 1e9, x: 0, z: 0, n: 0, warned: false, done: false }]; s.supplies = 400; s.lockdown = true;
  return s;
}
/** a straight stretch of street */
function street(s: Sim): { x: number; z: number } {
  for (let c = 0; c < N * N; c++) { const x = cellX(c), z = cellZ(c); if (s.city.ground[c] === G.Road && Math.abs(x) < 70 && Math.abs(z) < 70 && (s.barricadeSpan(x, z)?.cells.length ?? 99) <= 9 && !s.evacs.length && s.clear(x - 12, z, x + 12, z)) return { x, z }; }
  throw new Error('no street');
}

describe('simulation', () => {
  it('plays out identically from the same city number and orders', () => {
    const go = (): unknown => { const s = new Sim({ seed: 5 }), b = new Commander(s); while (s.time < 45) { b.update(); s.step(); } return { c: s.count, x: Array.from(s.x.slice(0, 200)) }; };
    expect(go()).toEqual(go());
  }, 240000);

  it('turns a bitten person, unless a medic gets there', () => {
    for (const medic of [false, true]) {
      const s = stage(), p = street(s), i = s.spawn(Kind.Civ, 0, p.x, p.z), uid = s.uid[i];
      s.turning[i] = 5;
      if (medic) s.spawn(Kind.Sol, SRole.Medic, p.x + 2, p.z);
      run(s, 6.5);
      const now = s.indexOf(uid);
      if (medic) { expect(s.count.cured).toBeGreaterThan(0); expect(s.kind[now]).toBe(Kind.Civ); } else expect(s.kind[now]).toBe(Kind.Zom);
    }
  });

  it('holds walkers at a barricade that people can pass', () => {
    const s = stage(), p = street(s);
    s.send({ t: 'barricade', ...p }); s.step();
    expect(s.barricades).toHaveLength(1);
    const c = s.barricades[0].cells[0];
    expect(s.costZ[c]).toBeGreaterThan(s.costH[c] + 20); expect(s.passable(c)).toBe(true);
    s.barricades[0].hp = 0; run(s, 0.5);
    expect(s.barricades).toHaveLength(0); expect(s.barAt[c]).toBe(0);
  });

  it('kills everyone in an air strike, friend or not', () => {
    const s = stage(), p = street(s);
    s.send({ t: 'strike', ...p }); run(s, 3);
    const z = s.uid[s.spawn(Kind.Zom, ZRole.Walker, p.x + 2, p.z)], h = s.uid[s.spawn(Kind.Civ, 0, p.x - 2, p.z)], far = s.nearOpen(p.x + STRIKE_R * 4, p.z), safe = s.uid[s.spawn(Kind.Civ, 0, cellX(far), cellZ(far))];
    run(s, 0.6);
    expect(s.indexOf(z)).toBe(-1); expect(s.indexOf(h)).toBe(-1); expect(s.indexOf(safe)).toBeGreaterThan(-1);
  });

  it('draws the infected to a siren', () => {
    const s = stage(), p = street(s), c = s.nearOpen(p.x + 40, p.z), i = s.spawn(Kind.Zom, ZRole.Walker, cellX(c), cellZ(c));
    const before = Math.hypot(s.x[i] - p.x, s.z[i] - p.z);
    s.send({ t: 'siren', ...p }); run(s, 14);
    expect(Math.hypot(s.x[i] - p.x, s.z[i] - p.z)).toBeLessThan(before - 14);
  });

  it('flies people out, and lockdown keeps them home', () => {
    for (const lock of [false, true]) {
      const s = new Sim({ seed: 21 }); s.supplies = 400;
      let spot = { x: 0, z: 0 }; for (let c = 0; c < N * N; c++) if (Math.hypot(cellX(c), cellZ(c)) < 40 && !s.problem('evac', cellX(c), cellZ(c))) spot = { x: cellX(c), z: cellZ(c) };
      s.send({ t: 'lockdown', on: lock }); s.send({ t: 'evac', ...spot }); run(s, 45);
      if (lock) expect(s.count.evacuated).toBeLessThan(8); else expect(s.count.evacuated).toBeGreaterThan(20);
    }
  }, 240000);

  it('sends squads where they are told', () => {
    const s = stage(), p = street(s);
    s.send({ t: 'squad', type: 'rifle', ...p }); run(s, 4);
    const q = s.squads[0]; expect(q.members).toHaveLength(5);
    const to = s.nearOpen(p.x + 45, p.z + 20); s.send({ t: 'move', squad: q.id, x: cellX(to), z: cellZ(to) }); run(s, 22);
    for (const m of q.members) expect(Math.hypot(s.x[m] - q.x, s.z[m] - q.z)).toBeLessThan(6);
  });

  it('charges for tools and explains a refusal', () => {
    const s = stage(), p = street(s); s.supplies = 10;
    expect(s.problem('rifle', p.x, p.z)).toMatch(/Needs 40/);
    s.send({ t: 'strike', ...p }); s.step(); expect(s.strikes).toHaveLength(0); expect(s.supplies).toBeGreaterThan(9.9);
  });

  it('lets a player walk in someone else’s shoes, even after they turn', () => {
    const s = stage(), p = street(s), i = s.spawn(Kind.Civ, 0, p.x, p.z), uid = s.uid[i];
    const go = (): void => { for (let k = 0; k < 45; k++) { s.send({ t: 'control', uid, mx: 1, mz: 0, run: true, act: false, ax: 0, az: 0 }); s.step(); } };
    const x0 = s.x[i]; go(); expect(s.x[i]).toBeGreaterThan(x0 + 3);
    s.turning[i] = 0.1; for (let k = 0; k < 60; k++) s.step(); expect(s.kind[s.indexOf(uid)]).toBe(Kind.Zom);
  });

  it('opens the way when a building comes down', () => {
    const s = stage(), b = s.city.buildings.find((q) => q.kind === 'shop')!, c = cellOf(b.x, b.z);
    expect(s.passable(c)).toBe(false); s.hurtBuilding(b.id, 500); run(s, 0.6); expect(s.b[b.id].gone).toBe(true); expect(s.passable(c)).toBe(true);
  });

  it('gives the infection its own tools', () => {
    const s = new Sim({ seed: 9, side: 'plague' }); s.biomass = 200;
    let i = 0; while (!(s.alive[i] && s.kind[i] === Kind.Civ && !s.inside[i])) i++;
    s.send({ t: 'infect', x: s.x[i], z: s.z[i] }); s.step(); run(s, 0.4); expect(s.count.bitten).toBeGreaterThan(0); expect(s.biomass).toBeLessThan(195); expect(s.surges).toHaveLength(0);
  });

  it('pulls the infected past occupied doors when a siren sounds', () => {
    const s = stage(); s.b.forEach((b) => { b.door = 40; });
    // a walker standing at an occupied door, with a siren down the road
    const b = s.city.buildings.find((q) => s.b[q.id].inside > 4 && Math.abs(q.x) < 60 && Math.abs(q.z) < 60)!, i = s.spawn(Kind.Zom, ZRole.Walker, b.doorX, b.doorZ);
    const c = s.nearOpen(b.doorX + (b.doorX > 0 ? -30 : 30), b.doorZ);
    s.supplies = 400; s.send({ t: 'siren', x: cellX(c), z: cellZ(c) }); run(s, 9);
    expect(Math.hypot(s.x[i] - b.doorX, s.z[i] - b.doorZ)).toBeGreaterThan(8); expect(s.b[b.id].infested).toBe(0);
  });

  it('gets a squad round a parked car it walks straight into', () => {
    for (const seed of [202, 404, 707]) {
      const s = new Sim({ seed }); for (let i = 0; i < s.top; i++) s.alive[i] = 0;
      const car = s.cars.find((k) => Math.abs(k.x) < 60 && Math.abs(k.z) < 60)!, ax = Math.sin(car.r), az = Math.cos(car.r);
      const i = s.spawn(Kind.Civ, 0, car.x - ax * 5, car.z - az * 5), uid = s.uid[i];
      const past = (): number => (s.x[i] - car.x) * ax + (s.z[i] - car.z) * az;
      (s as unknown as { judge: () => void }).judge = () => {};
      for (let k = 0; k < 150; k++) { s.send({ t: 'control', uid, mx: ax, mz: az, run: false, act: false, ax: 0, az: 0 }); s.step(); }
      expect(past(), `city ${seed}`).toBeGreaterThan(3);
    }
  });

  it('keeps everyone somewhere real when two bodies share a spot', () => {
    const s = stage(), p = street(s), a = s.spawn(Kind.Zom, ZRole.Brute, p.x, p.z), b = s.spawn(Kind.Sol, SRole.Rifle, p.x, p.z), c = s.spawn(Kind.Sol, SRole.Rifle, p.x, p.z);
    run(s, 1);
    for (const i of [a, b, c]) { expect(Number.isFinite(s.x[i])).toBe(true); expect(Number.isFinite(s.z[i])).toBe(true); }
    expect(Math.hypot(s.x[b] - s.x[c], s.z[b] - s.z[c])).toBeGreaterThan(0.3);
  });

  it('does not count bitten soldiers against the people left', () => {
    const s = stage(), p = street(s);
    for (let i = 0; i < s.top; i++) s.alive[i] = 0;
    s.spawn(Kind.Civ, 0, p.x, p.z);
    for (let k = 0; k < 2; k++) s.turning[s.spawn(Kind.Sol, SRole.Rifle, p.x + 20, p.z + k)] = 9;
    run(s, 1); expect(s.over).toBeNull(); expect(s.count.bitten).toBe(2);
  });

  it('lets people into a building that was cleared a moment ago', () => {
    const s = stage(), b = s.city.buildings.find((q) => q.capacity > 20)!;
    for (const q of s.city.buildings) if (q.id !== b.id) s.b[q.id].burning = 0.5;
    s.b[b.id].reveal = 20; const before = s.b[b.id].inside = Math.min(5, s.b[b.id].inside);
    const i = s.spawn(Kind.Civ, 0, b.doorX, b.doorZ); run(s, 2);
    expect(before).toBeLessThan(b.capacity); expect(s.inside[i]).toBe(b.id + 1);
  });

  it('lets the defence land helicopters however little the infection has saved', () => {
    const s = new Sim({ seed: 21, side: 'plague' }); s.biomass = 0; s.supplies = 100;
    let spot = -1; for (let c = 0; c < N * N && spot < 0; c++) if (Math.hypot(cellX(c), cellZ(c)) < 40 && !s.problem('evac', cellX(c), cellZ(c))) spot = c;
    expect(spot).toBeGreaterThan(-1);
    s.send({ t: 'evac', x: cellX(spot), z: cellZ(spot) }); s.step(); expect(s.evacs).toHaveLength(0); // not the player's to give
    s.asCommander({ t: 'evac', x: cellX(spot), z: cellZ(spot) }); expect(s.evacs).toHaveLength(1); expect(s.supplies).toBeLessThan(75);
  });

  it('does not let the outbreak player order the defence about', () => {
    const s = new Sim({ seed: 21, side: 'plague' }), p = street(s);
    s.supplies = 400; s.asCommander({ t: 'squad', type: 'rifle', ...p }); s.asCommander({ t: 'evac', ...p }); run(s, 4);
    const q = s.squads[0], at = [q.x, q.z], zones = s.evacs.length; expect(zones).toBe(1);
    s.send({ t: 'lockdown', on: true }); s.send({ t: 'move', squad: q.id, x: q.x + 30, z: q.z }); s.send({ t: 'removeEvac', id: s.evacs[0].id }); s.step();
    expect(s.lockdown).toBe(false); expect([q.x, q.z]).toEqual(at); expect(s.evacs).toHaveLength(zones);
  });

  it('kills a brute at the edge of an air strike', () => {
    const s = stage(), p = street(s), z = s.uid[s.spawn(Kind.Zom, ZRole.Brute, p.x + 8, p.z)];
    s.busy[s.indexOf(z)] = 9; s.send({ t: 'strike', ...p }); run(s, 3.6);
    expect(s.indexOf(z)).toBe(-1);
  });

  it('boards up the doors beside a new barricade, once', () => {
    const s = stage(), b = s.city.buildings.find((q) => Math.abs(q.x) < 80 && Math.abs(q.z) < 80 && s.barricadeSpan(q.doorX, q.doorZ))!, was = s.b[b.id].door;
    s.send({ t: 'barricade', x: b.doorX, z: b.doorZ }); s.step();
    expect(s.barricades).toHaveLength(1); expect(s.b[b.id].door).toBeGreaterThanOrEqual(was + 100); expect(s.boarded(b.id)).toBe(true);
    const far = s.city.buildings.find((q) => Math.hypot(q.doorX - b.doorX, q.doorZ - b.doorZ) > 60)!; expect(s.boarded(far.id)).toBe(false);
  });

  it('cures the bitten behind a broken door when a medic stands outside', () => {
    const s = stage(), b = s.city.buildings.find((q) => s.b[q.id].inside > 6 && Math.abs(q.x) < 80 && Math.abs(q.z) < 80)!;
    s.b[b.id].infested = 1; s.spawn(Kind.Sol, SRole.Medic, b.doorX + 1, b.doorZ);
    run(s, 8); expect(s.count.cured).toBeGreaterThan(0);
  });

  it('spreads the first infected and empties a sewer slowly, so one air strike cannot end either', () => {
    const o = new Sim({ seed: 101 }), at: number[] = [];
    for (let i = 0; i < o.top; i++) if (o.alive[i] && o.kind[i] === Kind.Zom) at.push(i);
    for (const c of at) expect(at.filter((i) => Math.hypot(o.x[i] - o.x[c], o.z[i] - o.z[c]) < STRIKE_R).length).toBeLessThan(at.length * 0.8);
    const s = stage(), m = s.city.manholes[4], count = (): number => { s.recount(); return s.count.zom; };
    s.surges = [{ at: 1, x: m.x, z: m.z, n: 40, warned: true, done: false }];
    run(s, 4); expect(count()).toBeGreaterThan(4); expect(count()).toBeLessThan(20);
    run(s, 11); expect(s.surges[0].left).toBe(0);
  });

  it.each([[404, -34.09, -35.29], [707, -45.05, -62.0], [202, 30.03, -75.24], [1616, 83.97, -58.07]])('city %i: squads never stay stuck on a parked car', (seed, x, z) => {
    const s = new Sim({ seed }); for (let i = 0; i < s.top; i++) s.alive[i] = 0;
    s.surges = [{ at: 1e9, x: 0, z: 0, n: 0, warned: false, done: false }]; (s as unknown as { judge: () => void }).judge = () => {};
    s.supplies = 400; s.send({ t: 'squad', type: 'rifle', x, z }); run(s, 4);
    const q = s.squads[0];
    for (const [dx, dz] of [[60, 0], [-60, 0], [0, 60], [0, -60]]) {
      q.members.forEach((m) => { s.x[m] = x; s.z[m] = z; });
      const c = s.nearOpen(Math.max(-110, Math.min(110, x + dx)), Math.max(-110, Math.min(110, z + dz)));
      s.send({ t: 'move', squad: q.id, x: cellX(c), z: cellZ(c) }); run(s, 45);
      for (const m of q.members) expect(Math.hypot(s.x[m] - q.x, s.z[m] - q.z), `towards ${dx} ${dz}`).toBeLessThan(7);
    }
  });
});
