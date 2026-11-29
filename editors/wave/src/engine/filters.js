// What the rest of the engine is made of: a filter, a ramp and a delay line. The filter and the line work on
// one channel and keep its memory.
(function (root) {
  'use strict';

  const BLOCK = 128; // the most samples worked out at a time, as in an AudioWorklet
  const STEP = 16; // a filter that moves is worked out anew this often
  const TOP = 0.45; // no filter goes higher than this part of the sample rate
  const TINY = 1e-20;

  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const gainOf = (dB) => Math.pow(10, dB / 20);

  // A sound that dies away in something with a memory never gets to 0 by itself, and the processor works
  // many times slower on numbers below about 1e-308 (a silent formant took 11 % of real time, 2026-11-29).
  // Everything that keeps its own output passes it through here, often enough to never get that far.
  const calm = (x) => (x < TINY && x > -TINY ? 0 : x);

  // A state variable filter, for everything from a low pass to an EQ's shelf. It stays stable while it
  // moves. A new shape while it plays is reached evenly over the next part that is worked out, because at
  // once it would click.
  class Svf {
    constructor(rate) {
      this.rate = rate;
      this.goal = new Float64Array(5); // g (how high it is), k (how wide), and how much of the input, the
      this.now = new Float64Array(5); // band and the low part goes out
      this.set('low', 1000, 0);
      this.reset();
    }

    // low, high or band, with a resonance from 0 to 1. A band is as loud at its middle as what goes in.
    set(type, hz, resonance) { this.setK(type, hz, 2 - 1.96 * clamp(resonance, 0, 1)); }

    // A band by its width in Hz between the points 3 dB down.
    setBand(hz, width) { this.setK('band', hz, width / Math.max(1, hz)); }

    setK(type, hz, k) {
      const g = this.height(hz);
      if (type === 'low') this.put(g, k, 0, 0, 1);
      else if (type === 'high') this.put(g, k, 1, -k, -1);
      else if (type === 'band') this.put(g, k, 0, k, 0);
      else throw new Error('no such filter: ' + type);
    }

    // For an EQ: a bell or a shelf that lifts by dB.
    setEq(type, hz, q, dB) {
      const g = this.height(hz), A = Math.pow(10, dB / 40), root2 = Math.sqrt(A);
      if (type === 'bell') this.put(g, 1 / (q * A), 1, (A * A - 1) / (q * A), 0);
      else if (type === 'lowshelf') this.put(g / root2, 1 / q, 1, (A - 1) / q, A * A - 1);
      else if (type === 'highshelf') this.put(g * root2, 1 / q, A * A, ((1 - A) * A) / q, 1 - A * A);
      else throw new Error('no such filter: ' + type);
    }

    // Lets everything through unchanged. It stays where it is, so it can move from there and back.
    pass() { this.put(this.goal[0], this.goal[1], 1, 0, 0); }

    height(hz) { return Math.tan((Math.PI * clamp(hz, 10, TOP * this.rate)) / this.rate); }

    put(g, k, m0, m1, m2) {
      const { goal } = this;
      goal[0] = g; goal[1] = k; goal[2] = m0; goal[3] = m1; goal[4] = m2;
      if (this.fresh) this.now.set(goal);
      else this.moving = true;
    }

    reset() {
      this.s1 = this.s2 = 0;
      this.now.set(this.goal);
      this.fresh = true; // nothing has been heard: a new shape holds from the start
      this.moving = false;
    }

    process(x, from, to) { this.add(x, x, 1, 0, from, to, true); }

    // Adds `gain` times the filtered x to `out`, or with `replace` puts it there instead. `slope` is how much
    // the gain changes with each sample.
    add(x, out, gain, slope, from, to, replace = false) {
      this.fresh = false;
      if (!this.moving) {
        this.part(x, out, gain, slope, from, to, replace, 0);
        return;
      }
      for (let at = from; at < to; at += STEP) {
        this.part(x, out, gain + slope * (at - from), slope, at, Math.min(to, at + STEP), replace, 1 / (to - at));
      }
      this.now.set(this.goal);
      this.moving = false;
    }

    // `share`: how much of the way that is left to the goal each sample takes.
    part(x, out, gain, slope, from, to, replace, share) {
      const { now, goal } = this, n = to - from;
      now[0] += (goal[0] - now[0]) * share * n;
      now[1] += (goal[1] - now[1]) * share * n;
      const g = now[0], a1 = 1 / (1 + g * (g + now[1])), a2 = g * a1, a3 = g * a2;
      const slope0 = (goal[2] - now[2]) * share, slope1 = (goal[3] - now[3]) * share, slope2 = (goal[4] - now[4]) * share;
      let { s1, s2 } = this, m0 = now[2], m1 = now[3], m2 = now[4];
      for (let i = from; i < to; i++) {
        const v0 = x[i], v3 = v0 - s2;
        const v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3;
        s1 = 2 * v1 - s1;
        s2 = 2 * v2 - s2;
        m0 += slope0;
        m1 += slope1;
        m2 += slope2;
        gain += slope;
        const y = gain * (m0 * v0 + m1 * v1 + m2 * v2);
        out[i] = replace ? y : out[i] + y;
      }
      now[2] = m0;
      now[3] = m1;
      now[4] = m2;
      this.s1 = calm(s1);
      this.s2 = calm(s2);
    }
  }

  const SLOW = 0.06; // the part of a Ramp's way that is left it takes in each block: most of it in 0.1 seconds

  // A value that moves evenly over each block instead of jumping, which would click: all the way to what
  // it should be, or `part` of what is left of it. Call slope() first in a block and done() last.
  class Ramp {
    constructor(part = 1) {
      this.part = part;
      this.value = this.goal = null;
    }

    reset() { this.value = null; }

    // The change per sample over n samples. The first time, it starts where it should be.
    slope(target, n) {
      if (this.value === null || !Number.isFinite(this.value)) this.value = target;
      const gap = target - this.value;
      this.goal = Math.abs(gap) < 1e-6 ? target : this.value + gap * this.part;
      return (this.goal - this.value) / n;
    }

    done() { this.value = this.goal; }
  }

  // A line of samples read some time back, between two samples when the time is not a whole number.
  class DelayLine {
    constructor(longest) {
      let size = 1;
      while (size < longest + 4) size *= 2;
      this.data = new Float64Array(size);
      this.mask = size - 1;
      this.at = 0; // where the next sample is written
    }

    reset() { this.data.fill(0); }

    write(x) {
      this.data[this.at] = x;
      this.at = (this.at + 1) & this.mask;
    }

    // What was written `back` samples ago (1 is the last one).
    read(back) {
      const whole = Math.floor(back), part = back - whole, i = this.at - whole;
      const a = this.data[i & this.mask];
      return a + (this.data[(i - 1) & this.mask] - a) * part;
    }
  }

  const api = { Svf, Ramp, SLOW, DelayLine, clamp, calm, gainOf, BLOCK, STEP };
  root.EngineFilters = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
