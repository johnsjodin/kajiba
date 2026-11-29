// Wave's own presets. What is left out of one is as in a new instrument. A sampler's say nothing about its
// sounds, which stay. A kit's drums have the same names as the starter kit's, so that a beat plays the same drums
// with another kit. All of them are about as loud as each other (tests/presets.test.js). No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { STARTER } = need('WaveKit', './kit.js');

  const osc = (wave, octave, level) => ({ on: true, wave, octave, level });
  const OFF = { on: false };
  const stages = (attack, decay, sustain, release) => ({ attack, decay, sustain, release });
  const vibrato = (depth) => ({ rate: 5.2, depth, moves: ['pitch'] });
  // The effects after it, with how much of each is heard.
  const chorus = (mix) => ({ type: 'chorus', settings: { mix } });
  const room = (mix, decay = 1.8) => ({ type: 'reverb', settings: { mix, decay } });
  const echo = (mix, beats = 0.75, feedback = 0.35) => ({ type: 'delay', settings: { mix, beats, feedback, pingPong: true } });
  const dirt = (drive, mix = 1) => ({ type: 'drive', settings: { drive, mix } });

  // In each group: its name, and its presets.
  const SYNTH = [
    ['Pads', [
      { name: 'Warm pad',
        synth: { oscillators: [osc('saw', 0, 0.6), osc('triangle', -1, 0.6)], unison: 5, detune: 18, filter: { cutoff: 1300, resonance: 0.1, envelope: 1, keyTrack: 0.3 }, volumeEnvelope: stages(0.6, 1, 0.85, 1.6), filterEnvelope: stages(1.4, 1.5, 0.5, 1.6) },
        lfo: { rate: 0.15, depth: 0.12, moves: ['cutoff'] }, effects: [chorus(0.3), room(0.25, 2.6)] },
      { name: 'Glass pad',
        synth: { oscillators: [osc('sine', 0, 0.8), osc('triangle', 1, 0.4)], unison: 3, detune: 12, filter: { cutoff: 9000 }, volumeEnvelope: stages(0.25, 1.2, 0.6, 2.2) },
        lfo: { rate: 4, depth: 0.15, moves: ['volume'] }, effects: [room(0.35, 3)] },
      { name: 'Strings',
        synth: { oscillators: [osc('saw', 0, 0.8), OFF], unison: 5, detune: 25, filter: { cutoff: 4200, keyTrack: 0.4 }, volumeEnvelope: stages(0.18, 0.5, 0.85, 0.5) },
        lfo: vibrato(0.04), effects: [room(0.25, 2.2)] },
    ]],
    ['Voices', [
      { name: 'Strings to choir',
        synth: { oscillators: [osc('saw', 0, 0.8), OFF], unison: 5, detune: 25, filter: { cutoff: 5500, keyTrack: 0.4 }, volumeEnvelope: stages(0.3, 0.5, 0.85, 0.9) },
        formant: { mix: 0.75, vowel: 1.2, glide: 0.4 }, lfo: { rate: 0.12, depth: 0.6, moves: ['vowel'] }, effects: [chorus(0.3), room(0.35, 2.6)] },
      { name: 'Choir ahh',
        synth: { oscillators: [osc('saw', 0, 0.75), osc('saw', 0, 0.75)], noise: 0.05, unison: 5, detune: 20, filter: { cutoff: 5200 }, volumeEnvelope: stages(0.25, 0.5, 0.9, 0.7) },
        formant: { mix: 0.9, vowel: 0 }, lfo: vibrato(0.05), effects: [room(0.35, 2.6)] },
      { name: 'Robot vowels',
        synth: { oscillators: [osc('saw', 0, 0.6), osc('square', -1, 0.4)], filter: { cutoff: 7000 }, volumeEnvelope: stages(0.005, 0.2, 1, 0.08) },
        formant: { mix: 1, vowel: 2, glide: 0.02 }, lfo: { shape: 'random', sync: true, beats: 0.5, depth: 1, moves: ['vowel'] }, effects: [echo(0.2, 0.5)] },
    ]],
    ['Leads', [
      { name: 'Saw lead',
        synth: { oscillators: [osc('saw', 0, 0.8), osc('square', -1, 0.25)], unison: 3, detune: 14, filter: { cutoff: 3500, resonance: 0.2, envelope: 1.2, keyTrack: 0.5 }, volumeEnvelope: stages(0.005, 0.3, 0.75, 0.15) },
        lfo: vibrato(0.05), effects: [echo(0.2)] },
      { name: 'Square lead',
        synth: { oscillators: [osc('square', 0, 0.7), OFF], filter: { cutoff: 5000, keyTrack: 0.5 }, volumeEnvelope: stages(0.005, 0.15, 0.7, 0.1) },
        lfo: vibrato(0.06), effects: [echo(0.15, 0.5, 0.25)] },
    ]],
    ['Bass', [
      { name: 'Sub bass',
        synth: { oscillators: [osc('sine', -1, 0.9), osc('triangle', -1, 0.2)], filter: { cutoff: 900 }, volumeEnvelope: stages(0.005, 0.2, 0.9, 0.12) } },
      { name: 'Reese bass',
        synth: { oscillators: [osc('saw', -1, 0.8), OFF], unison: 3, detune: 40, filter: { cutoff: 700, resonance: 0.25 }, volumeEnvelope: stages(0.005, 0.2, 0.95, 0.12) },
        lfo: { rate: 0.3, depth: 0.15, moves: ['cutoff'] } },
      { name: 'Acid bass',
        synth: { oscillators: [osc('saw', -1, 1), OFF], filter: { cutoff: 320, resonance: 0.8, envelope: 3.6, keyTrack: 0.3 }, volumeEnvelope: stages(0.003, 0.4, 0.5, 0.06), filterEnvelope: stages(0.003, 0.22, 0, 0.1) }, effects: [dirt(0.2)] },
    ]],
    ['Plucks and keys', [
      { name: 'Bell pluck',
        synth: { oscillators: [osc('sine', 0, 1), osc('sine', 2, 0.45)], filter: { cutoff: 12000 }, volumeEnvelope: stages(0.002, 1.4, 0, 1.2) }, effects: [echo(0.15), room(0.15, 2.2)] },
      { name: 'Soft pluck',
        synth: { oscillators: [osc('triangle', 0, 1), osc('square', 0, 0.85)], filter: { cutoff: 1600, envelope: 2.5, keyTrack: 0.5 }, volumeEnvelope: stages(0.002, 0.9, 0, 0.4), filterEnvelope: stages(0.002, 0.35, 0, 0.3) }, effects: [room(0.12)] },
      { name: 'Organ',
        synth: { oscillators: [osc('sine', 0, 0.6), osc('sine', 1, 0.4)], filter: { cutoff: 12000 }, volumeEnvelope: stages(0.005, 0.1, 1, 0.06) },
        lfo: { rate: 6, depth: 0.1, moves: ['volume'] }, effects: [chorus(0.35)] },
    ]],
    ['Sound effects', [
      { name: 'Wind',
        synth: { oscillators: [OFF, OFF], noise: 1, filter: { type: 'low', cutoff: 900, resonance: 0.75, keyTrack: 1 }, volumeEnvelope: stages(1.2, 1, 1, 2) },
        lfo: { rate: 0.13, depth: 0.35, moves: ['cutoff'] }, effects: [room(0.15, 3)] },
      { name: 'Alien signal',
        synth: { oscillators: [osc('triangle', 1, 1), OFF], filter: { cutoff: 2600, resonance: 0.3 }, volumeEnvelope: stages(0.02, 0.2, 0.9, 0.4) },
        lfo: { shape: 'random', rate: 9, depth: 0.8, moves: ['pitch'] }, effects: [echo(0.2, 0.75, 0.5), room(0.15, 2.6)] },
    ]],
  ];

  const SAMPLER = [
    ['Shapes for your sounds', [
      { name: 'As recorded' },
      { name: 'Soft pad', sampler: { filter: { cutoff: 2800 }, volumeEnvelope: stages(0.6, 1, 0.9, 1.6) }, effects: [chorus(0.25), room(0.3, 2.6)] },
      { name: 'Short pluck', sampler: { filter: { cutoff: 1400, envelope: 3 }, volumeEnvelope: stages(0, 0.45, 0, 0.25), filterEnvelope: stages(0, 0.2, 0, 0.2) } },
      { name: 'To a choir', sampler: { volumeEnvelope: stages(0.2, 0.5, 1, 0.8) }, formant: { mix: 0.75, vowel: 1.2, glide: 0.4 }, lfo: { rate: 0.12, depth: 0.6, moves: ['vowel'] }, effects: [chorus(0.3), room(0.35, 2.6)] },
      { name: 'Old tape', sampler: { filter: { cutoff: 3000, resonance: 0.15 }, volumeEnvelope: stages(0.01, 0.2, 1, 0.3) }, lfo: { rate: 0.6, depth: 0.07, moves: ['pitch'] }, effects: [dirt(0.12, 0.5)] },
      { name: 'Behind a door', sampler: { filter: { cutoff: 450 }, volumeEnvelope: stages(0, 0.2, 1, 0.2) } },
    ]],
  ];

  // Another kit: the starter kit's drums, each with these changes.
  const kit = (name, changes) => ({
    name,
    drums: {
      pads: STARTER.map((pad) => {
        const mine = changes[pad.name] || {}, out = { ...pad, ...mine };
        for (const part of ['synth', 'drop']) if (pad[part] || mine[part]) out[part] = { ...pad[part], ...mine[part] };
        return out;
      }),
    },
  });
  const DRUMS = [
    ['Kits', [
      kit('Starter kit', {}),
      kit('Deep kit', {
        Kick: { drive: 0.05, synth: { tone: 42, bodyDecay: 1.3, click: 0.12 }, drop: { amount: 24, time: 0.05 } },
        Snare: { volume: -1, synth: { tone: 170, body: 0.6, noise: 0.55, bright: 2600, noiseDecay: 0.16 } },
        Hat: { synth: { bright: 9000, noiseDecay: 0.045 } },
        'Open hat': { synth: { bright: 8500, noiseDecay: 0.4 } },
        'Tom high': { synth: { tone: 130, bodyDecay: 0.7 } },
        'Tom low': { synth: { tone: 75, bodyDecay: 0.9 } },
      }),
      kit('Hard kit', {
        Kick: { drive: 0.45, driveMix: 0.6, synth: { tone: 55, bodyDecay: 0.32, click: 0.5 }, drop: { amount: 36, time: 0.05 } },
        Snare: { volume: 0.5, drive: 0.3, synth: { tone: 230, body: 0.6, noise: 0.85, bright: 1900, noiseDecay: 0.19, click: 0.3 } },
        Ghost: { synth: { tone: 240, noiseDecay: 0.08 } },
        Clap: { volume: 1, drive: 0.2 },
        Crash: { volume: -4, drive: 0.15 },
      }),
      kit('Dusty kit', {
        Kick: { filter: { type: 'low', cutoff: 2200, resonance: 0 }, synth: { tone: 58, bodyDecay: 0.3, click: 0.35 }, drop: { amount: 18, time: 0.05 } },
        Snare: { volume: 1, drive: 0.2, filter: { type: 'low', cutoff: 4200, resonance: 0.1 }, synth: { tone: 200, noiseDecay: 0.16 } },
        Ghost: { volume: -5, filter: { type: 'low', cutoff: 3500, resonance: 0 } },
        Hat: { volume: 3, filter: { type: 'low', cutoff: 8000, resonance: 0 }, synth: { bright: 5500, noiseDecay: 0.05 } },
        'Open hat': { volume: 2.5, filter: { type: 'low', cutoff: 7500, resonance: 0 }, synth: { bright: 5000, noiseDecay: 0.35 } },
        Ride: { volume: 3.5, filter: { type: 'low', cutoff: 7000, resonance: 0 } },
        Crash: { volume: 0.5, filter: { type: 'low', cutoff: 7000, resonance: 0 }, synth: { noiseDecay: 1.4 } },
      }),
    ]],
  ];

  const api = { BUILT_IN: { synth: SYNTH, sampler: SAMPLER, drums: DRUMS } };
  root.WaveFactory = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
