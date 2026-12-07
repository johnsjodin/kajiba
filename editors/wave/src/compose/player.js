// Playing the song, and notes by hand, with the live engine (engine/host.js). The engine has the song and
// plays its notes by itself: this only tells it what has changed, and shows where one hears that it is
// (transport.js).
/* global WaveApp, EngineHost, WaveParts, WaveSong, WaveTransport, WaveSounds, WaveCompose, WaveNotes */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, song, at, track } = App;

  const DELAY = 'wave:extra-delay'; // ms, for headphones the browser knows too little about; no part of a song

  // What plays: { whole (the song, not one pattern), order, lengths, loop, from, first, report }. It is there
  // from the click, and has an order once the engine has started. `report` is the engine's last word.
  let now = null;
  let sent = null; // the song the engine has
  let engine = null; // and which one that is: a new one has none
  const held = new Map(); // notes played by hand: id to { track, key }

  const live = new EngineHost.Live({ onAt, onError, onWarning: (message) => setStatus(message, true) });
  App.onListen((gain) => live.setVolume(gain));

  // Tells the engine what has changed in the song. Its notes are sent only while they are played.
  function sendSong() {
    if (!live.node) return true;
    sendSounds();
    if (engine !== live.node) {
      engine = live.node;
      sent = null;
    }
    const next = song(), what = WaveSong.changes(sent, next);
    if (what.sound && !live.setSong(next)) return false;
    sent = next;
    if (!now || !now.order) return true;
    if (what.shape) again(); // what it was playing may not be there any more
    else if (what.played) return live.setScore(next, now.order);
    return true;
  }

  // Gives the engine the recorded sounds the song plays, as they are now. Gives a promise that it has them.
  const sendSounds = () => live.setSounds(WaveParts.played(song(), state.work.sounds));

  // Starts from where one is (transport.js says what plays), with the metronome as its button is in Compose (record.js).
  function begin(given = {}) {
    const plan = WaveTransport.planOf(song(), at(), state.loop), { order, loop, from } = plan;
    const options = { ...given, clicks: App.metronomeOn() };
    now = { ...plan, options, report: null, first: from - (options.countIn || 0) };
    if (!live.setScore(song(), order)) {
      now = null;
      return false;
    }
    early = options.countIn || 0;
    App.takeFrom(from);
    live.play(from, loop, options);
    return true;
  }

  // The same from where one is now, without counting in again.
  const again = () => begin();

  // Starts playing, once the engine is there. `options` are the engine's (the count-in).
  async function playSong(options = {}) {
    const mine = { order: null };
    now = mine;
    showPlaying();
    try {
      await live.open();
    } catch (err) {
      if (now !== mine) return false;
      stopSong();
      if (err.name !== 'AbortError') setStatus('The sound engine could not start: ' + err.message, true);
      return false;
    }
    if (now !== mine) return false; // stopped, or started again, while it waited
    const ready = sendSong();
    await sendSounds();
    if (now !== mine) return false;
    let ok = false;
    try {
      ok = ready && begin(options);
    } catch (err) {
      setStatus('The song could not be played: ' + err.message, true);
    }
    if (!ok) stopSong();
    else if (!following) requestAnimationFrame(follow);
    showPlaying();
    return ok;
  }

  // Lets all notes go. What is ringing rings out. A song that has come to its end (`ended`) has stopped by itself, and
  // its last notes are played to their ends, as in Render: then nothing is let go.
  function stopSong(ended = false) {
    App.endTake();
    if (!now) return;
    if (now.order) moveAlong();
    now = null;
    if (!ended) {
      live.stop();
      releaseAll();
    }
    showPlaying();
    App.showCompose();
  }

  // Stops, and silences what is ringing too.
  function silence() {
    App.quietChop();
    stopSong();
    releaseAll();
    live.silence();
  }

  // In Edit there may be no song, and then nothing that plays it.
  const canPlay = () => state.mode !== 'edit' || WaveSounds.hasSong(state.work);
  function toggleSong() {
    if (state.busy) return;
    if (now) stopSong();
    else if (canPlay()) playSong();
  }
  // From the start of the pattern, or of the song, also when it plays already.
  function playStart() {
    if (state.busy || !canPlay()) return;
    const whole = !state.loop && song().order.length > 0;
    if (now) App.visit(whole ? { place: 0, tick: 0 } : { tick: 0 });
    else {
      App.visit(whole ? { place: 0, tick: 0 } : { tick: 0 });
      playSong();
    }
  }

  const isPlaying = () => !!now;
  // Whether the chosen pattern is going round and round, so that it can be recorded into at once.
  const isLooping = () => !!now && !now.whole && !!now.loop; // (a song that goes round from a place is not one pattern)

  // Where one is has been changed by hand, from `before`: what plays goes there too.
  function playFrom(before) {
    if (!now || !now.order) return;
    const here = at();
    if (here.pattern === before.pattern && here.place === before.place && here.tick === before.tick) return;
    if (here.pattern !== before.pattern || here.place !== before.place) state.work.at = WaveCompose.settle(song(), here, { tick: 0 });
    again();
  }

  // ---------- where it is ----------

  const extraDelay = () => {
    try {
      return Math.min(500, Math.max(0, Number(localStorage.getItem(DELAY)) || 0));
    } catch (err) {
      return 0;
    }
  };

  function setExtraDelay(ms) {
    try {
      localStorage.setItem(DELAY, String(ms));
    } catch (err) {
      setStatus('The extra delay could not be saved: ' + err.message, true);
    }
  }

  // The sample, and the tick of what plays, that one hears right now. Before the engine's first word it
  // is where it starts.
  const heardFrame = () => (live.context ? WaveTransport.heardFrame(live.context.currentTime, live.latency, extraDelay() / 1000, EngineHost.RATE) : 0);
  const perTick = () => WaveTransport.samplesPerTick(song().tempo, EngineHost.RATE);
  function heardTick() {
    if (!now || !now.order) return null;
    return WaveTransport.heardTick(now.first, now.report, heardFrame(), perTick(), now.loop);
  }

  // How far before its start it is, in ticks, while it counts in. 0 when it does not.
  function countingIn(tick) {
    return now && now.order && tick < now.from && !(now.report && now.report.round) ? now.from - tick : 0;
  }

  // The playhead goes along, and in the song the pattern that is shown. In the count-in it comes from above.
  let early = 0, following = false;
  function follow() {
    following = !!now && !!now.order;
    if (!following) return;
    moveAlong();
    requestAnimationFrame(follow);
  }

  function moveAlong() {
    const tick = heardTick(), here = at();
    early = countingIn(tick);
    const place = WaveTransport.placeOf(now.order, (id) => now.lengths.get(id), early ? now.from : tick);
    const next = now.whole ? { place: place.place, tick: place.tick } : { tick: place.tick };
    if (WaveCompose.settle(song(), here, next).pattern !== here.pattern) App.finish(false);
    state.work.at = WaveCompose.settle(song(), at(), next);
    if (state.work.at.pattern !== here.pattern || state.work.at.place !== here.place) {
      App.showCompose();
    } else {
      App.drawCompose();
    }
  }

  // The tick at the playhead, which in the count-in is before where it starts.
  const shownTick = () => at().tick - (now ? early : 0);

  function onAt(report) {
    App.showLevel(report.peaks);
    App.showLevels(report);
    if (!now || !now.order) return;
    now.report = report;
    App.takeStep();
    if (!report.playing) stopSong(true);
  }

  function onError(message) {
    stopSong();
    releaseAll();
    setStatus(message, true);
  }

  // ---------- notes by hand ----------

  // Plays a note on the chosen track until noteOff is given the same id.
  async function noteOn(id, key, strength) {
    noteOff(id);
    const mine = { track: at().track, key };
    held.set(id, mine);
    App.drawCompose();
    if (!live.node) {
      try {
        await live.open();
      } catch (err) {
        if (held.get(id) === mine) held.delete(id);
        setStatus('The sound engine could not start: ' + err.message, true);
        return;
      }
      if (held.get(id) !== mine) return;
    }
    if (!sendSong()) return;
    if (WaveSong.trackOf(song(), mine.track).kind !== 'synth') await sendSounds();
    if (held.get(id) !== mine) return; // it has come up, or something has let go of it
    live.noteOn(mine.track, id, key, strength);
  }

  function noteOff(id) {
    const one = held.get(id);
    if (!one) return;
    held.delete(id);
    live.noteOff(one.track, id);
    App.drawCompose();
  }

  function releaseAll() { for (const id of [...held.keys()]) noteOff(id); }

  // How strong a note played by hand (on `key`) is: in Sound as strong as the chosen layer of a sampler, or of the chosen drum, plays
  // (parts.js), so that one hears the layer one sees, and elsewhere, and on the other drums, as a note that is drawn.
  function handStrength(key) {
    if (state.mode !== 'sound') return WaveNotes.USUAL;
    if (!App.isKit()) return WaveParts.strengthIn(track(), at().layer, WaveNotes.USUAL);
    return key === at().key ? WaveParts.strengthIn(track(), at().layer, WaveNotes.USUAL, App.pad().id) : WaveNotes.USUAL;
  }

  // Plays a key for a moment.
  const TAP = 900, TAP_MS = 200; // its id, between those of the keys and the mouse's
  let tapped = 0;
  function tapKey(key) {
    noteOn(TAP, key, handStrength(key));
    clearTimeout(tapped);
    tapped = setTimeout(() => noteOff(TAP), TAP_MS);
  }

  // The keys that are held on the chosen track.
  const heldKeys = () => [...held.values()].filter((one) => one.track === track().id).map((one) => one.key);

  // ---------- buttons ----------

  function showPlaying() {
    const button = $('btn-song-play');
    button.textContent = now ? 'Stop song' : 'Play song';
    button.classList.toggle('ic-play', !now);
    button.classList.toggle('ic-stop', !!now);
  }

  function setLoop(on) {
    state.loop = on;
    $('btn-song-loop').setAttribute('aria-pressed', String(on));
    if (now && now.order) again();
  }

  $('btn-song-play').addEventListener('click', toggleSong);
  $('btn-song-loop').addEventListener('click', () => {
    App.endTake();
    setLoop(!state.loop);
  });

  // The engine takes a while to start, and may only after a click or a key. So it starts with the first one
  // outside Edit. What goes wrong is said when it is needed.
  let woken = false;
  function wake() {
    if (woken || state.mode === 'edit') return;
    woken = true;
    live.open().then(sendSong, () => {});
  }
  window.addEventListener('pointerdown', wake, true);
  window.addEventListener('keydown', wake, true);

  // The keyup of a key that is down when another window takes over never comes.
  window.addEventListener('blur', () => App.releaseKeys());

  Object.assign(App, {
    live, sendSong, sendSounds, playSong, stopSong, silence, canPlay, toggleSong, playStart, isPlaying, isLooping, playFrom, extraDelay, setExtraDelay, heardFrame, perTick,
    heardTick, countingIn, shownTick, noteOn, noteOff, handStrength, tapKey, releaseAll, heldKeys, setLoop,
  });
})();
