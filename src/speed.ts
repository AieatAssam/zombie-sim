// Simulation speed — fixed-timestep stepping and the limits of the speed control

export const FIXED_DT = 1 / 60;         // 16.67ms per sim step (60 Hz)
export const MAX_SPEED = 16;            // top of the speed slider (keep index.html in sync)
const MAX_SIM_STEPS = 20;               // max sim steps per frame: 16x at 60 fps, plus headroom for uneven frames
const FRAME_BUDGET_MS = 40;             // hard time budget per frame (ms)

export class SimStepper {
  private accumulator = 0;

  /**
   * Run the sim steps due for one frame. Returns true when the simulation is
   * behind, i.e. running slower than the chosen speed.
   */
  advance(frameDt: number, speed: number, tick: (dt: number) => void, now: () => number = () => performance.now()): boolean {
    this.accumulator += frameDt * speed;
    // Clamp to avoid spiral of death (prevents browser hang after resume)
    this.accumulator = Math.min(this.accumulator, FIXED_DT * MAX_SIM_STEPS * 2);

    const frameStart = now();
    for (let steps = 0; this.accumulator >= FIXED_DT && steps < MAX_SIM_STEPS; steps++) {
      tick(FIXED_DT);
      this.accumulator -= FIXED_DT;
      // If we've spent too long on sim this frame, bail out and let the browser
      // breathe. The remaining time carries to the next frame.
      if (now() - frameStart > FRAME_BUDGET_MS) break;
    }
    return this.accumulator >= FIXED_DT;
  }

  /** Forget pending time, so resuming doesn't skip ahead. */
  clear(): void {
    this.accumulator = 0;
  }
}
