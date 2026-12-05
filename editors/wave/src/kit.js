// The drum kit a new drum track has: ten calculated sounds, with no files. The settings of a pad are in
// engine/drums.js, and what is left out here is as there. `volume` makes each one as loud as it usually is
// beside the others (tests/kit.test.js measures them). No browser APIs.
(function (root) {
  'use strict';

  const HATS = 1; // the closed hat stops the open one

  const STARTER = [
    { name: 'Kick', volume: 0, drive: 0.12, synth: { tone: 48, body: 1, bodyDecay: 0.5, click: 0.25 }, drop: { amount: 30, time: 0.07 } },
    { name: 'Snare', volume: -2.5, synth: { tone: 185, body: 0.55, bodyDecay: 0.16, noise: 0.75, bright: 1600, noiseDecay: 0.22, click: 0.15 }, drop: { amount: 9, time: 0.03 } },
    { name: 'Ghost', volume: -11, synth: { tone: 195, body: 0.5, bodyDecay: 0.08, noise: 0.7, bright: 2000, noiseDecay: 0.11, click: 0.05 }, drop: { amount: 5, time: 0.02 } },
    { name: 'Hat', volume: -1.5, pan: 0.12, choke: HATS, synth: { body: 0, noise: 0.35, metal: 0.8, bright: 7500, noiseDecay: 0.07 } },
    { name: 'Open hat', volume: -2.5, pan: 0.12, choke: HATS, synth: { body: 0, noise: 0.35, metal: 0.8, bright: 7000, noiseDecay: 0.55 } },
    { name: 'Ride', volume: -2.5, pan: 0.25, tune: 4, synth: { body: 0, noise: 0.12, metal: 0.9, bright: 5200, noiseDecay: 1.4, click: 0.12 } },
    { name: 'Crash', volume: -5.5, pan: -0.2, tune: 2, synth: { body: 0, noise: 0.8, metal: 0.6, bright: 3400, noiseDecay: 2 } },
    { name: 'Clap', volume: 3, filter: { type: 'band', cutoff: 1500, resonance: 0.25 }, synth: { body: 0, noise: 1, bright: 700, noiseDecay: 0.2 } },
    { name: 'Tom high', volume: -1.5, pan: -0.15, synth: { tone: 160, body: 0.9, bodyDecay: 0.4, noise: 0.06, bright: 3000, noiseDecay: 0.05, click: 0.1 }, drop: { amount: 7, time: 0.09 } },
    { name: 'Tom low', volume: -1.5, pan: 0.15, synth: { tone: 98, body: 0.95, bodyDecay: 0.55, noise: 0.06, bright: 2500, noiseDecay: 0.05, click: 0.1 }, drop: { amount: 7, time: 0.11 } },
  ];

  // The kind of drum a name says, or '' when it says none: so that a beat goes on with a kick when another kit calls it something else.
  function kindOf(name) {
    const words = name.toLowerCase();
    if (/kick|\bbd\b|bass ?drum/.test(words)) return 'kick';
    if (/snare|\bsd\b|ghost/.test(words)) return 'snare';
    if (/hat|\bhh\b/.test(words)) return /open/.test(words) ? 'open hat' : /pedal|foot/.test(words) ? 'pedal hat' : 'hat';
    for (const kind of ['ride', 'crash', 'clap', 'tom']) if (words.includes(kind)) return kind;
    return '';
  }
  // How high a name says that a drum is: 1, -1, or 0 when it does not say.
  const heightOf = (name) => (/high|\bhi\b/i.test(name) ? 1 : /low|\blo\b|floor/i.test(name) ? -1 : 0);

  // What General MIDI has on a key of a drum kit, where that is a kind of drum (kindOf). Most SoundFont kits follow it.
  const GM = {
    35: 'Acoustic Bass Drum', 36: 'Bass Drum 1', 38: 'Acoustic Snare', 39: 'Hand Clap', 40: 'Electric Snare', 41: 'Low Floor Tom', 42: 'Closed Hi-Hat',
    43: 'High Floor Tom', 44: 'Pedal Hi-Hat', 45: 'Low Tom', 46: 'Open Hi-Hat', 47: 'Low-Mid Tom', 48: 'Hi-Mid Tom', 49: 'Crash Cymbal 1', 50: 'High Tom',
    51: 'Ride Cymbal 1', 53: 'Ride Bell', 57: 'Crash Cymbal 2', 59: 'Ride Cymbal 2',
  };
  // A drum on a key of a kit that follows General MIDI: its own name when that says what kind of drum it is (a recording's
  // name often says none, "Sine"), otherwise the one the key has. A hat is the open or pedal one that the key says.
  function drumName(name, key) {
    const own = kindOf(name), its = Object.hasOwn(GM, key) ? GM[key] : '';
    return its && (!own || (own === 'hat' && ['open hat', 'pedal hat'].includes(kindOf(its)))) ? its : name;
  }

  const api = { STARTER, GM, kindOf, heightOf, drumName };
  root.WaveKit = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
