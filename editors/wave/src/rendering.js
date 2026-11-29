// What Render makes of a song, as rules: one mix, or a sound for each track that is heard, and what is said about it before
// it is made. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { patternOf, patternTicks, fewNames, silent } = need('WaveSong', './song.js');
  const { samplesPerTick } = need('WaveTransport', './transport.js');
  const { EFFECTS, RETURNS } = need('WaveEffects', './effects.js');

  const RATE = 44100;
  // What these do depends on everything that goes through them at the same time, so it cannot be shared out between tracks.
  const TOGETHER = ['compressor', 'drive'];

  const heard = (song) => song.tracks.filter((track) => !track.mix.mute && (track.mix.solo || !song.tracks.some(({ mix }) => mix.solo)));

  // The song with only one of its tracks, with what it sends to the returns, and nothing on Master. (The others would
  // only take time: what a track plays never depends on them.)
  const alone = (song, id) => ({
    ...song,
    tracks: song.tracks.filter((track) => track.id === id).map((track) => ({ ...track, mix: { ...track.mix, mute: false, solo: false } })),
    master: { effects: [], mix: { volume: 0, pan: 0, mute: false }, limiter: { ...song.master.limiter, on: false } },
  });

  // What is rendered: [{ name, song, order }]. With `each` there is one for each track that is heard, and otherwise one in all.
  // It is the whole song, or the pattern with the id `pattern`.
  function jobsOf(song, name, { pattern = null, each = false }) {
    const order = pattern === null ? song.order : [pattern];
    return each ? heard(song).map((track) => ({ name: name + ' - ' + track.name, song: alone(song, track.id), order })) : [{ name, song, order }];
  }

  // How long it is before it rings out (samples).
  const lengthOf = (song, pattern) => Math.round((pattern === null ? song.order : [pattern]).reduce((sum, id) => sum + patternTicks(song, patternOf(song, id)), 0) * samplesPerTick(song.tempo, RATE));

  // How many bytes of sound it becomes, at least.
  const bytesOf = (song, options) => jobsOf(song, '', options).length * 2 * 4 * lengthOf(song, options.pattern === undefined ? null : options.pattern);

  const longest = (sounds) => Math.max(0, ...sounds.map(({ left }) => left.length));
  // How many bytes all of them will be at least, when these are ready: all become as long as the longest.
  const bytesWhen = (sounds, count) => count * 2 * 4 * longest(sounds);

  // What is said when any of them is above full level (`names` are theirs), or ''.
  function overText(names, sounds) {
    const over = names.filter((_, i) => [sounds[i].left, sounds[i].right].some((side) => !side.every((x) => x <= 1 && x >= -1))), one = over.length === 1;
    return over.length ? fewNames(over) + (one ? ' is' : ' are') + ' above full level, which a file cuts off. Normalize ' + (one ? 'it' : 'them') + ' in Edit before you export ' + (one ? 'it' : 'them') : '';
  }

  // Sounds ({ left, right }) as long as the longest of them, with silence after the others: then they fit together. The
  // list is emptied as they are made, so that there are never two of them all.
  function together(sounds) {
    const length = longest(sounds);
    const grown = (from) => {
      if (from.length === length) return from;
      const out = new Float32Array(length);
      out.set(from);
      return out;
    };
    const out = [];
    while (sounds.length) {
      const { left, right } = sounds.shift();
      out.push({ left: grown(left), right: grown(right) });
    }
    return out;
  }

  // The effects on the returns that make the tracks' own sounds another thing together than the mix, in words: Drive on Reverb.
  const shared = (song) => Object.entries(RETURNS).flatMap(([name, called]) => song.returns[name].effects.filter(({ type, on }) => on && TOGETHER.includes(type)).map(({ type }) => EFFECTS[type].name + ' on ' + called));

  // What is said before it is made. `missing` is what has no sound (parts.js).
  function noteOf(song, { each = false }, missing = '') {
    const quiet = silent(song), parts = [];
    parts.push(quiet.length ? 'Not heard (mute and solo): ' + fewNames(quiet) : 'All tracks are heard');
    if (missing) parts.push('No sound: ' + missing);
    if (each && shared(song).length) parts.push('Together they do not sound exactly like the mix, because of ' + fewNames(shared(song)));
    return parts.join('. ') + '.';
  }

  const api = { RATE, heard, alone, jobsOf, lengthOf, bytesOf, bytesWhen, overText, together, shared, noteOf };
  root.WaveRendering = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
