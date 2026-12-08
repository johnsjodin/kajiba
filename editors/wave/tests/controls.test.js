'use strict';
// The instruments' controls (controls.js) against the engine's ranges, and their pictures (curves.js) against
// what the engine does.
const test = require('node:test');
const assert = require('node:assert/strict');
const Controls = require('../src/controls.js');
const Curves = require('../src/curves.js');
const Knobs = require('../src/knobs.js');
const Song = require('../src/song.js');
const Parts = require('../src/parts.js');
const Effects = require('../src/effects.js');
const { soundOf, RANGES } = require('../src/engine/song.js');
const { targetOf } = require('../src/engine/automation.js');
const { Synth, DEFAULTS } = require('../src/engine/synth.js');
const { Drums } = require('../src/engine/drums.js');
const { Sampler, DEFAULTS: SAMPLER, ZONE } = require('../src/engine/sampler.js');
const Recorded = require('../src/engine/recorded.js');
const { RATE, rms, tone, play } = require('./engine/listen.js');

// (`clip` is a drum's recorded sound in its chosen layer: the drum itself when it has one, controls.js.)
const KINDS = { voice: ['synth', 'sampler'], synth: ['synth'], sampler: ['sampler'], zone: ['sampler'], pad: ['drums'], clip: ['drums'], track: ['synth', 'sampler', 'drums'] };
const DRUM = ['pad', 'clip'];
const all = Object.entries(Controls.CONTROLS).flatMap(([group, list]) => Object.keys(list).map((id) => ({ ...Controls.controlOf(group, id) })));
const trackOf = (kind) => {
  const { song, id } = Song.addTrack(Song.blank(1), kind);
  return Song.trackOf(kind === 'sampler' ? Parts.addZone(song, { track: id, layer: 0, zone: 0 }, 1).song : song, id);
};

test('every control is in the song, has all of the engine\'s range and is kept by the engine', () => {
  for (const { group, id, knob, name, does } of all) {
    assert.ok(Knobs.KNOBS[knob], `${group} ${id}: ${knob}`);
    assert.ok(name && does.length > 5 && !does.endsWith('.'), id);
    for (const kind of id === 'instrument.drums.tune' ? ['drums'] : KINDS[group]) {
      const track = trackOf(kind), pad = kind === 'drums' ? Song.padsOf(track)[2].id : null;
      const way = [...Controls.baseOf(track, group, { pad, zone: 0 }), ...Controls.wayOf(id)];
      assert.equal(typeof Knobs.get(track, way), 'number', `${kind} ${way}`);
      const [low, high] = Knobs.KNOBS[knob].range;
      const kept = (value) => Knobs.get(soundOf({ tracks: [Knobs.set(track, way, value)] }).tracks[0], way);
      assert.deepEqual([kept(low), kept(high)], [low, high], `${kind} ${id}`);
      assert.deepEqual([kept(low - 1000), kept(high + 1e6)], [low, high], `${kind} ${id}: its range is the engine's whole range`);
      const usual = Controls.usualOf(kind, group, id);
      assert.ok(usual >= low && usual <= high, `${kind} ${id}`);
    }
  }
});

test('where a group starts, and that it is told when it is not there', () => {
  const [synth, sampler, drums] = ['synth', 'sampler', 'drums'].map(trackOf), pads = Song.padsOf(drums);
  assert.deepEqual(Controls.baseOf(drums, 'pad', { pad: pads[3].id }), ['instrument', 'drums', 'pads', 3]);
  assert.deepEqual([Controls.baseOf(drums, 'pad', { pad: 9999 }), Controls.baseOf(synth, 'pad', { pad: 1 }), Controls.baseOf(drums, 'voice')], [null, null, null]);
  assert.deepEqual([Controls.baseOf(synth, 'voice'), Controls.baseOf(sampler, 'voice'), Controls.baseOf(sampler, 'synth')], [['instrument', 'synth'], ['instrument', 'sampler'], null]);
  assert.deepEqual([Controls.baseOf(sampler, 'zone', { zone: 0 }), Controls.baseOf(sampler, 'zone', { zone: 1 }), Controls.baseOf(sampler, 'zone', { layer: 1, zone: 0 }), Controls.baseOf(synth, 'zone')], [['instrument', 'sampler', 'zones', 0], null, null, null]);
  // With layers of strength, a zone of the chosen one.
  const made = Song.addTrack(Song.blank(1), 'sampler'), split = Parts.addLayer(made.song, { track: made.id, layer: 0 });
  const layered = Song.trackOf(Parts.addZone(split.song, { track: made.id, layer: split.layer, zone: 0 }, 1).song, made.id);
  assert.deepEqual([Controls.baseOf(layered, 'zone', { layer: 1, zone: 0 }), Controls.baseOf(layered, 'zone', { layer: 0, zone: 0 }), Controls.baseOf(layered, 'zone', { layer: 2, zone: 0 })], [['instrument', 'sampler', 'layers', 1, 'zones', 0], null, null]);
  // A drum's recorded sound is the drum's own when it has one layer, and else that of the chosen layer.
  const pad = pads[3].id, clip = (track, layer) => Controls.baseOf(track, 'clip', { pad, layer });
  assert.deepEqual([clip(drums, 0), clip(drums, 1), Controls.baseOf(drums, 'clip', { pad: 9999 })], [['instrument', 'drums', 'pads', 3], null, null]);
  const kit = Song.trackOf(Parts.addLayer(Song.addTrack(Song.blank(1), 'drums').song, { track: drums.id, pad, layer: 0 }).song, drums.id);
  assert.deepEqual([clip(kit, 1), clip(kit, 2), Controls.baseOf(kit, 'pad', { pad, layer: 1 })], [['instrument', 'drums', 'pads', 3, 'layers', 1], null, ['instrument', 'drums', 'pads', 3]]);
  assert.deepEqual(Knobs.get(kit, [...clip(kit, 1), ...Controls.wayOf('clip.reverse')]), false);
  assert.deepEqual(Controls.baseOf(drums, 'track'), []);
  assert.deepEqual([Controls.usualOf('synth', 'voice', 'filter.cutoff'), Controls.usualOf('sampler', 'voice', 'filter.cutoff')], [8000, 20000]);
});

test('every number the engine has a range for is a control, or is set in another way', () => {
  // What is a place in a sound, a note's, a key, or is set by a list.
  const OTHERS = ['zone.sound', 'zone.low', 'zone.high', 'zone.root', 'zone.start', 'zone.end', 'zone.loop.start', 'zone.loop.end', 'zone.loop.fade', 'pad.choke', 'pad.clip.sound', 'pad.clip.start', 'pad.clip.end',
    'pad.envelope.release'];
  const there = new Set(all.map(({ group, id }) => `${group}.${id}`));
  const missing = [];
  const look = (thing, way, name) => {
    for (const [key, range] of Object.entries(thing)) {
      const at = [...way, key].join('.');
      if (Array.isArray(range)) { if (typeof range[0] === 'number' && !there.has(name(at)) && !OTHERS.includes(name(at))) missing.push(name(at)); } else look(range, [...way, key], name);
    }
  };
  look(RANGES.synth, [], (at) => (/^(noise|unison|detune)$/.test(at) ? 'synth.' : 'voice.') + at);
  look(RANGES.sampler, [], (at) => 'voice.' + at);
  look(RANGES.oscillator, [], (at) => 'synth.oscillators.1.' + at);
  look(RANGES.zone, [], (at) => 'zone.' + at);
  look(RANGES.pad, [], (at) => 'pad.' + at);
  look(RANGES.mix, [], (at) => 'track.mix.' + at);
  for (const part of ['formant', 'lfo', 'drums']) look(RANGES[part], [], (at) => `track.instrument.${part}.${at}`);
  assert.deepEqual(missing, []);
});

test('everything that can have a curve has a control, so that no curve is one that cannot be seen', () => {
  const effects = Effects.TYPES.map((type, i) => ({ id: 90 + i, type }));
  for (const kind of ['synth', 'sampler', 'drums']) {
    const track = soundOf({ tracks: [{ id: 1, kind, effects: effects.slice(0, 8), instrument: { drums: { pads: [{ id: 7 }, { id: 9, source: 'sound' }] }, sampler: { zones: [{ sound: 1 }] } } }] }).tracks[0];
    const ids = [];
    const look = (thing, way) => {
      for (const [key, value] of Object.entries(thing)) {
        const named = Array.isArray(thing) && value && value.id ? String(value.id) : key;
        if (value && typeof value === 'object') look(value, way.at(-2) === 'effects' && key === 'settings' ? way : [...way, named]);
        else if (targetOf(track, [...way, named].join('.'))) ids.push([...way, named].join('.'));
      }
    };
    look(track, []);
    assert.ok(ids.length > 30, kind + ': ' + ids.length);
    assert.deepEqual(ids.filter((id) => !Controls.controlOfCurve(track, id)), [], kind);
    assert.equal(targetOf(track, 'instrument.drums.pads.7.envelope.release'), null);
    assert.equal(!!targetOf(track, 'instrument.' + kind + '.volumeEnvelope.release'), kind !== 'drums');
  }
});

test('every choice has all of the engine\'s values, and every switch is on or off in the song', () => {
  const names = { 'filter.type': RANGES.pad.filter.type, wave: RANGES.oscillator.wave, source: RANGES.pad.source, 'instrument.lfo.shape': RANGES.lfo.shape };
  const where = (group, id) => {
    const track = trackOf(KINDS[group][0]), pad = DRUM.includes(group) ? Song.padsOf(track)[2].id : null;
    return Knobs.get(track, [...Controls.baseOf(track, group, { pad, zone: 0 }), ...Controls.wayOf(id)]);
  };
  for (const [group, list] of Object.entries(Controls.CHOICES)) {
    for (const [id, [name, options]] of Object.entries(list)) {
      assert.deepEqual(Object.keys(options).sort(), [...(names[id] || names[id.split('.').pop()])].sort(), id);
      assert.ok(name && Object.hasOwn(options, where(group, id)), id);
    }
  }
  for (const [group, list] of Object.entries(Controls.SWITCHES)) for (const id of Object.keys(list)) assert.equal(typeof where(group, id), 'boolean', id);
  assert.deepEqual(Object.keys(Controls.MOVES).sort(), Object.keys(require('../src/engine/lfo.js').REACH).sort());
});

test('every control says which part it is of, so that no two in a view are called the same', () => {
  for (const kind of ['synth', 'sampler', 'drums']) {
    const groups = Object.keys(KINDS).filter((group) => KINDS[group].includes(kind));
    for (const own of [DRUM, groups.filter((group) => !DRUM.includes(group))]) {
      const tables = [Controls.CONTROLS, Controls.CHOICES, Controls.SWITCHES];
      const names = own.flatMap((group) => tables.flatMap((table) => Object.entries(table[group] || {}).map(([id, [name]]) => Controls.fullName(group, id, name))));
      assert.deepEqual(names.filter((name, i) => names.indexOf(name) !== i), [], kind);
    }
  }
  const said = (group, id) => Controls.controlOf(group, id).full;
  assert.deepEqual([said('pad', 'synth.bodyDecay'), said('pad', 'synth.noiseDecay'), said('pad', 'envelope.decay'), said('synth', 'oscillators.1.octave'), said('voice', 'filterEnvelope.attack'), said('voice', 'filter.cutoff')],
    ['Decay, Body', 'Decay, Noise and metal', 'Decay, Volume envelope', 'Octave, Osc 2', 'Attack, Filter envelope', 'Cutoff, Filter']);
  assert.deepEqual([said('pad', 'drive'), Controls.fullName('synth', 'oscillators.1.wave', 'Wave'), Controls.fullName('pad', 'source', 'Source')], ['Drive', 'Wave, Osc 2', 'Source']);
});

test('each control has an element of its own on the page, which the synth and the sampler share', () => {
  const ids = Controls.everyElement().map(([id]) => id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(Controls.elementOf('voice', 'filter.cutoff'), 'set-voice-filter-cutoff');
});

// ---- the pictures

test('the filter\'s picture is what the engine\'s filter does', () => {
  const sine = (hz, filter) => {
    const synth = new Synth(RATE, {
      ...DEFAULTS, oscillators: [{ on: true, wave: 'sine', octave: 0, level: 0.1 }, { on: false, wave: 'saw', octave: 0, level: 0 }],
      filter: { ...DEFAULTS.filter, envelope: 0, keyTrack: 0, ...filter }, volumeEnvelope: { attack: 0, decay: 0, sustain: 1, release: 0 },
    });
    return rms(play(synth, 0.6, [[0, () => synth.noteOn(1, 69 + 12 * Math.log2(hz / 440), 1, 1)]]).left, 0.3 * RATE);
  };
  for (const type of ['low', 'high', 'band']) {
    for (const resonance of [0, 0.5, 0.9]) {
      for (const hz of [220, 880, 1000, 3520]) {
        const filter = { type, cutoff: 1000, resonance };
        const all20 = sine(hz, { type: 'low', cutoff: 20000, resonance: 0.3 }) / Curves.filterGain({ type: 'low', cutoff: 20000, resonance: 0.3 }, hz);
        const gain = 20 * Math.log10(sine(hz, filter) / all20), drawn = 20 * Math.log10(Curves.filterGain(filter, hz));
        assert.ok(Math.abs(gain - drawn) < 1, `${type} ${resonance} ${hz}: ${gain.toFixed(2)} and ${drawn.toFixed(2)} dB`);
      }
    }
  }
  const [x, y] = Curves.filterHandle({ type: 'low', cutoff: 1000, resonance: 0.5 });
  assert.ok(Math.abs(Curves.hzAt(x) - 1000) < 1e-9 && y > 0.4 && y < 0.7);
});

test('the filter\'s picture for a recorded sound is what the engine does, also where it opens more', () => {
  const seconds = 0.4;
  for (const [cutoff, resonance] of [[20000, 0.3], [20000, 0], [17000, 0], [14000, 0.3], [5000, 0.6], [800, 0]]) {
    for (const hz of [300, 2000, 6000, 10000, 15000, 18000]) {
      const at = (i) => 0.4 * Math.sin((2 * Math.PI * hz * i) / RATE), doc = { sr: RATE, chs: [Float32Array.from({ length: RATE * seconds }, (_, i) => at(i))] };
      const level = (filter) => {
        const sampler = new Sampler(RATE, new Map([[1, Recorded.prepare(doc)]]), { ...SAMPLER, filter: { ...SAMPLER.filter, ...filter }, zones: [{ ...ZONE, sound: 1 }] });
        return tone(play(sampler, seconds, [[0, () => sampler.noteOn(1, 60, 1, 5)]]).left, hz, 4000, 16000);
      };
      const is = 20 * Math.log10(level({ type: 'low', cutoff, resonance }) / (0.5 * 0.4)), drawn = 20 * Math.log10(Curves.filterGain({ type: 'low', cutoff, resonance, isRecorded: true }, hz));
      assert.ok(Math.abs(is - drawn) < 0.3 || (is < -40 && drawn < -36), [cutoff, resonance, hz] + ': ' + is.toFixed(2) + ' dB, and ' + drawn.toFixed(2) + ' in the picture');
    }
  }
});

test('the resonance that puts the filter\'s handle at a height puts it there', () => {
  // (Also for a recorded sound, where an open filter's curve is as flat whatever its resonance is.)
  for (const cutoff of [700, 20000]) for (const resonance of [0.2, 0.8]) assert.ok(Math.abs(Curves.resonanceAt('low', Curves.filterHandle({ type: 'low', cutoff, resonance, isRecorded: true })[1], 0.5) - resonance) < 0.02, cutoff + ' ' + resonance);
  for (const type of ['low', 'high']) {
    for (const resonance of [0, 0.3, 0.8, 1]) {
      const [, y] = Curves.filterHandle({ type, cutoff: 700, resonance });
      assert.ok(Math.abs(Curves.resonanceAt(type, y, 0.5) - resonance) < 0.02, type + ' ' + resonance);
    }
    assert.equal(Curves.resonanceAt(type, 0, 0.5), 0);
    assert.ok(Curves.resonanceAt(type, 1, 0.5) > 0.98);
  }
  assert.equal(Curves.resonanceAt('band', 0.9, 0.4), 0.4);
});

test('the handles of a hit are never in the same place', () => {
  for (const attack of [0, 0.5, 1]) for (const hold of [0, 0.01, 1]) {
    const { handles } = Curves.hitCurve({ attack, hold, decay: 0 });
    assert.ok(handles.hold[0] - handles.attack[0] > 0.04);
  }
});

test('the drive\'s picture is what the engine\'s drive does', () => {
  const of = (drive, driveMix) => {
    const pads = [{ id: 1, drive, driveMix, synth: { body: 1, bodyDecay: 10, tone: 50 } }];
    const kit = new Drums(RATE);
    kit.set(soundOf({ tracks: [{ id: 1, kind: 'drums', instrument: { drums: { pads } } }] }).tracks[0].instrument.drums);
    return play(kit, 0.2, [[0, () => kit.noteOn(1, 0, 1, 1)]]).left.subarray(0.05 * RATE, 0.1 * RATE);
  };
  const dry = of(0, 1);
  for (const [drive, driveMix] of [[0.3, 1], [1, 1], [0.6, 0.4]]) {
    const wet = of(drive, driveMix), curve = Curves.driveCurve({ drive, driveMix }, 1000);
    for (let i = 50; i < dry.length; i += 97) {
      const [, drawn] = curve[Math.round(((dry[i] + 1) / 2) * 1000)];
      assert.ok(Math.abs(drawn - wet[i]) < 0.04, `${drive} ${driveMix}: ${dry[i]} becomes ${wet[i]}, drawn as ${drawn}`);
    }
  }
});

test('every picture stays inside its frame, from side to side', () => {
  const inside = (curve, low, what) => {
    assert.equal(curve[0][0], 0, what);
    assert.equal(curve[curve.length - 1][0], 1, what);
    curve.forEach(([x, y], i) => assert.ok(x >= 0 && x <= 1 && y >= low - 1e-9 && y <= 1 + 1e-9 && Number.isFinite(y) && (!i || x >= curve[i - 1][0] - 1e-9), `${what}: ${x} ${y}`));
  };
  for (const type of ['low', 'high', 'band']) for (const cutoff of [20, 900, 20000]) for (const resonance of [0, 1]) inside(Curves.filterCurve({ type, cutoff, resonance }, 100), 0, 'filter');
  for (const vowel of [0, 1.5, 4]) for (const size of [-12, 0, 12]) inside(Curves.formantCurve({ vowel, size }, 100), 0, 'formant');
  for (const a of [0, 0.5, 1]) {
    for (const b of [0, 0.5, 1]) {
      const { curve, handles } = Curves.envelopeCurve({ attack: a, decay: b, sustain: a, release: b });
      inside(curve, 0, 'envelope');
      inside(Curves.hitCurve({ attack: a, hold: b, decay: a }).curve, 0, 'hit');
      for (const [x, y] of Object.values(handles)) assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1);
    }
  }
  for (const amount of [-48, 0, 48]) for (const time of [0, 2]) inside(Curves.dropCurve({ amount, time }, 50), 0, 'drop');
  for (const wave of Object.keys(Curves.WAVES)) inside(Curves.waveCurve(wave, 3, 100), -1, wave);
  for (const shape of ['sine', 'triangle', 'square', 'random']) inside(Curves.lfoCurve(shape, 3, 100), -1, shape);
  for (const drive of [0, 1]) inside(Curves.driveCurve({ drive, driveMix: 1 }, 50), -1, 'drive');
});

test('what is dragged in an envelope\'s picture is as far across as its time\'s knob is turned', () => {
  const at = (p) => Curves.envelopeCurve({ attack: 0.5, decay: 0.5, sustain: 0.7, release: 0.5, ...p }).handles;
  for (const name of ['attack', 'decay', 'release']) {
    const moved = at({ [name]: 1 })[name][0] - at({ [name]: 0 })[name][0];
    assert.ok(Math.abs(moved - Curves.WIDTHS.envelope[name]) < 1e-9, name);
  }
  assert.equal(at({ attack: 1 }).release[0], at({ attack: 0 }).release[0], 'nothing else moves that far away');
});

test('a sound\'s outline has its lowest and highest in every part, however short it is, and is remembered', () => {
  const doc = { sr: 44100, chs: [Float32Array.from([0, 0.5, -0.25, 0.1]), Float32Array.from([-3, 0, 0, 0])] };
  const round = (list) => list.map((pair) => pair.map((x) => Math.round(x * 100) / 100));
  assert.deepEqual(round(Curves.outline(doc, 2)), [[-1, 0.5], [-0.25, 0.1]]);
  assert.equal(Curves.outline(doc, 2), Curves.outline(doc, 2));
  assert.equal(Curves.outline(doc, 10).length, 10);
  assert.equal(Curves.outline({ sr: 1, chs: [new Float32Array(1)] }, 5).length, 5);
});

test('curves and knobs as paths', () => {
  assert.equal(Curves.pathOf([[0, 0], [0.5, 1], [1, 0.5]], 100, 48), 'M0 44L50 4L100 24');
  assert.equal(Curves.pathOf([[0, -1], [1, 1]], 100, 48, { low: -1 }), 'M0 44L100 4');
  assert.equal(Curves.areaOf('M0 1', 100, 48), 'M0 1L100 48L0 48Z');
  const { whole, way, dot } = Curves.knobShape(60, 0.5);
  assert.deepEqual([dot, way.split('A')[0] === whole.split('A')[0]], [[30, 5], true]);
  assert.equal(Curves.knobShape(60, 0).way, '');
  assert.ok(!/NaN/.test(JSON.stringify([0, 0.3, 1].map((p) => Curves.knobShape(52, p)))));
});

test('every control that can have a curve says which one, and every curve says which control it is of', () => {
  let seen = 0;
  for (const kind of ['synth', 'sampler', 'drums']) {
    const track = { ...trackOf(kind), effects: [{ id: 90, type: 'eq', on: true, settings: Effects.usual('eq') }, { id: 91, type: 'delay', on: true, settings: Effects.usual('delay') }, { id: 92, type: 'eq', on: true, settings: Effects.usual('eq') }] };
    const pads = Song.padsOf(track), pad = kind === 'drums' ? pads[1].id : null, groups = Object.keys(KINDS).filter((group) => KINDS[group].includes(kind));
    for (const { group, id, knob, name } of all.filter((one) => groups.includes(one.group))) {
      const curve = Controls.curveId(track, group, id, { pad });
      if (!curve) {
        assert.ok(group === 'zone' || /octave$|unison$|lfo\.(rate|beats)$|drums\.tune$/.test(id), kind + ' ' + group + ' ' + id);
        continue;
      }
      seen++;
      const control = Controls.controlOfCurve(track, curve);
      assert.equal(control.knob, knob, curve);
      assert.ok(control.full.includes(name) && control.name.includes(name) && control.of && control.does, curve);
    }
    for (const id of Object.keys(Controls.STRIP)) assert.equal(Controls.controlOfCurve(track, Controls.curveId(track, 'strip', id)).of, 'Mix');
    assert.deepEqual(['90', '92', '91'].map((id) => Controls.controlOfCurve(track, 'effects.' + id + '.' + (id === '91' ? 'tone' : 'mid')).full), ['Mid, EQ', 'Mid, EQ 2', 'Tone, Delay']);
    assert.equal(Controls.curveId(track, 'effect', 'mid', { effect: 92 }), 'effects.92.mid');
    assert.deepEqual([Controls.curveId(track, 'effect', 'mid', { effect: 99 }), Controls.controlOfCurve(track, 'effects.99.mid'), Controls.controlOfCurve(track, 'mix.mute'), Controls.controlOfCurve(track, '')], [null, null, null, null]);

    // The menu has all of them once, and no others.
    const menu = Controls.automatable(track, { pad }), ids = menu.flatMap(({ controls }) => controls.map(({ id }) => id));
    assert.equal(new Set(ids).size, ids.length);
    assert.equal(menu[0].of, 'Mix');
    for (const { group, id } of all.filter((one) => groups.includes(one.group))) {
      const curve = Controls.curveId(track, group, id, { pad });
      if (curve && !(kind === 'drums' && /formant|lfo/.test(id))) assert.ok(ids.includes(curve), curve);
    }
    for (const { of, controls } of menu) assert.equal(new Set(controls.map(({ name }) => name)).size, controls.length, of);
    const fulls = menu.flatMap(({ controls }) => controls.map(({ full }) => full));
    assert.deepEqual(fulls.filter((full, i) => fulls.indexOf(full) !== i), [], kind);
  }
  assert.ok(seen > 70);
  // Another drum's is there when it has a curve, in a group of its own, also when they are called the same.
  const kit = trackOf('drums'), [kick, snare] = Song.padsOf(kit), same = Song.changePad({ tracks: [kit] }, kit.id, snare.id, () => ({ name: kick.name })).tracks[0];
  const groups = Controls.automatable(same, { pad: kick.id, curves: ['instrument.drums.pads.' + snare.id + '.tune', 'effects.7.mid', 'x'] });
  assert.deepEqual(groups.map(({ of, controls }) => [of, controls.length > 1]), [
    ['Mix', true], ['Whole kit', false], ...['Body', 'Noise and metal', 'Click', 'Filter', 'Drive', 'Volume envelope', 'Pitch', 'Output'].map((part) => [kick.name + ', ' + part, true]), [kick.name + ', Pitch', false],
  ]);
});
