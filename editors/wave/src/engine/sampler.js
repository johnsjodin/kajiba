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

  class Sampler extends Voices {
    // `sounds` are the prepared ones, by their ids. It is the engine's own Map, which changes.
    constructor(rate, sounds = new Map(), settings = { ...DEFAULTS, zones: [] }) {
      super(rate, settings, { loudness: 0.5 });
      this.sounds = sounds;
      this.at = 0;
      this.wasEnded = false;
    }

    // How many samples of its sound each sample is.
    stepOf(zone, sound, base) { return ((base / hz(zone.root - zone.tune / 100)) * sound.rate) / this.rate; }

    // The first zone its key is in, in the layer its strength plays. With none, or when the sound is not there, it is
    // silent. What it plays stays the same when the zones or the sound change.
    startSource(v) {
      const layer = layerOf(this.settings, v.strength), zones = zonesIn(this.settings, layer);
      let what = 0;
      while (what < zones.length && (v.key < zones[what].low || v.key > zones[what].high)) what++;
      const sound = what < zones.length ? this.sounds.get(zones[what].sound) : undefined;
      if (!sound) {
        this.silence(v);
        return;
      }
      v.layer = layer;
      v.what = what;
      v.sound = sound;
      v.soundId = zones[what].sound;
      v.size = sizeFor(sound, this.stepOf(zones[what], sound, hz(v.key + Math.max(0, v.slide))));
      v.phase[0] = v.played * this.stepOf(zones[what], sound, hz(v.key));
      v.whole = this.settings.whole;
      if (!v.whole) return;
      v.left = Infinity;
      // With no attack its very first samples are as they are too: otherwise each voice begins with a short rise.
      const { start, reverse } = zones[what];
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
      const zone = zonesIn(settings, v.layer)[v.what];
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

  const api = { Sampler, DEFAULTS, ZONE, layerOf, zonesIn, layersOf, withLayers, percents };
  root.EngineSampler = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
