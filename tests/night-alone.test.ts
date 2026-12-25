import { expect, it } from 'vitest';
import { GAME_LENGTH, Sim } from '../src/sim/sim';

it.each([101, 303])('city %i falls when nobody is in charge', (seed) => {
  const s = new Sim({ seed });
  while (!s.over && s.time < GAME_LENGTH + 2) { s.step(); s.fx.length = 0; }
  expect(s.over!.won).toBe(false); expect(s.over!.share).toBeLessThan(0.15);
}, 240000);
