// What swings in its own time and does not go round a whole number of times in a loop, and the nearest pace that does
// (docs/wave-loop.md, "Samma sorts skarv i det man själv ställer in"). A track's LFO, unless it starts with each note, and a
// Chorus anywhere go on at their own pace through the loop: when a turn of the loop is not a whole number of their swings,
// each turn of the loop is another, and the file can click where its end meets its start (measured 2026-12-08: an LFO on
// pitch 40 times, a Chorus at 2.9 Hz in a 2 s loop 13 times the largest step inside it). No browser APIs.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { patternOf, patternTicks } = need('WaveSong', './song.js');
  const { samplesPerTick, startOf } = need('WaveTransport', './transport.js');
  const { EFFECTS, RETURNS } = need('WaveEffects', './effects.js');
  const { RATE, heard, few } = need('WaveRendering', './rendering.js');
  const { turnsPerSecond } = need('EngineLfo', './engine/lfo.js');
  const { RANGES } = need('EngineSong', './engine/song.js');

  const WHOLE = 1e-6; // turns from a whole number that still fit: what a fitted pace has left from rounding

  // How long one turn of the loop is, in seconds and beats, for what Render makes (rendering.js, jobsOf): the whole song from
  // its loop place, or from its start, or the pattern with the id `pattern`.
  function loopOf(song, pattern = null) {
    const order = pattern === null ? song.order : [pattern], ticksOf = (id) => patternTicks(song, patternOf(song, id));
    const all = order.reduce((sum, id) => sum + ticksOf(id), 0);
    const from = pattern === null && song.loopFrom !== null ? startOf(order, ticksOf, song.loopFrom) : 0;
    const ticks = all - from, perTick = samplesPerTick(song.tempo, RATE) / RATE;
    return { seconds: ticks * perTick, beats: (ticks * perTick * song.tempo) / 60 };
  }

  // (Less than one turn is never near a whole number: the slowest pace and the shortest loop leave it far above 0.)
  const fits = (turns) => Math.abs(turns - Math.round(turns)) <= WHOLE;

  // Whether a track's setting (its control's id, controls.js) has an automation curve in any pattern: then it is not always what is
  // set (code review 2026-12-08, note 2). Only tracks have curves.
  function curvesIn(song) {
    const all = new Set();
    for (const { automation = {} } of song.patterns) for (const [track, curves] of Object.entries(automation)) for (const id of Object.keys(curves)) all.add(track + ' ' + id);
    return (track, id) => track !== undefined && all.has(track + ' ' + id);
  }

  // An LFO that is heard: it moves something, and the vowel only when the formant is turned up. One whose depth has a curve can be.
  function lfoMoves(track, curved) {
    const { lfo, formant } = track.instrument;
    if (!lfo || lfo.restart || !(lfo.depth > 0 || curved(track.id, 'instrument.lfo.depth'))) return false;
    return lfo.moves.some((what) => what !== 'vowel' || (formant && formant.mix > 0));
  }
  const chorusOn = (effect, curved = () => false) => effect.type === 'chorus' && effect.on
    && ['mix', 'depth'].every((name) => effect.settings[name] > 0 || curved('effects.' + effect.id + '.' + name));

  // What does not fit a turn of `loop` ({ seconds, beats }): [{ name, kind ('lfo' or 'chorus'), track, strip, effect, turns, curved }],
  // where `track` is a track's id, `strip` a return's name or 'master', `effect` the Chorus's id, and `curved` whether its pace has a
  // curve, which Fit to loop cannot fit. Only what is heard: the tracks that mute and solo leave, the returns they send to, and
  // Master unless there is a sound per track (`each`).
  function misfits(song, loop, { each = false } = {}) {
    if (!(loop.seconds > 0)) return [];
    const out = [], tracks = heard(song), curved = curvesIn(song);
    const turnsOf = (perSecond) => perSecond * loop.seconds;
    const choruses = (effects, called, where) => {
      const on = (id) => curved(where.track, id);
      for (const effect of effects) {
        if (!chorusOn(effect, on)) continue;
        const turns = turnsOf(effect.settings.rate);
        if (!fits(turns)) out.push({ name: EFFECTS.chorus.name + ' on ' + called, kind: 'chorus', ...where, effect: effect.id, turns, curved: on('effects.' + effect.id + '.rate') });
      }
    };
    for (const track of tracks) {
      if (lfoMoves(track, curved)) {
        const { lfo } = track.instrument, turns = turnsOf(turnsPerSecond(lfo, song.tempo));
        if (!fits(turns)) out.push({ name: 'LFO on ' + track.name, kind: 'lfo', track: track.id, turns, curved: curved(track.id, 'instrument.lfo.' + (lfo.sync ? 'beats' : 'rate')) });
      }
      choruses(track.effects, track.name, { track: track.id });
    }
    for (const [name, called] of Object.entries(RETURNS)) {
      if (tracks.some((track) => track.sends[name] > 0) && !song.returns[name].mix.mute) choruses(song.returns[name].effects, called + ' return', { strip: name });
    }
    if (!each && !song.master.mix.mute) choruses(song.master.effects, 'Master', { strip: 'master' });
    return out;
  }

  // The whole number of turns nearest `turns` that `range` (of turns) allows, or null when none does.
  function wholeIn(turns, [low, high]) {
    const least = Math.max(1, Math.ceil(low - WHOLE)), most = Math.floor(high + WHOLE);
    return least > most ? null : Math.min(most, Math.max(least, Math.round(turns)));
  }

  // The pace a misfit gets: { from, to, unit } with `to` null when no pace in its range fits the loop (a loop too short for
  // the slowest, or too long for the fastest), or when its pace has a curve. An LFO in step with the song keeps its step and gets
  // other beats.
  function paceOf(song, loop, misfit) {
    const pace = paceIn(song, loop, misfit);
    return misfit.curved ? { ...pace, to: null } : pace;
  }
  function paceIn(song, loop, misfit) {
    if (misfit.kind === 'lfo') {
      const lfo = song.tracks.find((track) => track.id === misfit.track).instrument.lfo;
      if (lfo.sync) {
        const [low, high] = RANGES.lfo.beats, n = wholeIn(loop.beats / lfo.beats, [loop.beats / high, loop.beats / low]);
        return { from: lfo.beats, to: n === null ? null : loop.beats / n, unit: 'beats' };
      }
      const [low, high] = RANGES.lfo.rate, n = wholeIn(misfit.turns, [low * loop.seconds, high * loop.seconds]);
      return { from: lfo.rate, to: n === null ? null : n / loop.seconds, unit: 'Hz' };
    }
    const effect = effectsOf(song, misfit).find((one) => one.id === misfit.effect);
    const [low, high] = RANGES.chorus.rate, n = wholeIn(misfit.turns, [low * loop.seconds, high * loop.seconds]);
    return { from: effect.settings.rate, to: n === null ? null : n / loop.seconds, unit: 'Hz' };
  }

  const effectsOf = (song, { track, strip }) => (track !== undefined ? song.tracks.find((one) => one.id === track).effects : strip === 'master' ? song.master.effects : song.returns[strip].effects);

  // The song with each misfit at its pace (paceOf); one with no pace that fits is left as it is.
  function fitted(song, loop, list) {
    let out = song;
    for (const misfit of list) {
      const { to } = paceOf(out, loop, misfit);
      if (to === null) continue;
      if (misfit.kind === 'lfo') {
        out = { ...out, tracks: out.tracks.map((track) => {
          if (track.id !== misfit.track) return track;
          const { lfo } = track.instrument;
          return { ...track, instrument: { ...track.instrument, lfo: { ...lfo, [lfo.sync ? 'beats' : 'rate']: to } } };
        }) };
        continue;
      }
      const retune = (effects) => effects.map((effect) => (effect.id === misfit.effect ? { ...effect, settings: { ...effect.settings, rate: to } } : effect));
      if (misfit.track !== undefined) out = { ...out, tracks: out.tracks.map((track) => (track.id === misfit.track ? { ...track, effects: retune(track.effects) } : track)) };
      else if (misfit.strip === 'master') out = { ...out, master: { ...out.master, effects: retune(out.master.effects) } };
      else out = { ...out, returns: { ...out.returns, [misfit.strip]: { ...out.returns[misfit.strip], effects: retune(out.returns[misfit.strip].effects) } } };
    }
    return out;
  }

  const shown = (x) => String(Number(x.toPrecision(3)));
  const paceText = (value, unit) => shown(value) + (unit === 'Hz' ? ' Hz' : value === 1 ? ' beat' : ' beats');

  // What Render says of them: { short, whole }, or null when all fit. The short one names few, as Render's other parts do, so that
  // it leaves room for them (UX review 2026-12-08, M3).
  function noteOf(song, loop, list) {
    if (!list.length) return null;
    const names = list.map(({ name }) => name);
    const each = list.map((misfit) => {
      const { from, unit } = paceOf(song, loop, misfit);
      return misfit.name + ' (' + paceText(from, unit) + ', ' + shown(misfit.turns) + ' turns' + (misfit.curved ? ', and a curve on its pace' : '') + ')';
    });
    const long = shown(loop.seconds) + ' s';
    return {
      short: 'Can click at the loop\'s seam: ' + few(names, 'settings'),
      whole: 'These swing in their own time and do not go round a whole number of times in the loop (' + long + '), so the file can '
        + 'click where its end meets its start: ' + each.join(', ') + '. Fit to loop sets each to the nearest pace that does'
        + (list.some(({ curved }) => curved) ? ', but not one whose pace has a curve: that curve decides it' : ''),
    };
  }

  // What Fit to loop says it did, one part for each: LFO on Lead 0.7 -> 0.5 Hz.
  function fitText(song, loop, list) {
    return list.map((misfit) => {
      const { from, to, unit } = paceOf(song, loop, misfit);
      if (misfit.curved) return misfit.name + ' is left, as a curve sets its pace';
      return to === null ? misfit.name + ' cannot fit a loop of ' + shown(loop.seconds) + ' s' : misfit.name + ' ' + shown(from) + ' -> ' + paceText(to, unit);
    }).join(', ');
  }

  // What Loop from here adds when something can click where the whole song goes round, or ''.
  function roundText(song) {
    const list = misfits(song, loopOf(song));
    if (!list.length) return '';
    return list.map(({ name }) => name).join(', ') + (list.length === 1 ? ' does' : ' do') + ' not go round a whole number of times in the loop '
      + 'and can click where it goes round. Fit to loop is in Mix, under Render with Loop';
  }

  const api = { WHOLE, loopOf, misfits, paceOf, fitted, noteOf, fitText, roundText };
  root.WaveLoopFit = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
