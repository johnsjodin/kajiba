// The effects a track, a return and Master can have. Each one works in stereo and in place:
//   set(settings, tempo)   new settings, also while it plays
//   process(L, R, from, to) at most a block of 128
//   reset()                silent, as if it had just been made
//   latency                (some) how many samples it holds the sound back
// None of them makes objects while it plays, or uses the clock: what moves by itself counts samples.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { Svf, Ramp, SLOW, DelayLine, clamp, calm, gainOf } = need('EngineFilters', './filters.js');

  const TURN = 2 * Math.PI;

  // Times in seconds, levels and mixes 0 to 1, frequencies in Hz, the rest in dB unless it says otherwise.
  const DEFAULTS = {
    eq: { lowCut: 0, low: 0, mid: 0, midHz: 1000, high: 0 }, // lowCut 0: off
    compressor: { threshold: -18, ratio: 4, attack: 0.005, release: 0.12, makeUp: 0, mix: 1 },
    drive: { drive: 0.3, mix: 1 },
    chorus: { rate: 0.8, depth: 0.5, mix: 0.4 },
    filter: { type: 'low', cutoff: 4000, resonance: 0.1 },
    delay: { sync: true, beats: 0.75, seconds: 0.3, feedback: 0.4, tone: 6000, pingPong: false, mix: 0.3 },
    reverb: { decay: 2, size: 0.5, preDelay: 0.01, tone: 6000, mix: 0.3 },
    limiter: { ceiling: -1 },
  };

  class Eq {
    constructor(rate) {
      this.bands = Array.from({ length: 4 }, () => [new Svf(rate), new Svf(rate)]);
      this.set(DEFAULTS.eq);
    }

    set(s) {
      for (let side = 0; side < 2; side++) {
        const { bands } = this, cut = bands[0][side], low = bands[1][side], mid = bands[2][side], high = bands[3][side];
        if (s.lowCut > 0) cut.setK('high', s.lowCut, Math.SQRT2);
        else cut.pass();
        low.setEq('lowshelf', 150, Math.SQRT1_2, s.low);
        mid.setEq('bell', s.midHz, 0.9, s.mid);
        high.setEq('highshelf', 7000, Math.SQRT1_2, s.high);
      }
    }

    reset() { for (const pair of this.bands) for (const band of pair) band.reset(); }

    process(L, R, from, to) {
      for (let i = 0; i < this.bands.length; i++) {
        this.bands[i][0].process(L, from, to);
        this.bands[i][1].process(R, from, to);
      }
    }
  }

  const KNEE = 6; // dB over which the compressor begins to work

  class Compressor {
    constructor(rate) {
      this.rate = rate;
      this.mix = new Ramp();
      this.lift = new Ramp();
      this.set(DEFAULTS.compressor);
      this.reset();
    }

    set(s) {
      this.settings = s;
      this.up = 1 - Math.exp(-1 / (Math.max(0.0001, s.attack) * this.rate));
      this.down = 1 - Math.exp(-1 / (Math.max(0.001, s.release) * this.rate));
      this.liftTo = gainOf(s.makeUp);
    }

    reset() {
      this.reduction = 0; // how many dB it turns down right now
      this.mix.reset();
      this.lift.reset();
    }

    // How many dB of it is heard, for the meter: its mix blends in the sound as it was. The make-up is not counted.
    turnedDown() { return -20 * Math.log10(1 + (gainOf(-this.reduction) - 1) * (this.mix.value || 0)); }

    // Both sides are turned down alike, by the louder one, so the sound does not move sideways.
    process(L, R, from, to) {
      const { threshold, ratio, mix } = this.settings;
      const { up, down } = this;
      const hard = 1 - 1 / Math.max(1, ratio);
      const slope = this.mix.slope(mix, to - from), liftSlope = this.lift.slope(this.liftTo, to - from);
      let { reduction } = this, wet = this.mix.value, lift = this.lift.value;
      for (let i = from; i < to; i++) {
        wet += slope;
        lift += liftSlope;
        const level = Math.max(Math.abs(L[i]), Math.abs(R[i]));
        const over = level > 1e-6 ? 20 * Math.log10(level) - threshold : -120;
        const want = over <= -KNEE / 2 ? 0 : over >= KNEE / 2 ? over * hard : (hard * (over + KNEE / 2) * (over + KNEE / 2)) / (2 * KNEE);
        reduction += (want - reduction) * (want > reduction ? up : down);
        const gain = 1 + (gainOf(-reduction) * lift - 1) * wet;
        L[i] *= gain;
        R[i] *= gain;
      }
      this.reduction = calm(reduction);
      this.mix.done();
      this.lift.done();
    }
  }

  // The drive bends the sound's peaks, which makes new overtones. Those above half the sample rate would fold
  // down as false notes, so it is worked out at four times the rate and what is too high is filtered
  // away before it goes back. Bending with the area under the curve (the change in it between two
  // samples) takes away much of what would fold even there.
  const TIMES = 4;
  const TAPS = 49; // of the filter up and of the one down: together they hold the sound back 12 samples
  const DRIVE_DELAY = (TAPS - 1) / TIMES;
  const USUAL = 0.25; // a peak this high is as loud after the drive as before it

  // A low pass for four times the rate, at 0.9 of the old half rate (a sinc under a Blackman window).
  const KERNEL = new Float64Array(TAPS);
  {
    const middle = (TAPS - 1) / 2, cut = 0.9 / TIMES;
    let sum = 0;
    for (let i = 0; i < TAPS; i++) {
      const x = i - middle, turn = (TURN * (i + 1)) / (TAPS + 1); // 0 only outside
      KERNEL[i] = (x === 0 ? cut : Math.sin(Math.PI * cut * x) / (Math.PI * x)) * (0.42 - 0.5 * Math.cos(turn) + 0.08 * Math.cos(2 * turn));
      sum += KERNEL[i];
    }
    for (let i = 0; i < TAPS; i++) KERNEL[i] /= sum;
  }

  // A soft bend: straight in the middle, flat from 1 and up, and the area under it.
  const bend = (x) => (x >= 1 ? 1 : x <= -1 ? -1 : 1.5 * x - 0.5 * x * x * x);
  const area = (x) => { const a = Math.abs(x); return a >= 1 ? a - 0.375 : a * a * (0.75 - 0.125 * a * a); };

  const PAST = Math.ceil(TAPS / TIMES); // samples the filter up looks back on

  class DriveSide {
    constructor() {
      this.dry = new DelayLine(DRIVE_DELAY);
      // Each value is kept twice, so that the last ones always lie in a row.
      this.input = new Float64Array(PAST * 2);
      this.bent = new Float64Array(TAPS * 2);
      this.reset();
    }

    reset() {
      this.dry.reset();
      this.input.fill(0);
      this.bent.fill(0);
      this.inAt = this.bentAt = 0;
      this.last = this.lastArea = 0;
    }

    process(x, from, to, push, pushSlope, back, backSlope, wet, wetSlope) {
      const { input, bent, dry } = this;
      let { inAt, bentAt, last, lastArea } = this;
      for (let i = from; i < to; i++) {
        let y = 0;
        push += pushSlope;
        back += backSlope;
        wet += wetSlope;
        inAt = inAt === 0 ? PAST - 1 : inAt - 1; // the newest sample first
        input[inAt] = input[inAt + PAST] = x[i] * push;
        for (let p = 0; p < TIMES; p++) {
          let v = 0;
          for (let t = p, j = inAt; t < TAPS; t += TIMES, j++) v += KERNEL[t] * input[j];
          v *= TIMES;
          const now = area(v), step = v - last;
          const curved = Math.abs(step) > 1e-5 ? (now - lastArea) / step : bend((v + last) / 2);
          last = v;
          lastArea = now;
          bentAt = bentAt === 0 ? TAPS - 1 : bentAt - 1;
          bent[bentAt] = bent[bentAt + TAPS] = curved;
          // What goes back is taken at the first of the four, so that the delay is a whole number of samples.
          if (p === 0) for (let t = 0, j = bentAt; t < TAPS; t++, j++) y += KERNEL[t] * bent[j];
        }
        dry.write(x[i]);
        const plain = dry.read(DRIVE_DELAY + 1); // as late as the bent sound, or mixing them would hollow it out
        x[i] = plain + (y * back - plain) * wet;
      }
      this.inAt = inAt;
      this.bentAt = bentAt;
      this.last = last;
      this.lastArea = lastArea;
    }
  }

  class Drive {
    constructor() {
      this.left = new DriveSide();
      this.right = new DriveSide();
      this.latency = DRIVE_DELAY;
      this.mix = new Ramp();
      this.push = new Ramp();
      this.back = new Ramp();
      this.set(DEFAULTS.drive);
    }

    set(s) {
      this.settings = s;
      this.pushTo = gainOf(36 * clamp(s.drive, 0, 1)) / 1.5; // the bend's middle is 1.5 times as steep as no bend
      this.backTo = USUAL / bend(this.pushTo * USUAL);
    }

    reset() {
      this.left.reset();
      this.right.reset();
      this.mix.reset();
      this.push.reset();
      this.back.reset();
    }

    process(L, R, from, to) {
      const { mix } = this.settings, { push, back, pushTo, backTo } = this, n = to - from;
      const wetSlope = this.mix.slope(mix, n), pushSlope = push.slope(pushTo, n), backSlope = back.slope(backTo, n);
      this.left.process(L, from, to, push.value, pushSlope, back.value, backSlope, this.mix.value, wetSlope);
      this.right.process(R, from, to, push.value, pushSlope, back.value, backSlope, this.mix.value, wetSlope);
      this.mix.done();
      push.done();
      back.done();
    }
  }

  const CHORUS_MIDDLE = 0.014, CHORUS_SWING = 0.006; // seconds

  class Chorus {
    constructor(rate) {
      this.rate = rate;
      this.left = new DelayLine(0.03 * rate);
      this.right = new DelayLine(0.03 * rate);
      this.mix = new Ramp();
      this.swing = new Ramp(); // samples
      this.set(DEFAULTS.chorus);
      this.reset();
    }

    set(s) { this.settings = s; }

    reset() {
      this.left.reset();
      this.right.reset();
      this.turn = 0; // where its slow wave is, 0 to 1
      this.mix.reset();
      this.swing.reset();
    }

    process(L, R, from, to) {
      const { rate, left, right } = this, s = this.settings;
      const slope = this.mix.slope(s.mix, to - from);
      const middle = CHORUS_MIDDLE * rate, step = s.rate / rate, swingSlope = this.swing.slope(CHORUS_SWING * rate * clamp(s.depth, 0, 1), to - from);
      let wet = this.mix.value, swing = this.swing.value, { turn } = this;
      for (let i = from; i < to; i++) {
        wet += slope;
        swing += swingSlope;
        left.write(L[i]);
        right.write(R[i]);
        // The two sides swing a quarter of a turn apart, which makes it wide.
        L[i] += (left.read(middle + swing * Math.sin(TURN * turn)) - L[i] * 0.3) * wet;
        R[i] += (right.read(middle + swing * Math.cos(TURN * turn)) - R[i] * 0.3) * wet;
        turn += step;
        if (turn >= 1) turn -= 1;
      }
      this.turn = turn;
      this.mix.done();
      this.swing.done();
    }
  }

  class Filter {
    constructor(rate) {
      this.left = new Svf(rate);
      this.right = new Svf(rate);
      this.set(DEFAULTS.filter);
    }

    set(s) {
      this.left.set(s.type, s.cutoff, s.resonance);
      this.right.set(s.type, s.cutoff, s.resonance);
    }

    reset() {
      this.left.reset();
      this.right.reset();
    }

    process(L, R, from, to) {
      this.left.process(L, from, to);
      this.right.process(R, from, to);
    }
  }

  const LONGEST_DELAY = 4; // seconds

  class Delay {
    constructor(rate) {
      this.rate = rate;
      this.left = new DelayLine(LONGEST_DELAY * rate);
      this.right = new DelayLine(LONGEST_DELAY * rate);
      this.mix = new Ramp();
      this.time = new Ramp(SLOW);
      this.feedback = new Ramp();
      this.set(DEFAULTS.delay, 120);
      this.reset();
    }

    set(s, tempo) {
      this.settings = s;
      const seconds = s.sync ? (s.beats * 60) / tempo : s.seconds;
      this.samples = clamp(seconds, 0.001, LONGEST_DELAY) * this.rate;
      this.soften = 1 - Math.exp((-TURN * clamp(s.tone, 100, 20000)) / this.rate);
    }

    reset() {
      this.left.reset();
      this.right.reset();
      this.softL = this.softR = 0;
      this.mix.reset();
      this.time.reset();
      this.feedback.reset();
    }

    // A new time is reached little by little, which bends the pitch of what is in it for a moment, as tape does.
    process(L, R, from, to) {
      const { left, right, soften } = this, s = this.settings;
      const n = to - from, backSlope = this.feedback.slope(clamp(s.feedback, 0, 0.95), n);
      const mixSlope = this.mix.slope(s.mix, n), timeSlope = this.time.slope(this.samples, n);
      let wet = this.mix.value, time = this.time.value, feedback = this.feedback.value, { softL, softR } = this;
      for (let i = from; i < to; i++) {
        wet += mixSlope;
        feedback += backSlope;
        time += timeSlope;
        softL = calm(softL + (left.read(time) - softL) * soften);
        softR = calm(softR + (right.read(time) - softR) * soften);
        if (s.pingPong) { // the sound goes in on the left, and each repeat changes side
          left.write(calm((L[i] + R[i]) * 0.5 + softR * feedback));
          right.write(calm(softL * feedback));
        } else {
          left.write(calm(L[i] + softL * feedback));
          right.write(calm(R[i] + softR * feedback));
        }
        L[i] += (softL - L[i]) * wet;
        R[i] += (softR - R[i]) * wet;
      }
      this.softL = softL;
      this.softR = softR;
      this.mix.done();
      this.time.done();
      this.feedback.done();
    }
  }

  // The reverb: eight delays whose outputs are mixed into each other's inputs (a feedback delay network),
  // after a row of short ones that smear the sound so that single echoes are not heard.
  const LINES = 8;
  const LENGTHS = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0599, 0.0677, 0.0731]; // seconds, at size 0.5
  const SMEAR = [[0.0047, 0.0051], [0.0036, 0.0039], [0.0127, 0.0121], [0.0093, 0.0099]]; // left, right
  const SMEARED = 0.6;
  const SWAY = 6; // samples the lines' lengths sway, so that the ringing does not sound like metal
  const SWAY_HZ = 0.7; // how many times a second they sway
  const FASTEST_SWAY = 3; // Hz: a sway fitted to a loop is never faster, or it would be heard as a warble
  const REVERB_LEVEL = 0.5; // the reverb alone is about as loud as what goes in at a decay of 2 seconds

  class Smear {
    constructor(samples) {
      this.line = new DelayLine(samples);
      this.samples = samples;
    }

    next(x) {
      const old = this.line.read(this.samples), v = calm(x - old * SMEARED);
      this.line.write(v);
      return old + v * SMEARED;
    }
  }

  class Reverb {
    constructor(rate) {
      this.rate = rate;
      this.pre = [new DelayLine(0.25 * rate), new DelayLine(0.25 * rate)];
      this.smear = [0, 1].map((side) => SMEAR.map((pair) => new Smear(Math.round(pair[side] * rate))));
      this.lines = LENGTHS.map((s) => new DelayLine(s * 1.5 * rate + 2 * SWAY + 2));
      this.length = Array.from({ length: LINES }, () => new Ramp(SLOW));
      this.keep = Array.from({ length: LINES }, () => new Ramp(SLOW));
      this.lengthTo = new Float64Array(LINES); // samples
      this.keepTo = new Float64Array(LINES); // how much of a line's sound is left after one turn
      this.lengthAt = new Float64Array(LINES); // where they are now, and how much they change with each sample
      this.keepAt = new Float64Array(LINES);
      this.lengthSlope = new Float64Array(LINES);
      this.keepSlope = new Float64Array(LINES);
      this.soft = new Float64Array(LINES);
      this.out = new Float64Array(LINES);
      this.mix = new Ramp();
      this.before = new Ramp(SLOW); // the pre-delay
      this.step = SWAY_HZ / rate; // how far the sway goes in a sample, a whole sway being 1
      this.set(DEFAULTS.reverb);
      this.reset();
    }

    // In a loop of `samples` (Render with Loop, Kajiba's docs/wave-loop.md) the sway makes a whole number of sways each time round,
    // as near its own pace as that can be, so that each time round is the same, sample by sample, and the file has no seam. A loop
    // too short for one sway at FASTEST_SWAY holds it still.
    fitSway(samples) {
      if (!(samples > 0)) return;
      const step = Math.max(1, Math.round((SWAY_HZ * samples) / this.rate)) / samples;
      this.step = step <= FASTEST_SWAY / this.rate ? step : 0;
    }

    set(s) {
      this.settings = s;
      for (let k = 0; k < LINES; k++) {
        const seconds = LENGTHS[k] * (0.5 + clamp(s.size, 0, 1));
        this.lengthTo[k] = seconds * this.rate;
        this.keepTo[k] = Math.pow(10, (-3 * seconds) / Math.max(0.1, s.decay)); // 60 dB down after `decay`
      }
      this.preSamples = Math.max(1, clamp(s.preDelay, 0, 0.2) * this.rate);
      this.soften = 1 - Math.exp((-TURN * clamp(s.tone, 200, 20000)) / this.rate);
    }

    reset() {
      for (const line of this.pre) line.reset();
      for (const side of this.smear) for (const s of side) s.line.reset();
      for (const line of this.lines) line.reset();
      this.soft.fill(0);
      this.out.fill(0);
      for (let k = 0; k < LINES; k++) { this.length[k].reset(); this.keep[k].reset(); }
      this.turn = 0;
      this.before.reset();
      this.mix.reset();
    }

    process(L, R, from, to) {
      const { lines, length, keep, lengthAt, keepAt, lengthSlope, keepSlope, soft, out, pre, smear, soften } = this, s = this.settings, n = to - from;
      for (let k = 0; k < LINES; k++) {
        lengthSlope[k] = length[k].slope(this.lengthTo[k], n);
        keepSlope[k] = keep[k].slope(this.keepTo[k], n);
        lengthAt[k] = length[k].value;
        keepAt[k] = keep[k].value;
      }
      const preSlope = this.before.slope(this.preSamples, n);
      const slope = this.mix.slope(s.mix, n), { step } = this;
      let wet = this.mix.value, preSamples = this.before.value, { turn } = this;
      // The sway, sample by sample: a sine turned on by `step` each sample, from where it is (as cheap as drawing a line between two
      // worked out once a block, and the same each time round a loop however the blocks fall, which a line is not: fitSway).
      const spinCos = Math.cos(TURN * step), spinSin = Math.sin(TURN * step);
      let swaySin = Math.sin(TURN * turn), swayCos = Math.cos(TURN * turn);
      for (let i = from; i < to; i++) {
        wet += slope;
        preSamples += preSlope;
        pre[0].write(L[i]);
        pre[1].write(R[i]);
        let a = pre[0].read(preSamples), b = pre[1].read(preSamples);
        for (let k = 0; k < SMEAR.length; k++) { a = smear[0][k].next(a); b = smear[1][k].next(b); }
        const sway = SWAY * swaySin, turned = swaySin * spinCos + swayCos * spinSin;
        swayCos = swayCos * spinCos - swaySin * spinSin;
        swaySin = turned;
        let sum = 0;
        for (let k = 0; k < LINES; k++) {
          lengthAt[k] += lengthSlope[k];
          keepAt[k] += keepSlope[k];
          soft[k] = calm(soft[k] + (lines[k].read(lengthAt[k] + (k & 1 ? sway : -sway) + SWAY) - soft[k]) * soften);
          out[k] = soft[k] * keepAt[k];
          sum += out[k];
        }
        sum *= 2 / LINES; // each line gets its own sound minus a share of them all: nothing is lost or added
        for (let k = 0; k < LINES; k++) lines[k].write(calm((k & 1 ? b : a) + out[k] - sum));
        const wetL = (out[0] - out[2] + out[4] - out[6]) * REVERB_LEVEL, wetR = (out[1] - out[3] + out[5] - out[7]) * REVERB_LEVEL;
        L[i] += (wetL - L[i]) * wet;
        R[i] += (wetR - R[i]) * wet;
      }
      for (let k = 0; k < LINES; k++) { length[k].done(); keep[k].done(); }
      this.before.done();
      turn += step * n;
      this.turn = turn - Math.floor(turn);
      this.mix.done();
    }
  }

  const LOOK_AHEAD = 0.002, LIMIT_RELEASE = 0.08; // seconds

  // Nothing gets past the ceiling. The sound is held back a little, so the level can go down evenly before
  // a peak comes. For each sample, the level used is the mean of `window` levels, and every one of them is
  // safe for that sample, so the mean is too. It works with a ceiling of 1, on the sound divided by the real
  // ceiling, and multiplies after. So the real one can move while it plays and still nothing gets past it.
  class Limiter {
    constructor(rate) {
      const window = Math.max(2, Math.round(LOOK_AHEAD * rate));
      this.window = window;
      this.latency = window - 1; // samples
      this.left = new DelayLine(window);
      this.right = new DelayLine(window);
      this.levels = new Float64Array(window); // the levels the mean is made of
      this.lowAt = new Float64Array(window + 1); // the lowest levels in the window, in rising order:
      this.low = new Float64Array(window + 1); // when each came, and what it is
      this.recover = 1 - Math.exp(-1 / (LIMIT_RELEASE * rate));
      this.ceiling = new Ramp(SLOW);
      this.set(DEFAULTS.limiter);
      this.reset();
    }

    set(s) { this.ceilingTo = gainOf(Math.min(0, s.ceiling)); }

    reset() {
      this.left.reset();
      this.right.reset();
      this.ceiling.reset();
      this.levels.fill(1);
      this.sum = this.window;
      this.level = 1;
      this.count = 0; // samples so far
      this.head = this.size = 0;
      this.reduction = 0; // dB, for the meter
    }

    process(L, R, from, to) {
      const { window, left, right, levels, low, lowAt, recover } = this, room = low.length;
      const slope = this.ceiling.slope(this.ceilingTo, to - from);
      let ceiling = this.ceiling.value;
      for (let i = from; i < to; i++) {
        ceiling += slope;
        const l = L[i] / ceiling, r = R[i] / ceiling;
        const top = Math.max(Math.abs(l), Math.abs(r));
        const safe = top > 1 ? 1 / top : 1;
        // The lowest safe level among the last `window` samples.
        while (this.size && low[(this.head + this.size - 1) % room] >= safe) this.size--;
        low[(this.head + this.size) % room] = safe;
        lowAt[(this.head + this.size) % room] = this.count;
        this.size++;
        if (lowAt[this.head] <= this.count - window) { this.head = (this.head + 1) % room; this.size--; }
        const lowest = low[this.head];
        this.level = lowest < this.level ? lowest : this.level + (lowest - this.level) * recover;
        const place = this.count % window;
        this.sum += this.level - levels[place];
        levels[place] = this.level;
        this.count++;
        left.write(l);
        right.write(r);
        const gain = this.sum / window;
        // The last step only takes away what rounding may add.
        L[i] = clamp(left.read(window) * gain, -1, 1) * ceiling;
        R[i] = clamp(right.read(window) * gain, -1, 1) * ceiling;
      }
      this.ceiling.done();
      this.reduction = -20 * Math.log10(this.sum / window);
    }
  }

  const TYPES = { eq: Eq, compressor: Compressor, drive: Drive, chorus: Chorus, filter: Filter, delay: Delay, reverb: Reverb, limiter: Limiter };

  // A new effect of a type, with its settings (the missing ones from DEFAULTS).
  function create(type, rate, settings = {}, tempo = 120) {
    if (!Object.hasOwn(TYPES, type)) throw new Error('no such effect: ' + type);
    const effect = new TYPES[type](rate);
    effect.set({ ...DEFAULTS[type], ...settings }, tempo);
    effect.reset();
    return effect;
  }

  const api = { create, DEFAULTS, NAMES: Object.keys(TYPES) };
  root.EngineEffects = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
