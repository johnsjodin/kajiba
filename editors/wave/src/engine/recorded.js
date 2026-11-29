// Recorded sounds in a song: made ready once, off the audio thread (prepare), and played at any pitch, from any
// part of them, in either direction and round a loop (play). Used by the sampler and the drums.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { clamp } = need('EngineFilters', './filters.js');

  const PAD = 4; // silent samples at each end, so that what reads between samples never reads outside
  const SIZES = 8; // at most: the last one is for a sound played seven octaves up
  const SMALLEST = 64; // samples
  const LOUDEST = 4; // a sample that is louder than this is not sound
  const REACH = 15; // how many samples the filter below reaches to each side
  const EDGE = 32; // samples (of what is played) that a part begins and ends over, so that its ends do not click
  const SHORTEST = 16; // samples in a loop

  // Half of a low pass that leaves out everything above half of what there was, which would be heard as other
  // tones when every other sample is taken away.
  const HALF = Array.from({ length: REACH + 1 }, (_, k) => {
    const window = 0.5 + 0.5 * Math.cos((Math.PI * k) / (REACH + 1));
    return (k === 0 ? 0.5 : Math.sin((Math.PI * k) / 2) / (Math.PI * k)) * window;
  });
  const SUM = HALF.reduce((sum, x, k) => sum + (k ? 2 * x : x), 0);

  // A copy with silence round it, and nothing in it that is not sound.
  function padded(channel) {
    const out = new Float32Array(channel.length + 2 * PAD);
    for (let i = 0; i < channel.length; i++) {
      const x = channel[i];
      out[PAD + i] = x === x ? clamp(x, -LOUDEST, LOUDEST) : 0;
    }
    return out;
  }

  // The same sound with half as many samples.
  function halved(x) {
    const length = x.length - 2 * PAD, half = Math.ceil(length / 2), out = new Float32Array(half + 2 * PAD);
    for (let i = 0; i < half; i++) {
      const at = PAD + 2 * i;
      let sum = x[at] * HALF[0];
      for (let k = 1; k <= REACH; k++) sum += ((at - k >= 0 ? x[at - k] : 0) + (at + k < x.length ? x[at + k] : 0)) * HALF[k];
      out[PAD + i] = sum / SUM;
    }
    return out;
  }

  // A sound ({ sr, chs }) made ready to be played: { rate, length, sizes: [{ left, right }] }, each size with
  // half the samples of the one before. (A mono sound has the same array on both sides.) The page does
  // this: it takes a while for a long sound.
  function prepare({ sr, chs }) {
    const left = padded(chs[0]), right = chs.length > 1 ? padded(chs[1]) : left;
    const sizes = [{ left, right }];
    while (sizes.length < SIZES) {
      const last = sizes[sizes.length - 1];
      if (last.left.length - 2 * PAD < SMALLEST) break;
      const half = halved(last.left);
      sizes.push({ left: half, right: last.right === last.left ? half : halved(last.right) });
    }
    return { rate: sr, length: chs[0].length, sizes };
  }

  // How many samples a sound needs at most when it has been made ready, and how many it then holds: each size
  // is half of the one before, so together they are less than two of the first.
  const roomOf = (chs) => Math.min(chs.length, 2) * 2 * (chs[0].length + SIZES * (PAD + 1));
  const samplesOf = ({ sizes }) => sizes.reduce((sum, { left, right }) => sum + left.length + (right === left ? 0 : right.length), 0);

  // Its memory, each piece once, to be handed over from one thread to another.
  const buffersOf = ({ sizes }) => [...new Set(sizes.flatMap(({ left, right }) => [left.buffer, right.buffer]))];

  // Which size to play so many samples at a time from (`step`): the one where it is nearest to one at a time.
  const sizeFor = (sound, step) => clamp(Math.floor(Math.log2(Math.max(step, 1e-9)) + 0.5), 0, sound.sizes.length - 1);

  // The sound between samples: a curve through the four nearest ones.
  function between(x, at) {
    const k = Math.floor(at), t = at - k, a = x[k - 1], b = x[k], c = x[k + 1], d = x[k + 2];
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
  }

  // Puts n samples of a voice's sound in two arrays. `clip` is the part of it: { start, end (0: to its end),
  // reverse, loop: { on, start, end (0: to the part's end), fade } }, in samples of the sound. `step` is how
  // many of those each sample is. v.phase[0] is how far into the part it is, and v.ended says that it has
  // come to its end. With v.whole the loop is not used, or it would never end. The first of them is at `first` in the arrays.
  function play(v, clip, step, level, left, right, n, first = 0) {
    const { sound } = v, size = sound.sizes[v.size], scale = 1 / (1 << v.size);
    const end = clip.end > 0 ? Math.min(clip.end, sound.length) : sound.length, start = Math.min(clip.start, end), length = end - start;
    // The loop, as far into the part as it is played.
    const { loop, reverse } = clip;
    let from = 0, to = 0, fade = 0;
    if (loop.on && !v.whole) {
      const a = clamp(loop.start, start, end), b = loop.end > 0 ? clamp(loop.end, a, end) : end;
      from = reverse ? end - b : a - start;
      to = reverse ? end - a : b - start;
    }
    const loops = to - from >= SHORTEST, turn = to - from;
    if (loops) fade = Math.min(loop.fade, from, turn);
    const edge = EDGE * step, soft = start > 0 || reverse; // the sound's own start is as it is
    const L = size.left, R = size.right, mono = L === R;
    let at = v.phase[0], i = 0;
    for (; i < n; i++, at += step) {
      if (loops) {
        if (at >= to) at = from + ((at - from) % turn);
      } else if (at >= length) {
        v.ended = true;
        break;
      }
      let gain = level;
      if (!loops && length - at < edge) gain *= (length - at) / edge;
      if (soft && at < edge) gain *= at / edge;
      const x = PAD + (reverse ? end - 1 - at : start + at) * scale;
      let l = between(L, x), r = mono ? l : between(R, x);
      // Near its end, the loop fades over to what comes before its start, so that the two ends meet.
      if (fade > 0 && at > to - fade) {
        const w = (at - to + fade) / fade, y = PAD + (reverse ? end - 1 - at + turn : start + at - turn) * scale;
        const l2 = between(L, y);
        l += (l2 - l) * w;
        r = mono ? l : r + (between(R, y) - r) * w;
      }
      left[first + i] = l * gain;
      right[first + i] = r * gain;
    }
    for (; i < n; i++) left[first + i] = right[first + i] = 0;
    v.phase[0] = at;
  }

  const api = { prepare, roomOf, samplesOf, buffersOf, sizeFor, play, PAD };
  root.EngineRecorded = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
