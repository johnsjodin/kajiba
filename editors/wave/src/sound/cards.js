// Sound's cards: one for each part of an instrument. The first band has what the sound passes through, from left
// to right, and the second what moves it and what comes out. Which cards there are is the track's kind's.
/* global WaveApp, WaveControls, WaveKnobs, WaveCurves */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, make, titled, cutName, arrows, chosen, valueOf, setValue, tryChange, changeSong, ownerOf, onShow, collect, endTurn, shape, knob, slider, knobs, settingRow, press, buttons, choice, tick, picture } = App;

  // ---------- the parts ----------

  const MARGIN = 8; // over and under the curve in a picture (controls.js)

  // A handle's drag: a value goes as far as the pointer, in the picture's own size, and is where the pointer is also
  // when that has been outside.
  function dragging(where, parts) {
    const places = parts.map(({ group, id, knob: which }) => WaveKnobs.placeOf(which, valueOf(group, id)));
    return (dx, dy) => parts.forEach(({ group, id, knob: which, by }, i) => {
      places[i] += by(dx, dy);
      setValue(tryChange, 'Drag in the picture of ' + ownerOf(group), where, group, id, WaveKnobs.valueAt(which, places[i]));
    });
  }
  const part = (group, id, by) => ({ ...WaveControls.controlOf(group, id), by });

  const filterOf = (group) => ({ type: valueOf(group, 'filter.type'), cutoff: valueOf(group, 'filter.cutoff'), resonance: valueOf(group, 'filter.resonance'), isRecorded: group === 'pad' ? App.pad().source === 'sound' : App.track().kind === 'sampler' });
  const marksAt = (list, range) => list.map(([hz, text]) => [WaveCurves.placeOfHz(hz, ...range), text]);
  function filterPicture(group, height) {
    const start = (where, width) => {
      const along = dragging(where, [part(group, 'filter.cutoff', (dx) => dx / width)]), { type, resonance } = filterOf(group);
      let [, y] = WaveCurves.filterHandle(filterOf(group)), turned = resonance;
      return (dx, dy) => {
        along(dx, dy);
        if (!dy) return;
        y -= dy / (height - 2 * MARGIN);
        turned -= dy / (height * 0.6); // with band pass the handle is always as high
        setValue(tryChange, 'Drag in the picture of ' + ownerOf(group), where, group, 'filter.resonance', WaveKnobs.valueAt('part', WaveCurves.resonanceAt(type, y, turned)));
      };
    };
    return picture(height, () => filterOf(group), () => ({ curve: WaveCurves.filterCurve(filterOf(group), 120), handles: { cutoff: WaveCurves.filterHandle(filterOf(group)) } }), {
      drags: { cutoff: ['Drag sideways for the cutoff, and up or down for the resonance', start] },
      marks: marksAt([[100, '100 Hz'], [1000, '1 kHz'], [10000, '10 kHz']], []),
    });
  }

  // An envelope's picture, where the times can be dragged across and the sustain up and down.
  function envelopePicture(group, of, names, height) {
    const isHit = names.includes('hold'), widths = WaveCurves.WIDTHS[isHit ? 'hit' : 'envelope'];
    const placeOf = (name) => WaveKnobs.placeOf(WaveControls.controlOf(group, of + '.' + name).knob, valueOf(group, of + '.' + name));
    const places = () => Object.fromEntries(names.map((name) => [name, placeOf(name)]));
    const drags = Object.fromEntries(names.filter((name) => name !== 'sustain').map((name) => [name, [
      name[0].toUpperCase() + name.slice(1) + ': drag sideways' + (name === 'decay' && !isHit ? ', and up or down for the sustain' : ''),
      (where, width) => dragging(where, [
        part(group, of + '.' + name, (dx) => dx / (widths[name] * width)),
        ...(name === 'decay' && !isHit ? [part(group, of + '.sustain', (dx, dy) => -dy / (height - 2 * MARGIN))] : []),
      ]),
    ]]));
    return picture(height, () => [of, places()], () => (isHit ? WaveCurves.hitCurve : WaveCurves.envelopeCurve)(places()), { drags });
  }

  const waveFace = (wave) => {
    const svg = shape('svg', { width: 22, height: 16, 'aria-hidden': 'true' });
    svg.append(shape('path', { class: 'glyph', d: WaveCurves.pathOf(WaveCurves.waveCurve(wave, 1.5, 48), 22, 16, { low: -1, margin: 2 }) }));
    return svg;
  };

  function oscillator(n) {
    const id = (name) => `oscillators.${n}.${name}`;
    const wave = picture(26, () => valueOf('synth', id('wave')), () => ({ curve: WaveCurves.waveCurve(valueOf('synth', id('wave')), 3, 240), low: -1, filled: false }), { isOff: () => !valueOf('synth', id('on')) });
    return settingRow('oscillator', settingRow('setting', tick('synth', id('on')), choice('synth', id('wave'), { face: waveFace })), wave, slider('synth', id('octave')), slider('synth', id('level')));
  }

  // Two things in one place, where a choice of what is shown decides which. It is not in the song.
  function either(options, parts) {
    let now = Object.keys(options)[0];
    const show = () => { for (const [name, el] of Object.entries(parts)) el.hidden = name !== now; };
    const choose = buttons('choice', () => 'What is shown', options, () => now, (name) => {
      now = name;
      show();
      App.showCompose();
    });
    show();
    return [choose, ...Object.values(parts)];
  }

  const ADSR = ['attack', 'decay', 'sustain', 'release'];
  // A picture of an envelope is 64 px high, so that the synth's card has room in John's window, 1707 x 889 (Kajiba's main/fit.js),
  // and as high in every instrument's card, the drum's too, since it is in the same place when the track is changed (UX review
  // 2026-12-06-5, L5).
  const ENVELOPE_HEIGHT = 64;
  const envelope = (of) => settingRow('', envelopePicture('voice', of, ADSR, ENVELOPE_HEIGHT), settingRow('knobs small', ...ADSR.map((name) => knob('voice', of + '.' + name, { small: true }))));

  const lfo = (name) => valueOf('track', 'instrument.lfo.' + name);
  function moves() {
    const el = settingRow('moves', make('span', 'setting-name', { textContent: 'Moves' }));
    for (const [what, [name, does]] of Object.entries(WaveControls.MOVES)) {
      const button = make('button', '', { type: 'button', id: WaveControls.elementOf('track', 'instrument.lfo.moves.' + what), textContent: name, title: does });
      button.addEventListener('click', () => {
        const on = lfo('moves');
        setValue(changeSong, 'LFO moves', chosen(), 'track', 'instrument.lfo.moves', on.includes(what) ? on.filter((one) => one !== what) : [...on, what]);
      });
      onShow(() => button.setAttribute('aria-pressed', String(lfo('moves').includes(what))));
      el.append(button);
    }
    return el;
  }

  // A slider with the five vowels on it, which are buttons too.
  function vowels() {
    const el = make('div', 'vowels'), id = 'instrument.formant.vowel';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', 'The nearest vowel');
    arrows(el, 'button');
    'AEIOU'.split('').forEach((vowel, i) => {
      const button = make('button', '', { type: 'button', textContent: vowel, title: 'The vowel ' + vowel });
      button.addEventListener('click', () => setValue(changeSong, 'Vowel', chosen(), 'track', id, i));
      onShow(() => press(button, Math.round(valueOf('track', id)) === i));
      el.append(button);
    });
    return settingRow('', el, slider('track', id));
  }

  let meter = null;
  const mixKnobs = () => settingRow('knobs small', knob('track', 'mix.volume', { small: true }), knob('track', 'mix.pan', { small: true }));
  function levelMeter() {
    meter = make('div', 'meter', { title: 'How loud the track is' });
    meter.append(make('i', ''));
    const mine = meter;
    onShow(() => { meter = mine; });
    return mine;
  }

  // The level of the chosen track (and not another's), from the engine: it falls slowly, so that one can see it. As Mix's
  // meters (strips.js), it is written only in Sound, where it is seen, and only when it changes: while the song plays in
  // Compose it was written on every report after Sound had been shown (compose.e2e, "only what changes is written").
  let level = 0, levelOf = null;
  function showLevel(peaks) {
    if (!meter) return;
    const { track: id } = App.at(), peak = peaks[App.song().tracks.findIndex((one) => one.id === id)] || 0;
    level = levelOf === id ? Math.max(peak, level * 0.8) : peak;
    levelOf = id;
    // 0 dB is the right edge, and -48 the left.
    const width = level > 0 ? Math.max(0, Math.min(1, 1 + (20 * Math.log10(level)) / 48)) : 0;
    const transform = `scaleX(${width.toFixed(3)})`;
    if (state.mode === 'sound' && meter.firstChild.style.transform !== transform) meter.firstChild.style.transform = transform;
  }

  const padPart = (name, title, two, ...sliders) => {
    const el = settingRow('drum-part', make('h3', '', { textContent: name }), knobs(...two.map((id) => knob('pad', id))), ...sliders.map((id) => slider('pad', id)));
    el.title = title;
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', name);
    return el;
  };

  // What is recorded and what is calculated, where the drum's source decides which.
  function padSource() {
    const recorded = App.soundSource('pad', 558, 150);
    const synth = settingRow('drum-parts',
      padPart('Body', 'The tone of the drum', ['synth.tone', 'synth.bodyDecay'], 'synth.body'),
      padPart('Noise and metal', 'The hiss of a snare, a clap or a hat, and what rings in a cymbal', ['synth.bright', 'synth.noiseDecay'], 'synth.noise', 'synth.metal'),
      padPart('Click', 'The very first tick, which makes the hit clear', ['synth.clickTone', 'synth.clickDecay'], 'synth.click'));
    onShow(() => {
      recorded.hidden = valueOf('pad', 'source') !== 'sound';
      synth.hidden = !recorded.hidden;
    });
    const said = (value) => ownerOf('pad') + (value === 'synth' ? ' is calculated now' : ' plays a recorded sound now');
    return [choice('pad', 'source', { said }), recorded, synth];
  }

  function choke() {
    const label = make('label', 'setting', { title: 'Drums in the same group stop each other, as a closed hi-hat stops an open one' }), list = make('select', '', { id: 'set-pad-choke' });
    list.append(new Option('None', '0'), ...Array.from({ length: 16 }, (_, i) => new Option('Group ' + (i + 1), String(i + 1))));
    label.append(make('span', 'setting-name', { textContent: 'Choke' }), list);
    list.addEventListener('change', () => setValue(changeSong, 'Choke', chosen(), 'pad', 'choke', Number(list.value)));
    onShow(() => { list.value = String(valueOf('pad', 'choke')); });
    return label;
  }

  // There is little room for a drum's.
  const shortFilter = (type) => document.createTextNode({ low: 'Low', high: 'High', band: 'Band' }[type]);

  // The track's effects, the same as in Mix.
  function effects() {
    const { el, show } = App.effectChain(() => App.at().track, { said: true });
    onShow(show);
    return [el];
  }

  const filterKnobs = (group) => ['filter.cutoff', 'filter.resonance'].map((id) => knob(group, id));
  const HIT = ['attack', 'hold', 'decay'];

  // Each card: [class, icon, name, a word about its place, what it is, its parts].
  const CARDS = {
    oscillators: ['narrow', 'wave-sawtooth', 'Oscillators', '1 Source', 'The waves the sound starts from',
      () => [oscillator(0), oscillator(1), slider('synth', 'noise'), knobs(knob('synth', 'detune'), knob('synth', 'unison'))]],
    source: ['source', 'waveform', 'Source', '1 Source', 'The recorded sounds, spread over the keys', () => App.samplerSource()],
    padSource: ['pad-source', 'waveform', null, '1 Source', 'Where this drum gets its sound', padSource],
    filter: ['', 'funnel', 'Filter', '2 Filter', 'Takes away the bright or the dark part of the sound',
      () => [choice('voice', 'filter.type'), filterPicture('voice', 150), knobs(...filterKnobs('voice'), knob('voice', 'filter.envelope')), slider('voice', 'filter.keyTrack')]],
    padFilter: ['', 'funnel', 'Filter', '2 Filter', 'This drum\'s own filter', () => [choice('pad', 'filter.type', { face: shortFilter }), filterPicture('pad', 150), knobs(...filterKnobs('pad'))]],
    formant: ['', 'waves', 'Formant', '3 Voice', 'The shapes of a mouth (A, E, I, O, U). This is what makes strings or a synth sound like a choir', () => [
      picture(130, () => [valueOf('track', 'instrument.formant.vowel'), valueOf('track', 'instrument.formant.size')],
        () => ({ curve: WaveCurves.formantCurve({ vowel: valueOf('track', 'instrument.formant.vowel'), size: valueOf('track', 'instrument.formant.size') }, 170) }),
        { isOff: () => !valueOf('track', 'instrument.formant.mix'), marks: marksAt([[500, '500 Hz'], [1000, '1 kHz'], [2000, '2 kHz'], [4000, '4 kHz']], WaveCurves.VOICE) }),
      vowels(), knobs(...['mix', 'size', 'glide'].map((name) => knob('track', 'instrument.formant.' + name)))]],
    effects: ['effects', 'sliders-horizontal', 'Effects', '4 Space', 'The track\'s effects, which its sound goes through last. They are the same as in Mix', effects],
    kitEffects: ['effects', 'sliders-horizontal', 'Kit effects', '4 Whole kit', 'The effects for the whole kit, the same as in Mix. What each drum sends to the returns is taken before them', effects],
    drive: ['', 'wave-square', 'Drive', '3 Punch', 'Makes this drum harder and rougher', () => [
      picture(150, () => [valueOf('pad', 'drive'), valueOf('pad', 'driveMix')], () => ({ curve: WaveCurves.driveCurve({ drive: valueOf('pad', 'drive'), driveMix: valueOf('pad', 'driveMix') }, 80), low: -1, filled: false })),
      knobs(knob('pad', 'drive'), knob('pad', 'driveMix'))]],
    envelopes: ['large', 'chart-line', 'Envelopes', 'moves Volume, Filter', 'How the sound, and what moves its filter, rises when a key is pressed and falls when it is let go',
      () => {
        // A sampler can play its sounds to their ends. (A synth has none.)
        const whole = settingRow('beside', tick('sampler', 'whole'));
        onShow(() => { whole.hidden = App.track().kind !== 'sampler'; });
        return [...either({ volume: ['Volume', 'The envelope of the volume'], filter: ['Filter', 'The envelope that Envelope in Filter uses'] }, { volume: envelope('volumeEnvelope'), filter: envelope('filterEnvelope') }), whole];
      }],
    lfo: ['', 'wave-sine', 'LFO', 'moves what is pressed', 'A slow wave that moves other controls by itself', () => {
      const rate = knob('track', 'instrument.lfo.rate', { small: true }), beats = knob('track', 'instrument.lfo.beats', { small: true });
      onShow(() => { rate.hidden = lfo('sync'); beats.hidden = !lfo('sync'); });
      return [choice('track', 'instrument.lfo.shape'), picture(46, () => lfo('shape'), () => ({ curve: WaveCurves.lfoCurve(lfo('shape'), 3, 240), low: -1, filled: false }), { isOff: () => !lfo('depth') || !lfo('moves').length }),
        settingRow('lfo', settingRow('knobs small', rate, beats, knob('track', 'instrument.lfo.depth', { small: true })),
          settingRow('lfo-more', moves(), settingRow('setting', tick('track', 'instrument.lfo.sync'), tick('track', 'instrument.lfo.restart'))))];
    }],
    output: ['narrow', 'speaker-high', 'Output', '', 'What comes out of the track', () => [mixKnobs(), levelMeter()]],
    padEnvelope: ['', 'chart-line', 'Volume envelope', 'moves Volume', 'How the hit starts and dies away',
      () => [envelopePicture('pad', 'envelope', HIT, ENVELOPE_HEIGHT), settingRow('knobs small', ...HIT.map((name) => knob('pad', 'envelope.' + name, { small: true })))]],
    pitch: ['', 'chart-line-down', 'Pitch', 'moves Pitch', 'A fast fall is what makes a kick a kick', () => [
      picture(ENVELOPE_HEIGHT, () => [valueOf('pad', 'drop.amount'), valueOf('pad', 'drop.time')], () => ({ curve: WaveCurves.dropCurve({ amount: valueOf('pad', 'drop.amount'), time: valueOf('pad', 'drop.time') }, 120), filled: false })),
      settingRow('knobs small', ...['tune', 'drop.amount', 'drop.time'].map((id) => knob('pad', id, { small: true })))]],
    padOutput: ['', 'speaker-high', 'Output', '', 'What comes out of this drum, and of the whole kit', () => [
      settingRow('outputs',
        settingRow('', make('h3', '', { textContent: 'This drum' }), settingRow('knobs small', ...['volume', 'pan', 'sends.reverb', 'sends.delay'].map((id) => knob('pad', id, { small: true })))),
        settingRow('', make('h3', '', { textContent: 'Whole kit' }), mixKnobs())),
      choke(), levelMeter()]],
  };

  const KINDS = {
    synth: { path: ['oscillators', 'filter', 'formant', 'effects'], movement: ['envelopes', 'lfo', 'output'] },
    sampler: { path: ['source', 'filter', 'formant', 'effects'], movement: ['envelopes', 'lfo', 'output'] },
    drums: { path: ['padSource', 'padFilter', 'drive', 'kitEffects'], movement: ['padEnvelope', 'pitch', 'padOutput'] },
  };

  // ---------- showing them ----------

  // The output is in two cards (a kit's and the others'), but its knobs can only be in one at a time. So the kit's
  // cards and the others' are made when they are first needed, and only those of the chosen kind are on the page.
  const made = new Map();
  function card(name) {
    if (made.has(name)) return made.get(name);
    const [className, icon, title, tag, does, build] = CARDS[name];
    const { made: el, show } = collect(() => {
      const box = make('section', 'card ' + className), head = make('div', 'card-head', { title: does }), heading = make('h2', 'ic-text ic-' + icon, { id: 'card-' + name });
      if (title) {
        heading.textContent = title;
      } else {
        const name = heading.appendChild(make('span', ''));
        onShow(() => {
          cutName(name, App.pad().name);
          titled(heading, App.pad().name);
        });
      }
      head.append(heading, make('span', 'tag', { textContent: tag }));
      box.setAttribute('role', 'group');
      box.setAttribute('aria-labelledby', heading.id);
      box.append(head, settingRow('card-body', ...build()));
      return box;
    });
    made.set(name, { el, show });
    return made.get(name);
  }

  let shown = null;
  function showCards(kind) {
    if (shown !== kind) {
      endTurn(true); // what is dragged may go away
      shown = kind;
      for (const [band, names] of Object.entries(KINDS[kind])) {
        const parts = names.map((name) => card(name).el);
        $(band + '-cards').replaceChildren(...(band === 'path' ? parts.flatMap((el, i) => (i ? [make('span', 'ic ic-caret-right'), el] : [el])) : parts));
      }
    }
    for (const names of Object.values(KINDS[kind])) for (const name of names) card(name).show();
  }

  Object.assign(App, { showCards, showLevel });
})();
