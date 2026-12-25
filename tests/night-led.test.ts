import { expect, it } from 'vitest';
import { GAME_LENGTH, Sim } from '../src/sim/sim';
import { Commander } from '../src/sim/commander';

it('city 1010 is saved by a commander who uses the tools', () => {
  const s = new Sim({ seed: 1010 }), boss = new Commander(s);
  while (!s.over && s.time < GAME_LENGTH + 2) { boss.update(); s.step(); s.fx.length = 0; }
  expect(s.over!.won).toBe(true); expect(s.over!.share).toBeGreaterThan(0.5);
}, 240000);
