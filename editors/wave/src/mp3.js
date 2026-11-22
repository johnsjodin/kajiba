// MP3 export around an encoder (lamejs in the page): what the encoder is
// given, and in what pieces. No browser APIs, so the same file runs in the page
// (classic script) and in node tests, where a stand-in encoder is used.
(function (root) {
  'use strict';

  const DSP = root.DSP || (typeof require === 'function' ? require('./dsp.js') : null);
  const WAV = root.WAV || (typeof require === 'function' ? require('./wav.js') : null);

  // The sample rates an MP3 can have; a sound at any other rate is saved at FALLBACK_RATE.
  const RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];
  const FALLBACK_RATE = 44100;
  const FRAME = 1152; // samples per MP3 frame, which the encoder is fed one at a time

  // The sound as an MP3 can hold it: mono or stereo (channels past the second
  // are left out), at a rate an MP3 can have.
  function prepare(chs, sampleRate) {
    if (chs.length > 2) chs = chs.slice(0, 2);
    if (!RATES.includes(sampleRate)) {
      chs = DSP.resample(chs, Math.round((chs[0].length * FALLBACK_RATE) / sampleRate));
      sampleRate = FALLBACK_RATE;
    }
    return { chs, sampleRate };
  }

  // The MP3 as a list of Uint8Array parts. `Encoder` is lamejs.Mp3Encoder, or
  // anything with its shape: new Encoder(channels, rate, kbps), then
  // encodeBuffer(left[, right]) per frame of 16-bit samples, and flush().
  function encode(chs, sampleRate, kbps, Encoder) {
    const ready = prepare(chs, sampleRate);
    const enc = new Encoder(ready.chs.length, ready.sampleRate, kbps);
    const ints = ready.chs.map(WAV.floatToInt16);
    const parts = [];
    for (let i = 0; i < ints[0].length; i += FRAME) {
      const l = ints[0].subarray(i, i + FRAME);
      const out = ints.length === 2 ? enc.encodeBuffer(l, ints[1].subarray(i, i + FRAME)) : enc.encodeBuffer(l);
      if (out.length) parts.push(new Uint8Array(out));
    }
    const tail = enc.flush();
    if (tail.length) parts.push(new Uint8Array(tail));
    return parts;
  }

  const api = { RATES, FALLBACK_RATE, FRAME, prepare, encode };
  root.Mp3 = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
