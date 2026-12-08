// What Render makes of a song, as rules: one mix, or a sound for each track that is heard, and what is said about it before
// it is made. No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { patternOf, patternTicks, fewNames, silent } = need('WaveSong', './song.js');
  const { samplesPerTick, startOf } = need('WaveTransport', './transport.js');
  const { EFFECTS, RETURNS } = need('WaveEffects', './effects.js');
  const { format } = need('Clock', './clock.js');

  const RATE = 44100;
  // What these do depends on everything that goes through them at the same time, so it cannot be shared out between tracks.
  const TOGETHER = ['compressor', 'drive'];

  const heard = (song) => song.tracks.filter((track) => !track.mix.mute && (track.mix.solo || !song.tracks.some(({ mix }) => mix.solo)));

  // Master as if it were not there.
  const PLAIN = (song) => ({ effects: [], mix: { volume: 0, pan: 0, mute: false }, limiter: { ...song.master.limiter, on: false } });

  // The song with only one of its tracks, with what it sends to the returns, and nothing on Master. (The others would
  // only take time: what a track plays never depends on them.)
  const alone = (song, id) => ({
    ...song,
    tracks: song.tracks.filter((track) => track.id === id).map((track) => ({ ...track, mix: { ...track.mix, mute: false, solo: false } })),
    master: PLAIN(song),
  });

  // What is rendered: [{ name, song, order, loopFrom }]. With `each` there is one for each track that is heard, and otherwise one
  // in all. It is the whole song, or the pattern with the id `pattern`. With Loop it goes round from `loopFrom` (ticks): where
  // the place the song goes round from starts, when it is the whole song and has one (docs/wave-loop.md), or else from its start.
  function jobsOf(song, name, { pattern = null, each = false }) {
    const order = pattern === null ? song.order : [pattern];
    const loopFrom = pattern === null && song.loopFrom !== null ? startOf(order, (id) => patternTicks(song, patternOf(song, id)), song.loopFrom) : 0;
    return each ? heard(song).map((track) => ({ name: name + ' - ' + track.name, song: alone(song, track.id), order, loopFrom })) : [{ name, song, order, loopFrom }];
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

  // What is said of the loop points a render with Loop gave (`start`, or null without Loop), in Edit's readout's words: they
  // are not seen in Mix (UX review 2026-12-07-2, L5).
  const loopText = (start) => (start === null ? '' : 'with loop points from ' + (start ? format(start, RATE) : 'the start'));

  // Sounds ({ left, right, loopStart }) as long as the longest of them, with silence after the others: then they fit together.
  // The list is emptied as they are made, so that there are never two of them all.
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
      const { left, right, loopStart } = sounds.shift();
      out.push({ left: grown(left), right: grown(right), loopStart });
    }
    return out;
  }

  // The effects on the returns that make the tracks' own sounds another thing together than the mix, in words: Drive on Reverb.
  const shared = (song) => Object.entries(RETURNS).flatMap(([name, called]) => song.returns[name].effects.filter(({ type, on }) => on && TOGETHER.includes(type)).map(({ type }) => EFFECTS[type].name + ' on ' + called));

  // Why nothing at all would be heard because of what is muted, or because of the notes, or ''.
  function muted(song) {
    if (!heard(song).length) return 'Nothing is heard: every track is silent because of mute and solo';
    return song.master.mix.mute ? 'Nothing is heard: Master is muted' : '';
  }
  function empty(song, pattern) {
    const patterns = (pattern === null ? song.order : [pattern]).map((id) => patternOf(song, id));
    const plays = (track) => patterns.some((one) => (one.notes[track.id] || one.hits[track.id] || []).some(({ start }) => start < patternTicks(song, one)));
    return heard(song).some(plays) ? '' : 'Nothing is heard: there are no notes';
  }

  // The strips that are not heard because of mute and solo.
  const quiet = (song) => [...silent(song), ...Object.entries(RETURNS).filter(([name]) => song.returns[name].mix.mute).map(([, called]) => called + ' return')];

  const LONGEST = 16, ROOM = 34; // letters of a name, and of the names together, where there is little room
  const brief = (name) => (name.length > LONGEST ? name.slice(0, 8) + '...' + name.slice(-5) : name);

  // Names where there is little room, or how many there are.
  function few(names, what, cut = brief) {
    const text = names.map(cut).join(', ');
    return names.length === 1 || text.length <= ROOM ? text : names.length + ' ' + what;
  }
  // Parts of a text, each short and whole, as { short, whole }.
  const inBoth = (parts) => ({ short: parts.map(([text]) => text).join('. ') + '.', whole: parts.map(([, text]) => text).join('. ') + '.' });

  // What is said before it is made, the most important first: { short, whole }, where `short` counts those that there is no
  // room for. `missing` is what has no sound (parts.js), `stale` what is out of date (packing.js), and `seam` what can click
  // at the seam of a loop ({ short, whole } from loopfit.js, or null): after what is not heard (UX review 2026-12-08, M3).
  function noteOf(song, { each = false, pattern = null }, missing = [], stale = [], seam = null) {
    const all = muted(song), none = all || empty(song, pattern), shares = each ? shared(song) : [], silence = quiet(song);
    const parts = [
      none && [none, none],
      shares.length && ['Together not exactly the mix: ' + few(shares, 'effects on returns', (name) => name), 'Together they do not sound exactly like the mix, because of ' + shares.join(', ')],
      !all && silence.length && ['Not heard (mute and solo): ' + few(silence, 'strips'), 'Not heard, because of mute and solo: ' + silence.join(', ')],
      !all && missing.length && ['No sound: ' + few(missing, 'tracks'), 'These have no sound: ' + missing.join(', ')],
      !none && stale.length && ['Out of date: ' + few(stale, 'tracks'), 'These are out of date, and Update in Compose makes them again: ' + stale.join(', ')],
      !none && seam && [seam.short, seam.whole],
      !none && !silence.length && !missing.length && !stale.length && ['All tracks are heard', 'All tracks are heard'],
    ].filter(Boolean);
    return inBoth(parts);
  }

  const api = { RATE, TOGETHER, PLAIN, heard, alone, jobsOf, lengthOf, bytesOf, bytesWhen, overText, loopText, together, shared, few, inBoth, noteOf };
  root.WaveRendering = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
