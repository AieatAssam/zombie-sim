import { store } from './store';
/** the sounds to leave out first when a great many are playing */
const QUIET = new Set(['shot', 'flame', 'hit', 'die', 'bang', 'bite', 'turn', 'scream']);

/** All sound is made here from oscillators and noise. Nothing is downloaded. */
export class Audio {
  private c: AudioContext | null = null;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private drone: { g: GainNode; f: BiquadFilterNode } | null = null;
  private pulse!: GainNode;
  private rotor!: GainNode;
  private last: Record<string, number> = {};
  private beat = 0;
  private moodAt = -1;
  private live = 0;
  muted = store.get('zs-mute') === '1';

  /** browsers only allow sound after the first tap or key */
  wake(): void {
    if (this.c) { if (this.c.state !== 'running' && !document.hidden) void this.c.resume(); return; } // an iPhone also says 'interrupted'
    const c = (this.c = new AudioContext());
    const squash = c.createDynamicsCompressor(); squash.threshold.value = -16; squash.ratio.value = 5;
    this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : 0.7; this.out.connect(squash).connect(c.destination);
    // the drone and the rotors must not go on playing from a page nobody can see
    document.addEventListener('visibilitychange', () => void (document.hidden ? c.suspend() : c.resume()));
    this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const g = c.createGain(), f = c.createBiquadFilter(); g.gain.value = 0; f.type = 'lowpass'; f.frequency.value = 180; f.Q.value = 4;
    for (const [hz, type] of [[41.2, 'sawtooth'], [41.6, 'sawtooth'], [61.7, 'triangle'], [82.8, 'triangle']] as const) { const o = c.createOscillator(); o.type = type; o.frequency.value = hz; const q = c.createGain(); q.gain.value = 0.22; o.connect(q).connect(f); o.start(); }
    f.connect(g).connect(this.out); this.drone = { g, f };
    this.pulse = c.createGain(); this.pulse.gain.value = 0.5; this.pulse.connect(this.out);
    this.rotor = c.createGain(); this.rotor.gain.value = 0;
    const n = c.createBufferSource(); n.buffer = this.noise; n.loop = true; const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260;
    const chop = c.createGain(); chop.gain.value = 0.5; const lfo = c.createOscillator(); lfo.type = 'sawtooth'; lfo.frequency.value = 11; const la = c.createGain(); la.gain.value = 0.5; lfo.connect(la).connect(chop.gain); lfo.start();
    n.connect(lp).connect(chop).connect(this.rotor).connect(this.out); n.start();
  }
  mute(on: boolean): void { this.muted = on; store.set('zs-mute', on ? '1' : '0'); if (this.c) this.out.gain.setTargetAtTime(on ? 0 : 0.7, this.c.currentTime, 0.05); }

  /** tension 0..1 follows the horde; near = how close a helicopter is */
  mood(tension: number, near: number, running: boolean): void {
    if (!this.c || !this.drone) return;
    const t = this.c.currentTime, k = running ? 1 : 0.25;
    // called every frame, but each change is kept in the audio timeline, so only a few a second are sent
    if (t - this.moodAt > 0.12) {
      this.moodAt = t;
      this.drone.g.gain.setTargetAtTime((0.1 + tension * 0.2) * k, t, 0.6); this.drone.f.frequency.setTargetAtTime(130 + tension * 520, t, 0.8);
    this.rotor.gain.setTargetAtTime(near * 0.55 * (running ? 1 : 0), t, 0.2);
    }
    if (running && tension > 0.12 && t > this.beat) {
      this.beat = Math.max(t, this.beat) + 1.25 - tension * 0.6;
      this.thump(58, 0.16, 0.25 + tension * 0.3); if (tension > 0.45) setTimeout(() => this.thump(52, 0.14, 0.2 + tension * 0.2), 190);
    }
  }
  private thump(hz: number, len: number, v: number): void {
    const c = this.c!; const o = c.createOscillator(), g = c.createGain(), t = c.currentTime;
    o.frequency.setValueAtTime(hz * 1.7, t); o.frequency.exponentialRampToValueAtTime(hz, t + 0.05); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + len); o.connect(g).connect(this.pulse); o.start(t); o.stop(t + len); this.tidy(o, g);
  }
  private burst(v: number, pan: number, len: number, hz: number, q: number, type: BiquadFilterType, sweep = 1): void {
    const c = this.c!, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner();
    s.buffer = this.noise; s.loop = true; f.type = type; f.frequency.setValueAtTime(hz, t); f.frequency.exponentialRampToValueAtTime(Math.max(30, hz * sweep), t + len); f.Q.value = q; p.pan.value = pan;
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    s.connect(f).connect(g).connect(p).connect(this.out); s.start(t, Math.random() * 1.5); s.stop(t + len + 0.05); this.tidy(s, f, g, p);
  }
  private voice(v: number, pan: number, from: number, to: number, len: number, type: OscillatorType, formant: number, q = 3): void {
    const c = this.c!, t = c.currentTime, o = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner();
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.linearRampToValueAtTime(to, t + len); f.type = 'bandpass'; f.frequency.value = formant; f.Q.value = q; p.pan.value = pan;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + len * 0.2); g.gain.linearRampToValueAtTime(0, t + len);
    o.connect(f).connect(g).connect(p).connect(this.out); o.start(t); o.stop(t + len); this.tidy(o, f, g, p);
  }
  /** let go of a sound's nodes as soon as it ends */
  private tidy(src: AudioScheduledSourceNode, ...rest: AudioNode[]): void { this.live++; src.onended = () => { this.live--; src.disconnect(); for (const n of rest) n.disconnect(); }; }
  /** a jet: a roar that climbs until it is overhead, then falls away */
  private flyby(v: number, pan: number): void {
    const c = this.c!, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), p = c.createStereoPanner();
    s.buffer = this.noise; s.loop = true; f.type = 'bandpass'; f.Q.value = 0.8;
    f.frequency.setValueAtTime(260, t); f.frequency.exponentialRampToValueAtTime(1900, t + 2.9); f.frequency.exponentialRampToValueAtTime(320, t + 4.6);
    g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(0.75 * v, t + 2.9); g.gain.exponentialRampToValueAtTime(0.001, t + 4.7);
    p.pan.setValueAtTime(-0.7, t); p.pan.linearRampToValueAtTime(pan, t + 2.9); p.pan.linearRampToValueAtTime(0.7, t + 4.6);
    s.connect(f).connect(g).connect(p).connect(this.out); s.start(t); s.stop(t + 4.8); this.tidy(s, f, g, p);
  }
  /** v = loudness after distance, pan = left/right on screen */
  play(k: string, v = 1, pan = 0): void {
    if (k === 'bigboom' || k === 'strike') v = Math.max(k === 'strike' ? 0.4 : 0.55, v); // heard across the city
    if (!this.c || this.muted || v < 0.02 || this.c.state === 'closed' || document.hidden) return;
    if (this.live > 48 && QUIET.has(k)) return;
    const now = this.c.currentTime, gap: Record<string, number> = { shot: 0.045, scream: 0.35, bang: 0.12, groan: 0.5, flame: 0.09, hit: 0.07, die: 0.09 };
    if (now - (this.last[k] ?? -9) < (gap[k] ?? 0.03)) return;
    this.last[k] = now;
    const r = 0.85 + Math.random() * 0.3;
    switch (k) {
      case 'shot': this.burst(0.34 * v, pan, 0.11, 1900 * r, 0.8, 'bandpass', 0.25); break;
      case 'flame': this.burst(0.2 * v, pan, 0.3, 700 * r, 0.7, 'bandpass', 0.5); break;
      case 'boom': this.burst(1.1 * v, pan, 1.5, 800, 0.5, 'lowpass', 0.06); this.thump(34, 0.9, 1.1 * v); break;
      case 'strike': this.flyby(v, pan); break;
      case 'bigboom': this.thump(26, 1.6, 1.3 * v); this.burst(0.8 * v, pan, 0.18, 3200, 0.6, 'highpass', 0.4); this.burst(0.7 * v, pan, 3.4, 240, 0.7, 'lowpass', 0.25); break;
      case 'turn': this.voice(0.16 * v, pan, 130 * r, 74 * r, 0.7, 'sawtooth', 620 * r, 4); break;
      case 'warn': this.burst(0.5 * v, pan, 1.8, 120, 1.5, 'lowpass', 0.6); this.thump(44, 0.7, 0.5 * v); break;
      case 'collapse': this.thump(38, 1.1, 0.8 * v); this.burst(0.8 * v, pan, 2.4, 420, 0.5, 'lowpass', 0.15); break;
      case 'bite': this.burst(0.3 * v, pan, 0.16, 500 * r, 2, 'bandpass', 0.4); this.voice(0.3 * v, pan, 420 * r, 260, 0.4, 'sawtooth', 1100); break;
      case 'scream': this.voice(0.2 * v, pan, 560 * r, 760 * r, 0.5, 'sawtooth', 1500 * r, 5); break;
      case 'shriek': this.voice(0.6 * v, pan, 900, 1500, 1.1, 'sawtooth', 2100, 6); this.voice(0.4 * v, pan, 860, 1380, 1.1, 'square', 1700, 7); break;
      case 'groan': this.voice(0.3 * v, pan, 82 * r, 60 * r, 1.1, 'sawtooth', 430 * r, 4); break;
      case 'bang': this.thump(90 * r, 0.12, 0.35 * v); this.burst(0.12 * v, pan, 0.08, 340, 1, 'bandpass'); break;
      case 'break': case 'breach': this.burst(0.5 * v, pan, 0.6, 900, 0.8, 'lowpass', 0.2); break;
      case 'siren': this.voice(0.32 * v, pan, 420, 760, 0.62, 'square', 900, 1.5); break;
      case 'heal': this.voice(0.18 * v, pan, 660, 990, 0.3, 'sine', 900, 0.6); break;
      case 'board': this.voice(0.1 * v, pan, 520, 780, 0.12, 'triangle', 800, 0.6); break;
      case 'surge': this.burst(0.8 * v, pan, 1.4, 260, 0.6, 'lowpass', 0.3); this.voice(0.5 * v, pan, 70, 110, 1.6, 'sawtooth', 380, 3); break;
      case 'alarm': this.voice(0.24, 0, 520, 520, 0.16, 'square', 1000, 1); setTimeout(() => this.voice(0.24, 0, 390, 390, 0.26, 'square', 900, 1), 180); break;
      case 'good': [523, 659, 784].forEach((h, i) => setTimeout(() => this.voice(0.16, 0, h, h, 0.28, 'triangle', h, 0.5), i * 90)); break;
      case 'tap': this.voice(0.14, 0, 300, 240, 0.07, 'triangle', 500, 0.6); break;
      case 'no': this.voice(0.18, 0, 170, 140, 0.16, 'square', 400, 1); break;
      case 'place': case 'build': case 'land': this.thump(110, 0.16, 0.45 * v); this.burst(0.14 * v, pan, 0.14, 700, 1, 'bandpass'); break;
      case 'win': [392, 523, 659, 784].forEach((h, i) => setTimeout(() => this.voice(0.2, 0, h, h, 0.8, 'triangle', h, 0.5), i * 170)); break;
      case 'lose': [220, 208, 165, 110].forEach((h, i) => setTimeout(() => this.voice(0.3, 0, h, h * 0.97, 1, 'sawtooth', h * 3, 1), i * 280)); break;
    }
  }
}
