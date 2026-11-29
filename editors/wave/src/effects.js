// The mixer's strips and their effects as rules. A strip is a track (its id), a return ('reverb' or 'delay') or
// 'master'. Each effect's controls are in one table, as the instruments' are (controls.js). The limiter is
// Master's own: it is always last, and is no effect in the list. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { MOST, soundOf } = need('EngineSong', './engine/song.js');
  const { newId, changeTrack, trackOf } = need('WaveSong', './song.js');
  const { pruned } = need('WaveAutomation', './automation.js');
  const { textOf } = need('WaveKnobs', './knobs.js');

  const MIX = 'How much of it is heard, and how much of the sound as it was before';
  const FILTER_TYPES = { low: ['Low pass', 'Lets what is below the cutoff through'], high: ['High pass', 'Lets what is above the cutoff through'], band: ['Band pass', 'Lets what is around the cutoff through'] };

  // Each kind of effect: its name, its icon, what it does, its controls (an id to [name, knob (knobs.js), what it
  // does]), what is one of a few (CHOICES in controls.js) and what is on or off, and the controls that are
  // said where there is only room for a line. `beside` is what is not there while a switch is on or off.
  const EFFECTS = {
    eq: {
      name: 'EQ', icon: 'equalizer', does: 'Turns the low, the middle and the high part of the sound up or down', said: ['low', 'mid', 'high'],
      controls: {
        lowCut: ['Low cut', 'lowCut', 'Takes away everything below this: rumble, and bass that is in the way of other tracks'],
        low: ['Low', 'gain', 'Turns the bass, below about 150 Hz, up or down'],
        mid: ['Mid', 'gain', 'Turns what is around Mid pitch up or down'],
        midHz: ['Mid pitch', 'midHz', 'Where Mid is'],
        high: ['High', 'gain', 'Turns the treble, above about 7 kHz, up or down'],
      },
    },
    compressor: {
      name: 'Compressor', icon: 'arrows-in-line-horizontal', does: 'Turns down what is loud, so that the sound is more even and can be louder as a whole', said: ['threshold', 'ratio'],
      controls: {
        threshold: ['Threshold', 'threshold', 'What is louder than this is turned down'],
        ratio: ['Ratio', 'ratio', 'How hard it is turned down: at 4:1, 4 dB over the threshold becomes 1'],
        makeUp: ['Make-up', 'makeUp', 'Turns all of it up again'],
        attack: ['Attack', 'squeeze', 'How fast it turns down. A slow one lets the start of a hit through'],
        release: ['Release', 'letGo', 'How fast it lets go again'],
        mix: ['Mix', 'part', MIX],
      },
    },
    drive: {
      name: 'Drive', icon: 'wave-square', does: 'Pushes the sound until it gets rough', said: ['drive', 'mix'],
      controls: { drive: ['Drive', 'part', 'How hard it is pushed'], mix: ['Mix', 'part', MIX] },
    },
    chorus: {
      name: 'Chorus', icon: 'stack-simple', does: 'Blends in a copy that drifts in pitch, so that it is wide and sounds like many', said: ['mix', 'rate'],
      controls: { rate: ['Rate', 'drift', 'How fast the copy drifts'], depth: ['Depth', 'part', 'How far it drifts'], mix: ['Mix', 'part', 'How much of the copy is heard'] },
    },
    filter: {
      name: 'Filter', icon: 'funnel', does: 'Takes away the bright or the dark part of all the sound', said: ['cutoff'],
      controls: { cutoff: ['Cutoff', 'cutoff', 'Where the filter starts to take away'], resonance: ['Resonance', 'part', 'A peak at the cutoff. High values whistle'] },
      choices: { type: ['Filter type', FILTER_TYPES] },
    },
    delay: {
      name: 'Delay', icon: 'broadcast', does: 'Repeats the sound as echoes', said: ['mix', 'feedback'],
      controls: {
        beats: ['Beats', 'echoBeats', 'How many beats there are between the echoes'],
        seconds: ['Time', 'echoTime', 'How long there is between the echoes'],
        feedback: ['Feedback', 'feedback', 'How much of each echo is repeated: more makes more echoes'],
        tone: ['Tone', 'echoTone', 'Each echo loses what is above this'],
        mix: ['Mix', 'part', 'How loud the echoes are, and how much of the sound as it was before is left'],
      },
      switches: { sync: ['Sync to tempo', 'The echoes go by the song\'s beats, and not by seconds'], pingPong: ['Ping-pong', 'The echoes go from side to side'] },
      beside: { beats: ['sync', true], seconds: ['sync', false] },
    },
    reverb: {
      name: 'Reverb', icon: 'cube', does: 'The sound of a room, from a small one to a cathedral', said: ['decay', 'mix'],
      controls: {
        decay: ['Decay', 'ringOut', 'How long the room rings'],
        size: ['Size', 'part', 'How large the room is'],
        preDelay: ['Pre-delay', 'preDelay', 'How long it takes before the room answers. More keeps the sound itself clear'],
        tone: ['Tone', 'roomTone', 'The room loses what is above this: lower is softer'],
        mix: ['Mix', 'part', MIX],
      },
    },
    limiter: {
      name: 'Limiter', icon: 'gauge', does: 'Master\'s own, and always last: it keeps every peak under its ceiling', said: ['ceiling'],
      controls: { ceiling: ['Ceiling', 'ceiling', 'No peak is louder than this'] },
    },
  };
  const LIMITER = 'limiter'; // what it has instead of an id
  const TYPES = Object.keys(EFFECTS).filter((type) => type !== LIMITER); // those one can add

  // The settings an effect of a kind usually has, as the engine would have it. On a return, a room and echoes are all that
  // is heard, since the tracks themselves are heard beside it.
  const ADDED = ['reverb', 'delay'];
  const usual = (type, strip = null) => (ADDED.includes(type) && Object.hasOwn(RETURNS, String(strip)) ? { ...usualOf(type), mix: 1 } : usualOf(type));
  const fresh = new Map();
  function usualOf(type) {
    if (!fresh.has(type)) {
      const song = type === LIMITER ? {} : { tracks: [{ id: 1, kind: 'synth', effects: [{ id: 1, type }] }] }, { tracks, master } = soundOf(song);
      fresh.set(type, type === LIMITER ? { ceiling: master.limiter.ceiling } : tracks[0].effects[0].settings);
    }
    return fresh.get(type);
  }

  // ---- the strips

  const RETURNS = { reverb: 'Reverb', delay: 'Delay' };
  // All of them, in order, as [{ strip, name, track (or null) }].
  const stripsOf = (song) => [
    ...song.tracks.map((track) => ({ strip: track.id, name: track.name, track })),
    ...Object.entries(RETURNS).map(([strip, name]) => ({ strip, name, track: null })),
    { strip: 'master', name: 'Master', track: null },
  ];

  // The way to a strip in the song (a list of keys), or null when it is not there (any more).
  function wayOfStrip(song, strip) {
    if (strip === 'master') return ['master'];
    if (Object.hasOwn(RETURNS, strip)) return ['returns', strip];
    const place = song.tracks.findIndex(({ id }) => id === strip);
    return place < 0 ? null : ['tracks', place];
  }

  function stripOf(song, strip) {
    if (strip === 'master') return song.master;
    return Object.hasOwn(RETURNS, strip) ? song.returns[strip] : trackOf(song, strip);
  }

  const effectsOf = (song, strip) => (stripOf(song, strip) ? stripOf(song, strip).effects : []);

  // The way to an effect's settings, or null. `id` can be the limiter.
  function wayOfEffect(song, strip, id) {
    const way = wayOfStrip(song, strip);
    if (id === LIMITER) return strip === 'master' ? ['master', LIMITER] : null;
    const place = effectsOf(song, strip).findIndex((one) => one.id === id);
    return way && place >= 0 ? [...way, 'effects', place, 'settings'] : null;
  }

  // What kind of effect it is, or null when there is none with that id.
  function typeOf(song, strip, id) {
    if (id === LIMITER) return strip === 'master' ? LIMITER : null;
    const found = effectsOf(song, strip).find((one) => one.id === id);
    return found ? found.type : null;
  }

  // The song with other effects in a strip. Curves of those that have gone go too.
  function changeEffects(song, strip, change) {
    const next = (one) => ({ ...one, effects: change(one.effects) });
    if (strip === 'master') return { ...song, master: next(song.master) };
    if (Object.hasOwn(RETURNS, strip)) return { ...song, returns: { ...song.returns, [strip]: next(song.returns[strip]) } };
    return pruned(changeTrack(song, strip, next), strip);
  }

  // How many effects there are in all of the song.
  const countOf = (song) => stripsOf(song).reduce((sum, { strip }) => sum + effectsOf(song, strip).length, song.hidden.reduce((sum, { effects }) => sum + effects.length, 0));
  const TOO_MANY = { one: 'There can be ' + MOST.effects + ' effects after each other.', all: 'A song can have ' + MOST.allEffects + ' effects in all.' };

  // A new one, last. Gives { song, id }.
  function add(song, strip, type) {
    if (!TYPES.includes(type)) throw new Error('no such effect: ' + type);
    if (effectsOf(song, strip).length >= MOST.effects) throw new Error(TOO_MANY.one);
    if (countOf(song) >= MOST.allEffects) throw new Error(TOO_MANY.all);
    const id = newId(song), effect = { id, type, on: true, settings: usual(type, strip) };
    return { song: { ...changeEffects(song, strip, (list) => [...list, effect]), nextId: id + 1 }, id };
  }

  const remove = (song, strip, id) => changeEffects(song, strip, (list) => list.filter((one) => one.id !== id));

  // Moves one to another place. It stays the same one, so its curves do too.
  function move(song, strip, id, to) {
    return changeEffects(song, strip, (list) => {
      const from = list.findIndex((one) => one.id === id), out = list.slice();
      if (from < 0) return list;
      out.splice(Math.max(0, Math.min(out.length - 1, to)), 0, ...out.splice(from, 1));
      return out;
    });
  }

  // Turns one on or off. One that is off is as if it were not there.
  function setOn(song, strip, id, on) {
    if (id === LIMITER) return strip === 'master' ? { ...song, master: { ...song.master, limiter: { ...song.master.limiter, on } } } : song;
    return changeEffects(song, strip, (list) => list.map((one) => (one.id === id ? { ...one, on } : one)));
  }

  // ---- in words

  // Which controls an effect with these settings shows.
  const shown = (type, settings) => Object.keys(EFFECTS[type].controls).filter((id) => {
    const [other, value] = (EFFECTS[type].beside || {})[id] || [];
    return !other || settings[other] === value;
  });

  // What it does now, in a few words: Mix 30 %, Rate 0.8 Hz.
  function saidOf(type, settings) {
    const { controls, said } = EFFECTS[type];
    return said.map((id) => controls[id][0] + ' ' + textOf(controls[id][1], settings[id])).join(', ');
  }

  // ---- presets

  // A preset's effects with ids of the song's own, to take the place of a strip's. One of the same kind in the same place
  // keeps its id, and so its curves. Gives { song, effects }.

  function taken(song, strip, effects) {
    if (effects.length > MOST.effects) throw new Error(TOO_MANY.one);
    if (countOf(song) - effectsOf(song, strip).length + effects.length > MOST.allEffects) throw new Error(TOO_MANY.all);
    const old = effectsOf(song, strip), isKept = (one, i) => i < old.length && old[i].type === one.type, count = effects.filter((one, i) => !isKept(one, i)).length;
    let nextId = count ? newId(song, count) : song.nextId;
    const made = effects.map((one, i) => ({ ...one, id: isKept(one, i) ? old[i].id : nextId++ }));
    return { song: count ? { ...song, nextId } : song, effects: made };
  }

  const api = { EFFECTS, TYPES, LIMITER, RETURNS, TOO_MANY, usual, stripsOf, wayOfStrip, stripOf, effectsOf, wayOfEffect, typeOf, countOf, add, remove, move, setOn, shown, saidOf, taken };
  root.WaveEffects = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
