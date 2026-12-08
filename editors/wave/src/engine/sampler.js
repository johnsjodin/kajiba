// The sampler: plays recorded sounds, each over a range of keys (a zone), on the voices all instruments have
// (voices.js). The formant and the effects come after it and belong to the track, as for the synth.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { Voices, hz } = need('EngineVoices', './voices.js');
  const { play, sizeFor } = need('EngineRecorded', './recorded.js');

  // A new zone. `sound` is its id in the project's list, and `root` the key where it sounds as it is. Places
  // are in samples of the sound: an end of 0 is the sound's (or the part's) own end.
  const ZONE = {
    sound: 0, low: 0, high: 127, root: 60, tune: 0, level: 1, start: 0, end: 0, reverse: false,
    loop: { on: false, start: 0, end: 0, fade: 0 },
  };

  // A new sampler's settings (its zones are a list of the above). With `whole` each note plays its sound once, to its
  // end, however long the note is.
  const DEFAULTS = {
    whole: false,
    filter: { type: 'low', cutoff: 20000, resonance: 0, envelope: 0, keyTrack: 0 },
    volumeEnvelope: { attack: 0, decay: 0.2, sustain: 1, release: 0.1 },
    filterEnvelope: { attack: 0.005, decay: 0.3, sustain: 0.3, release: 0.3 },
  };

  // ---- layers of strength (Kajiba's docs/wave-layers.md)
  // A sampler has its zones, or layers of them instead: [{ to, zones }], in order, where `to` is the highest strength (0 to 1)
  // of a note that plays the layer, and the last one's is 1. Zones lie side by side within a layer, as they do without layers.

  // The layer a note of this strength plays: the first whose top it reaches up to. Without layers 0, its zones.
  function layerOf(settings, strength) {
    const { layers } = settings;
    let layer = 0;
    if (layers) while (layer < layers.length - 1 && strength > layers[layer].to) layer++;
    return layer;
  }
  const NONE = Object.freeze([]);
  // The zones of a layer, or none when there is no such layer (any more).
  const zonesIn = (settings, layer) => (settings.layers ? (layer < settings.layers.length ? settings.layers[layer].zones : NONE) : layer === 0 ? settings.zones : NONE);
  // Its layers, also when it has only its zones.
  const layersOf = (settings) => settings.layers || [{ to: 1, zones: settings.zones }];
  // The settings with these layers. One is its zones, as a sampler had them before there were layers, so that an older Wave
  // opens it.
  function withLayers(settings, layers) {
    const { zones, layers: was, ...rest } = settings;
    return layers.length > 1 ? { ...rest, layers } : { ...rest, zones: layers[0].zones };
  }
  // A strength as the whole percent nearest it, as a layer's edges are made (parts.js, soundfont.js) and as Sound lists them.
  const percents = (strength) => Math.round(strength * 100) / 100;

  // ---- takes (round robin, Kajiba's docs/wave-takes.md)
  // A zone, or a drum's clip (drums.js), can have other takes of what it plays: `takes`, [{ sound, start, end }, and for a zone
  // tune, level and loop], each played instead of its own sound now and then. The places are in the take's own sound, so its
  // loop is its own too. Everything else (a zone's keys, root and direction) is the zone's. A note picks one at random, never
  // the one the note before it played there, so that two in a row are never the same recording; with two takes they go in turn.
  const TAKE = { sound: 0, tune: 0, level: 1, start: 0, end: 0, loop: ZONE.loop };
  const MOST_ZONES = 4096; // more than a layer can have (engine/song.js): a zone's spot is its layer times this, and its place
  const CLIP_TAKE = { sound: 0, start: 0, end: 0 };
  // How many takes it has, its own included.
  const takesIn = (part) => 1 + (part.takes ? part.takes.length : 0);
  // A zone's or clip's takes as they play, made once for each (they are never changed). They are made with the settings (readyTakes,
  // from make()), so that a note makes none on the audio thread (voices.js; code review 2026-12-08, finding 1).
  const asPlayed = new WeakMap();
  // The zone or clip as take `n` of it plays (0 is its own), or null when it has no such take (any more).
  function takeOf(part, n) {
    if (n === 0) return part;
    if (!part.takes) return null;
    let list = asPlayed.get(part);
    if (!list) {
      const { takes, ...own } = part;
      list = takes.map((take) => ({ ...own, ...take }));
      asPlayed.set(part, list);
    }
    return list[n - 1] || null;
  }
  // The part, with its takes as they play made now. Gives the part.
  const readyTakes = (part) => { takeOf(part, 1); return part; };
  // The take that plays next of `count`, after `last` (-1 when none has played there yet), for a chance `r` from 0 to 1.
  function nextTake(count, last, r) {
    if (count < 2) return 0;
    if (last < 0 || last >= count) return Math.min(count - 1, Math.floor(r * count));
    return (last + 1 + Math.min(count - 2, Math.floor(r * (count - 1)))) % count;
  }
  // The take that played last at each spot (a number for a zone or clip) that has takes, -1 before any: `lastTakes`, a Map. Its
  // spots are put there with the settings (make()), and a reset sets them to -1 rather than clearing it, so that a note only
  // changes what is there and adds nothing on the audio thread (optimizer 2026-12-08, finding 1).
  const keepTake = (lastTakes, spot, part) => { if (takesIn(part) > 1 && !lastTakes.has(spot)) lastTakes.set(spot, -1); };
  const forget = (take, spot, lastTakes) => lastTakes.set(spot, -1);
  const forgetTakes = (lastTakes) => lastTakes.forEach(forget);
  // Picks the take a note plays at `spot`, and remembers it there. The chance comes from the note's own (its seed), and only when
  // there is more than one, so that what has no takes sounds as it did.
  function pickTake(lastTakes, spot, part, v) {
    const count = takesIn(part);
    if (count < 2) return 0;
    const last = lastTakes.get(spot), take = nextTake(count, last === undefined ? -1 : last, v.random.next());
    if (last !== undefined) lastTakes.set(spot, take);
    return take;
  }

  class Sampler extends Voices {
    // `sounds` are the prepared ones, by their ids. It is the engine's own Map, which changes.
    constructor(rate, sounds = new Map(), settings = { ...DEFAULTS, zones: [] }) {
      super(rate, settings, { loudness: 0.5 });
      this.sounds = sounds;
      this.at = 0;
      this.wasEnded = false;
    }

    // Settings made ready: its zones' takes as they play, and their spots in `lastTakes` (by layer and zone; the constructor of
    // Voices makes the first settings, before this one's own).
    make(settings) {
      if (!this.lastTakes) this.lastTakes = new Map();
      layersOf(settings).forEach(({ zones }, layer) => zones.forEach((zone, what) => keepTake(this.lastTakes, layer * MOST_ZONES + what, readyTakes(zone))));
      return settings;
    }

    // As if nothing had ever been played: the takes start over, so that Render plays what was heard from the start.
    reset() {
      super.reset();
      forgetTakes(this.lastTakes);
    }

    // How many samples of its sound each sample is.
    stepOf(zone, sound, base) { return ((base / hz(zone.root - zone.tune / 100)) * sound.rate) / this.rate; }

    // The first zone its key is in, in the layer its strength plays. With none, or when the sound is not there, it is
    // silent. What it plays stays the same when the zones or the sound change.
    startSource(v) {
      const layer = layerOf(this.settings, v.strength), zones = zonesIn(this.settings, layer);
      let what = 0;
      while (what < zones.length && (v.key < zones[what].low || v.key > zones[what].high)) what++;
      const take = what < zones.length ? pickTake(this.lastTakes, layer * MOST_ZONES + what, zones[what], v) : 0;
      const zone = what < zones.length ? takeOf(zones[what], take) : null, sound = zone ? this.sounds.get(zone.sound) : undefined;
      if (!sound) {
        this.silence(v);
        return;
      }
      v.layer = layer;
      v.what = what;
      v.take = take;
      v.sound = sound;
      v.soundId = zone.sound;
      v.size = sizeFor(sound, this.stepOf(zone, sound, hz(v.key + Math.max(0, v.slide))));
      v.phase[0] = v.played * this.stepOf(zone, sound, hz(v.key));
      v.whole = this.settings.whole;
      if (!v.whole) return;
      v.left = Infinity;
      // With no attack its very first samples are as they are too: otherwise each voice begins with a short rise.
      const { start, reverse } = zone;
      if (this.settings.volumeEnvelope.attack === 0 && start === 0 && !reverse && v.played === 0) v.gain = this.loudness * v.strength;
    }

    keepSource(v) {
      this.at = v.phase[0];
      this.wasEnded = v.ended;
    }

    backSource(v) {
      v.phase[0] = this.at;
      v.ended = this.wasEnded;
    }

    addSources(v, settings, base, n) {
      const given = zonesIn(settings, v.layer)[v.what], zone = given && takeOf(given, v.take);
      if (!zone || zone.sound !== v.soundId) {
        // The zone has gone, or plays something else now: it fades out.
        this.left.fill(0, 0, n);
        this.right.fill(0, 0, n);
        v.ended = true;
        return;
      }
      play(v, zone, this.stepOf(zone, v.sound, base), zone.level, this.left, this.right, n);
    }
  }

  const api = { Sampler, DEFAULTS, ZONE, TAKE, CLIP_TAKE, layerOf, zonesIn, layersOf, withLayers, percents, takesIn, takeOf, readyTakes, nextTake, keepTake, forgetTakes, pickTake };
  root.EngineSampler = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
