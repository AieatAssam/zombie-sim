import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FIXED_DT, MAX_SPEED, SimStepper } from '../speed';

/** Run `seconds` of frames; returns simulated seconds and how many frames were behind. */
function run(speed: number, fps: number, seconds = 10, tickMs = 0) {
  const stepper = new SimStepper();
  let simulated = 0;
  let clock = 0;
  let behind = 0;
  for (let i = 0; i < seconds * fps; i++) {
    if (stepper.advance(1 / fps, speed, dt => { simulated += dt; clock += tickMs; }, () => clock)) behind++;
  }
  return { simulated, behind };
}

describe('Simulation speed', () => {
  it('offers no speed on the slider that the simulation cannot reach', () => {
    const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
    const max = html.match(/id="speed-slider"[^>]*max="([\d.]+)"/)?.[1];
    expect(Number(max)).toBe(MAX_SPEED);
  });

  it.each([0.5, 1, 10, MAX_SPEED])('runs at %sx at 60 fps without falling behind', speed => {
    const { simulated, behind } = run(speed, 60);
    expect(Math.abs(simulated - speed * 10)).toBeLessThanOrEqual(FIXED_DT * 1.01);
    expect(behind).toBe(0);
  });

  it('keeps up when frames run slightly long', () => {
    expect(run(MAX_SPEED, 55).behind).toBe(0);
  });

  it('reports falling behind when frames are too slow', () => {
    expect(run(MAX_SPEED, 20).behind).toBeGreaterThan(0);
  });

  it('stops stepping when a frame runs out of time', () => {
    const { simulated, behind } = run(MAX_SPEED, 60, 1, 15);
    expect(simulated).toBeCloseTo(60 * 3 * FIXED_DT); // 3 steps of 15ms pass the 40ms budget
    expect(behind).toBeGreaterThan(0);
  });

  it('drops pending time when cleared', () => {
    const stepper = new SimStepper();
    let ticks = 0;
    stepper.advance(1, MAX_SPEED, () => ticks++);
    stepper.clear();
    ticks = 0;
    expect(stepper.advance(0, MAX_SPEED, () => ticks++)).toBe(false);
    expect(ticks).toBe(0);
  });
});
