import { describe, expect, it } from 'vitest';
import { Kind, SRole, Sim, STRIKE_R, ZRole, GAME_LENGTH } from '../src/sim/sim';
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
  });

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
  });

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
});

describe('a whole night', () => {
  const night = (seed: number, play: boolean): Sim => { const s = new Sim({ seed }), b = new Commander(s); while (!s.over && s.time < GAME_LENGTH + 2) { if (play) b.update(); s.step(); s.fx.length = 0; } return s; };
  it('is lost when nobody is in charge, and goes far better with a commander', () => {
    let alone = 0, led = 0;
    for (const seed of [101, 303]) { const a = night(seed, false).over!, b = night(seed, true).over!; expect(a.won).toBe(false); alone += a.share / 2; led += b.share / 2; }
    expect(alone).toBeLessThan(0.15); expect(led).toBeGreaterThan(alone + 0.15);
  });
});
