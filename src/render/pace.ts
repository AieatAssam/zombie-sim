export interface Rung { name: 'low' | 'mid' | 'high'; scale: number }
/** from the best picture to the cheapest; each step down is a real saving on a phone */
const LADDER: Rung[] = [
  { name: 'high', scale: 1 }, { name: 'high', scale: 0.8 }, { name: 'mid', scale: 1 }, { name: 'mid', scale: 0.82 },
  { name: 'low', scale: 1 }, { name: 'low', scale: 0.8 }, { name: 'low', scale: 0.65 },
];
const SLOW = 22, EASY = 18.5; // milliseconds a frame

/**
 * Picks the quality from the time between frames. It steps down after a second and a half of slow frames.
 * A steady screen says nothing about how much room is left, so the way up is a trial: if the better picture
 * turns out too slow it steps back and waits twice as long before trying again, which stops it flickering.
 */
export class Pace {
  private at: number;
  private top: number;
  private mean = 16;
  private bad = 0; private good = 0;
  private wait = 12;
  private trial = 0;
  private rest = 1.5;
  private from = 0;
  private before = 0;
  private hold = 0;
  constructor(name: Rung['name']) { this.at = this.top = LADDER.findIndex((r) => r.name === name); }

  /** ms since the last frame; returns the new setting when it should change */
  step(ms: number): Rung | null {
    if (!(ms > 0) || ms > 400) return null; // the page was hidden, or something else stopped it
    const s = ms / 1000;
    this.mean += (Math.min(ms, 80) - this.mean) * Math.min(1, s * 2.5);
    if (this.rest > 0) { this.rest -= s; return null; }
    if (this.hold > 0) { this.hold -= s; return null; }
    if (this.trial > 0) { this.trial -= s; if (this.trial <= 0) this.wait = Math.max(12, this.wait / 2); }
    this.bad = this.mean > SLOW ? this.bad + s : 0;
    this.good = this.mean < EASY ? this.good + s : 0;
    // the cheapest picture is no faster than the one we left: a power saver or slow rules hold the rate, so give the picture back
    if (this.bad > 1.5 && this.at === LADDER.length - 1 && this.before > 0 && this.mean > this.before * 0.9) { this.hold = 600; this.before = 0; return this.go(this.from); }
    if (this.good > 0.5) this.before = 0;
    if (this.bad > 1.5 && this.at < LADDER.length - 1) {
      if (!this.before) { this.before = this.mean; this.from = this.at; }
      if (this.trial > 0) { this.wait = Math.min(240, this.wait * 2); this.trial = 0; }
      // far too slow: do not walk down one step at a time
      return this.go(Math.min(LADDER.length - 1, this.at + (this.mean > 45 ? 2 : 1)));
    }
    if (this.good > this.wait && this.at > this.top) { this.trial = 8; return this.go(this.at - 1); }
    return null;
  }
  private go(to: number): Rung { this.at = to; this.bad = this.good = 0; this.rest = 1; this.mean = 16; return LADDER[to]; }
}
