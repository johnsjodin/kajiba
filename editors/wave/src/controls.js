// Every knob and slider of the instruments, in one table: its name, which knob it is (knobs.js), what it does and
// where its value is. Its id is the way to the value from its group's start (`base`), and never changes:
// automation is told by it. What goes by the same id is the same control wherever it is shown. No
// browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { get } = need('WaveKnobs', './knobs.js');
  const { soundOf } = need('EngineSong', './engine/song.js');
  const { targetOf } = need('EngineAutomation', './engine/automation.js');
  const { TAKE } = need('EngineSampler', './engine/sampler.js');
  const { EFFECTS } = need('WaveEffects', './effects.js');

  const envelope = (of, what) => ({
    [of + '.attack']: ['Attack', 'stage', 'How slowly ' + what + ' rises when a key is pressed'],
    [of + '.decay']: ['Decay', 'stage', 'How fast ' + what + ' then falls to the sustain'],
    [of + '.sustain']: ['Sustain', 'part', 'Where ' + what + ' stays while the key is held'],
    [of + '.release']: ['Release', 'stage', 'How long ' + what + ' takes to fall when the key is let go'],
  });
  const oscillator = (n) => ({
    [`oscillators.${n}.octave`]: ['Octave', 'octave', 'Plays this oscillator so many octaves up or down'],
    [`oscillators.${n}.level`]: ['Level', 'part', 'How loud this oscillator is'],
  });

  // In each group: an id to [name, knob, what it does].
  //   voice  a synth's or a sampler's own     pad   one drum of a kit
  //   synth  what only a synth has            zone  one sound of a sampler
  //   track  what every track has, and a kit's own
  const CONTROLS = {
    voice: {
      'filter.cutoff': ['Cutoff', 'cutoff', 'Where the filter starts to take away'],
      'filter.resonance': ['Resonance', 'part', 'A peak at the cutoff. High values whistle'],
      'filter.envelope': ['Envelope', 'opening', 'How many octaves the filter envelope moves the cutoff, up or down'],
      'filter.keyTrack': ['Key track', 'part', 'Moves the cutoff with the key, so that high notes are as bright as low ones'],
      ...envelope('volumeEnvelope', 'the sound'),
      ...envelope('filterEnvelope', 'what moves the filter'),
    },
    synth: {
      ...oscillator(0),
      ...oscillator(1),
      noise: ['Noise', 'part', 'Hiss that is mixed in, for breath and air'],
      detune: ['Detune', 'detune', 'How far apart the copies of Unison are, in hundredths of a semitone. More is wider'],
      unison: ['Unison', 'unison', 'How many copies of each note play at once'],
    },
    zone: {
      level: ['Level', 'part', 'How loud this sound is'],
      tune: ['Tune', 'cents', 'Tunes this sound, in hundredths of a semitone'],
    },
    pad: {
      'synth.tone': ['Pitch', 'tone', 'How high the body of the drum is. The metal follows it'],
      'synth.bodyDecay': ['Decay', 'stage', 'How long the body rings'],
      'synth.body': ['Level', 'part', 'How loud the body is'],
      'synth.bright': ['Tone', 'cutoff', 'Lets through only the noise and the metal above this'],
      'synth.noiseDecay': ['Decay', 'stage', 'How long the noise and the metal ring'],
      'synth.noise': ['Noise', 'part', 'How much noise there is: the hiss of a snare, a clap or a hat'],
      'synth.metal': ['Metal', 'part', 'How much metal there is: what rings in a hat or a cymbal'],
      'synth.clickTone': ['Tone', 'clickTone', 'How high the click is'],
      'synth.clickDecay': ['Length', 'clickDecay', 'How long the click is'],
      'synth.click': ['Level', 'part', 'How loud the click is: the very first tick, which makes the hit clear'],
      'filter.cutoff': ['Cutoff', 'cutoff', 'Where this drum\'s filter starts to take away'],
      'filter.resonance': ['Resonance', 'part', 'A peak at the cutoff. High values whistle'],
      drive: ['Drive', 'part', 'Pushes the sound until it gets rough'],
      driveMix: ['Mix', 'part', 'How much of the driven sound is heard, and how much of the one before it'],
      'envelope.attack': ['Attack', 'stage', 'How slowly the hit starts'],
      'envelope.hold': ['Hold', 'stage', 'How long it stays as loud before it falls'],
      'envelope.decay': ['Decay', 'hitDecay', 'How long it then takes to die away'],
      tune: ['Tune', 'padTune', 'Higher or lower, in semitones. A kit has a Tune for all its drums too, in Compose'],
      'drop.amount': ['Drop', 'padTune', 'How many semitones higher (or lower) the hit starts. A fast fall is what makes a kick a kick'],
      'drop.time': ['Time', 'dropTime', 'How long it takes to fall to its own pitch'],
      volume: ['Volume', 'volume', 'How loud this drum is in the kit'],
      pan: ['Pan', 'pan', 'Left or right in the kit'],
      'sends.reverb': ['Reverb', 'part', 'How much of this drum goes to the song\'s reverb, before the kit\'s effects'],
      'sends.delay': ['Delay', 'part', 'How much of this drum goes to the song\'s delay, before the kit\'s effects'],
    },
    track: {
      'instrument.formant.vowel': ['Vowel', 'vowel', 'The shape of the mouth, from A to U and between'],
      'instrument.formant.mix': ['Mix', 'part', 'How much of the sound goes through the vowel. This is what makes strings or a synth sound like a choir'],
      'instrument.formant.size': ['Size', 'size', 'A smaller throat, or a larger one below 0, in semitones'],
      'instrument.formant.glide': ['Glide', 'glide', 'How long a change of vowel takes'],
      'instrument.lfo.rate': ['Rate', 'rate', 'How many times it swings in a second'],
      'instrument.lfo.beats': ['Beats', 'beats', 'How many beats one swing takes'],
      'instrument.lfo.depth': ['Depth', 'part', 'How far it moves what it moves'],
      'instrument.drums.tune': ['Tune', 'tune', 'Higher or lower for all the kit\'s drums, in semitones'],
      'mix.volume': ['Volume', 'volume', 'How loud the track is: the same as in Compose'],
      'mix.pan': ['Pan', 'pan', 'Left or right'],
    },
  };

  // What a track's strip in Mix has besides its effects. The first two are in `track` too: they are the same.
  const STRIP = {
    'mix.volume': ['Volume', 'volume', 'How loud the track is: the same as in Compose and Sound'],
    'mix.pan': ['Pan', 'pan', 'Left or right'],
    'sends.reverb': ['Reverb', 'part', 'How much of the track goes to the Reverb return, after its volume'],
    'sends.delay': ['Delay', 'part', 'How much of the track goes to the Delay return, after its volume'],
  };

  const FILTERS = { low: ['Low pass', 'Lets what is below the cutoff through'], high: ['High pass', 'Lets what is above the cutoff through'], band: ['Band pass', 'Lets what is around the cutoff through'] };
  const WAVES = { saw: ['Saw', 'Bright and full'], square: ['Square', 'Hollow, as a clarinet'], triangle: ['Triangle', 'Soft'], sine: ['Sine', 'One pure tone'] };
  const SHAPES = { sine: ['Sine', 'Swings softly'], triangle: ['Triangle', 'Goes up and down evenly'], square: ['Square', 'Jumps between two places'], random: ['Random', 'Goes to a new place each time'] };

  // What is one of a few: an id to [name, { value: [its name, what it does] }].
  const CHOICES = {
    voice: { 'filter.type': ['Filter type', FILTERS] },
    synth: { 'oscillators.0.wave': ['Wave', WAVES], 'oscillators.1.wave': ['Wave', WAVES] },
    pad: {
      source: ['Source', { sound: ['Sound', 'A recorded sound from the project'], synth: ['Synth', 'A calculated drum, with no file'] }],
      'filter.type': ['Filter type', FILTERS],
    },
    track: { 'instrument.lfo.shape': ['LFO shape', SHAPES] },
  };

  // What is on or off: an id to [name, what it does].
  const SWITCHES = {
    synth: { 'oscillators.0.on': ['Osc 1', 'Whether this oscillator is heard'], 'oscillators.1.on': ['Osc 2', 'Whether this oscillator is heard'] },
    sampler: { whole: ['Play to the end', 'Each note plays its whole sound once, however short the note is. Then Loop is not used'] },
    zone: { 'loop.on': ['Loop', 'The part between the loop\'s two lines is played again and again while the key is held'], reverse: ['Reverse', 'Plays it backwards'] },
    clip: { 'clip.reverse': ['Reverse', 'Plays it backwards'] },
    track: {
      'instrument.lfo.sync': ['Sync to tempo', 'The LFO goes by the song\'s beats, and not by seconds'],
      'instrument.lfo.restart': ['Start with each note', 'The LFO starts anew with each note, and does not go on with the song'],
    },
  };

  // What the LFO can move.
  const MOVES = {
    vowel: ['Vowel', 'The LFO moves the vowel, as a mouth that slowly changes. Formant must be turned up'],
    cutoff: ['Cutoff', 'The LFO opens and closes the filter'],
    pitch: ['Pitch', 'The LFO bends the pitch: vibrato'],
    volume: ['Volume', 'The LFO moves the volume: tremolo'],
    pan: ['Pan', 'The LFO moves the sound between left and right'],
  };

  const wayOf = (id) => id.split('.');

  // Which part of the instrument a control is in, by how its id begins: the first that fits.
  const SECTIONS = {
    voice: { filterEnvelope: 'Filter envelope', volumeEnvelope: 'Volume envelope', filter: 'Filter' },
    synth: { 'oscillators.0': 'Osc 1', 'oscillators.1': 'Osc 2', '': 'Oscillators' },
    sampler: { '': 'Envelopes' },
    zone: { '': 'Source' },
    clip: { '': 'Source' },
    pad: {
      source: 'Source', clip: 'Source', 'synth.tone': 'Body', 'synth.body': 'Body', 'synth.click': 'Click', synth: 'Noise and metal', filter: 'Filter', drive: 'Drive', envelope: 'Volume envelope', tune: 'Pitch', drop: 'Pitch', '': 'Output',
    },
    track: { 'instrument.formant': 'Formant', 'instrument.lfo': 'LFO', 'instrument.drums': 'Whole kit', '': 'Output' },
  };
  const sectionOf = (group, id) => Object.entries(SECTIONS[group]).find(([start]) => id.startsWith(start))[1];

  // What one is called where one does not see which part it is in: its name, and the part unless it says so itself.
  const fullName = (group, id, name) => {
    const part = sectionOf(group, id);
    return name.startsWith(part) ? name : name + ', ' + part;
  };

  const controlOf = (group, id) => {
    const [name, knob, does] = CONTROLS[group][id];
    return { group, id, name, knob, does, full: fullName(group, id, name) };
  };
  // What a control's element is called on the page: the synth's and the sampler's share one.
  const elementOf = (group, id) => ['set', group === 'synth' ? 'voice' : group, ...wayOf(id)].join('-');

  // Where a group starts in a track (a list of keys), or null when that is not there (any more). `pad` is a pad's
  // id, and `layer` and `zone` the places of a layer, a sampler's or the pad's, and of a zone in it (parts.js). The group 'clip' is
  // what has the pad's recorded sound in that layer: the pad itself when it has one layer.
  function baseOf(track, group, { pad = null, layer = 0, zone = 0 } = {}) {
    const { instrument, kind } = track;
    if (group === 'track') return [];
    if (group === 'pad' || group === 'clip') {
      const place = kind === 'drums' ? instrument.drums.pads.findIndex((one) => one.id === pad) : -1;
      if (place < 0) return null;
      const base = ['instrument', 'drums', 'pads', place], { layers } = instrument.drums.pads[place];
      if (group === 'pad') return base;
      if (layers) return layers[layer] ? [...base, 'layers', layer] : null;
      return layer === 0 ? base : null;
    }
    if (group === 'zone') {
      const { layers, zones } = kind === 'sampler' ? instrument.sampler : {};
      if (layers) return layers[layer] && layers[layer].zones[zone] ? ['instrument', 'sampler', 'layers', layer, 'zones', zone] : null;
      return zones && layer === 0 && zones[zone] ? ['instrument', 'sampler', 'zones', zone] : null;
    }
    return kind === 'drums' || (['synth', 'sampler'].includes(group) && kind !== group) ? null : ['instrument', kind];
  }

  // The way to a control's value in a track, or null when it is not there (any more). A zone's chosen take (`take`, 1 and up;
  // engine/sampler.js) has its own loop, level and tune, and those of the zone's controls are in it. (A drum's take has only a sound
  // and its places, and none of its controls.)
  function wayIn(track, group, where, id) {
    const base = baseOf(track, group, where), way = wayOf(id), take = where.take || 0;
    if (!base || !take || group !== 'zone' || !(way[0] in TAKE)) return base && [...base, ...way];
    return get(track, [...base, 'takes', take - 1]) ? [...base, 'takes', take - 1, ...way] : null;
  }

  // What a control has in something new, to go back to.
  const fresh = new Map();
  function usualOf(kind, group, id) {
    if (!fresh.has(kind)) fresh.set(kind, soundOf({ tracks: [{ id: 1, kind, instrument: { drums: { pads: [{ id: 1 }] }, sampler: { zones: [{}] } } }] }).tracks[0]);
    const track = fresh.get(kind);
    return get(track, [...baseOf(track, group, { pad: 1 }), ...wayOf(id)]);
  }

  // ---- automation

  // The id of a control's curve (engine/automation.js), or null when it can have none. `pad` and `effect` are the ids
  // of the drum or the effect it is in.
  function curveId(track, group, id, { pad = null, effect = null } = {}) {
    const start = { track: '', strip: '', pad: 'instrument.drums.pads.' + pad + '.', effect: 'effects.' + effect + '.' }[group];
    const whole = (start === undefined ? 'instrument.' + track.kind + '.' : start) + id;
    return group !== 'zone' && targetOf(track, whole) ? whole : null;
  }

  // What an effect is called in its track: EQ, and EQ 2 when there is one before it.
  function effectName(effects, id) {
    const found = effects.find((one) => one.id === id), same = effects.filter(({ type }) => type === found.type);
    return EFFECTS[found.type].name + (same.indexOf(found) ? ' ' + (same.indexOf(found) + 1) : '');
  }

  // The control a curve's id is of: { id, of (what it is in: an effect, or a part of the instrument or of a drum), name (there),
  // full (also elsewhere), knob, does }, or null when there is none.
  function controlOfCurve(track, id) {
    if (!targetOf(track, id)) return null;
    const way = id.split('.'), as = (of, [name, knob, does], whole, full) => ({ id, of, name: whole, full, knob, does });
    if (Object.hasOwn(STRIP, id)) return as('Mix', STRIP[id], STRIP[id][0], id.startsWith('sends') ? STRIP[id][0] + ' send' : STRIP[id][0]);
    if (way[0] === 'effects') {
      const effect = track.effects.find((one) => String(one.id) === way[1]), control = EFFECTS[effect.type].controls[way[2]], of = effectName(track.effects, effect.id);
      return as(of, control, control[0], control[0] + ', ' + of);
    }
    const inPad = way[2] === 'pads', group = inPad ? 'pad' : ['voice', 'synth', 'track'].find((one) => Object.hasOwn(CONTROLS[one], one === 'track' ? id : way.slice(2).join('.')));
    const own = inPad ? way.slice(4).join('.') : group === 'track' ? id : way.slice(2).join('.');
    if (!group || !Object.hasOwn(CONTROLS[group], own)) return null;
    const control = CONTROLS[group][own], full = fullName(group, own, control[0]);
    if (!inPad) return as(sectionOf(group, own), control, control[0], full);
    const { name } = track.instrument.drums.pads.find((pad) => String(pad.id) === way[3]);
    return as(name + ', ' + sectionOf(group, own), control, control[0], name + ': ' + full);
  }

  // The controls of a track that can have a curve, in groups: [{ of, controls (see controlOfCurve) }]. Of a kit's drums it
  // is only `pad`'s, but those of `curves` (ids) are always there.
  function automatable(track, { pad = null, curves = [] } = {}) {
    const { kind, effects } = track, isKit = kind === 'drums', in1 = (group, start) => Object.keys(CONTROLS[group]).map((id) => start + id);
    const ids = [
      ...Object.keys(STRIP),
      ...(isKit ? ['instrument.drums.tune', ...in1('pad', 'instrument.drums.pads.' + pad + '.')]
        : [...(kind === 'synth' ? in1('synth', 'instrument.synth.') : []), ...in1('voice', 'instrument.' + kind + '.'), ...in1('track', '').filter((id) => /formant|lfo/.test(id))]),
      ...effects.flatMap(({ id, type }) => Object.keys(EFFECTS[type].controls).map((name) => 'effects.' + id + '.' + name)),
      ...curves,
    ];
    const groups = new Map();
    for (const id of new Set(ids)) {
      const control = controlOfCurve(track, id);
      if (!control) continue;
      // Two drums can have the same name.
      const key = control.of + (id.includes('.pads.') ? id.split('.')[3] : '');
      if (!groups.has(key)) groups.set(key, { of: control.of, controls: [] });
      groups.get(key).controls.push(control);
    }
    return [...groups.values()];
  }

  // The rest of what Sound makes by itself (sound/source.js and sound/cards.js): an element to its name.
  const OTHERS = {
    'set-pad-choke': 'Choke',
    'pad-sound': 'Sound', 'zone-sound': 'Sound', 'pad-edit': 'Edit sound', 'zone-edit': 'Edit sound', 'pad-copy': 'Duplicate', 'zone-copy': 'Duplicate', 'pad-seen': 'Looks right', 'zone-seen': 'Looks right',
    'pad-start': 'Start', 'pad-end': 'End', 'zone-start': 'Start', 'zone-end': 'End', 'zone-loopStart': 'Loop from', 'zone-loopEnd': 'Loop to',
    'zone-add': 'Add sound', 'zone-remove': 'Remove from the sampler', 'zone-root': 'Root', 'zone-low': 'From', 'zone-high': 'to', 'zone-fade': 'Crossfade',
    'layer-add': 'Add layer', 'layer-remove': 'Delete layer', 'layer-to': 'Up to',
    ...Object.fromEntries(['pad', 'zone'].flatMap((kind) => [['back', 'Previous take'], ['next', 'Next take'], ['add', 'Add take'], ['remove', 'Delete take']].map(([id, name]) => [kind + '-take-' + id, name]))),
  };

  // Every one of them, as [its element, its name].
  const everyElement = () => [
    ...Object.entries(OTHERS),
    ...[CONTROLS, CHOICES, SWITCHES].flatMap((table) => Object.entries(table).flatMap(([group, list]) => Object.entries(list).map(([id, [name]]) => [elementOf(group, id), name]))),
    ...Object.entries(MOVES).map(([what, [name]]) => [elementOf('track', 'instrument.lfo.moves.' + what), name]),
  ];

  const api = { CONTROLS, STRIP, CHOICES, SWITCHES, MOVES, everyElement, curveId, controlOfCurve, automatable, effectName, wayOf, fullName, controlOf, elementOf, baseOf, wayIn, usualOf };
  root.WaveControls = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
