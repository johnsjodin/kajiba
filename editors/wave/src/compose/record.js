// The computer's keyboard as a piano (typing.js), and recording what one plays.
/* global WaveApp, EngineScore, WaveSong, WaveTransport, WaveNotes, WaveTyping, WaveCompose, NumberBox */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, song, at, step, track, isKit, visit, tryChange, keepChange, playSong, stopSong, isPlaying, isLooping, heardFrame, perTick, heardTick, countingIn,
    noteOn, noteOff, releaseAll, setLoop } = App;

  // A recording that is going on: { pattern, track, kit (whether that is one), old (the notes that were there), down (the keys that are
  // held: which step of the keyboard to what it plays), last (the tick that was heard last), added, removed
  // (how many notes), said (what the status line says) }.
  let take = null;
  let starting = false;

  const metronome = $('btn-metronome');
  const quantum = () => ($('quantize').checked ? step() : 0);

  // Records into the chosen pattern, which goes round and round. When it already does, it starts at once.
  // Otherwise it starts from the bar the playhead is in.
  async function record() {
    if (take) {
      endTake();
      return;
    }
    if (starting || state.busy) return;
    starting = true;
    keepChange();
    const last = isLooping() ? heardTick() : null;
    if (last === null) {
      if (isPlaying()) stopSong();
      setLoop(true);
      const bar = song().beatsPerBar * EngineScore.PPQ;
      visit({ tick: Math.floor(at().tick / bar) * bar });
      const ok = await playSong({ countIn: $('count-in').checked ? bar : 0 });
      if (!ok) {
        starting = false;
        return;
      }
    }
    starting = false;
    take = { pattern: at().pattern, track: at().track, kit: isKit(), old: new Set(App.notes()), down: new Map(), last: last === null ? at().tick : last, added: 0, removed: 0, said: '' };
    take.ready = 'Recording. Press Record again (Ctrl+R) to stop.';
    sayTake(heardTick());
    App.updateUi();
  }

  // What goes on, for those who cannot hear it too: the beats that are left of the count-in, and that it records.
  function sayTake(tick) {
    const beats = Math.ceil(countingIn(tick) / EngineScore.PPQ - 1e-6);
    const text = beats > 0 ? 'Counting in: ' + beats : take.ready;
    if (text === take.said) return;
    take.said = text;
    setStatus(text);
  }

  const tryTake = ({ pattern, track }, fn) => tryChange('Record', (s) => WaveSong.setNotes(s, pattern, track, fn(WaveSong.notesOf(s, pattern, track))), { chosen: [] });

  function write(one, { key, tick, frame }) {
    const held = (heardFrame() - frame) / perTick();
    const length = WaveSong.patternTicks(song(), WaveSong.patternOf(song(), one.pattern));
    const note = { ...WaveTransport.recorded({ key, strength: WaveNotes.USUAL, from: tick, held, length, step: quantum() }), ...(isKit(one.track) ? { length: step() } : {}) };
    one.added++;
    tryTake(one, (list) => [...list, note]);
  }

  // Writes the keys that are held, and lets go of them first: each is written once, whatever that leads to.
  function writeHeld(one) {
    const held = [...one.down.values()];
    one.down.clear();
    for (const key of held) write(one, key);
  }

  // With Replace, the notes that were there before the recording go away as the playhead passes them, but
  // not what has been recorded since: it would be gone as soon as the pattern had gone round.
  function takeStep() {
    if (!take) return;
    const tick = heardTick();
    sayTake(tick);
    if (countingIn(tick)) return;
    if ($('record-how').value === 'replace') {
      const passed = (note) => take.old.has(note) && WaveTransport.passed(note.start, take.last, tick);
      const gone = WaveSong.notesOf(song(), take.pattern, take.track).filter(passed).length;
      if (gone) {
        take.removed += gone;
        tryTake(take, (list) => list.filter((note) => !passed(note)));
      }
    }
    take.last = tick;
  }

  // It plays from another place now, and nothing between there and where it was has been passed.
  function takeFrom(tick) {
    if (take) take.last = tick;
  }

  // Stops recording, but not playing. All of it is one undo step.
  function endTake() {
    if (!take) return;
    const ended = take;
    take = null; // nothing that happens from here on is part of it
    writeHeld(ended);
    keepChange();
    setStatus(WaveTransport.takenText(ended.added, ended.removed, (n) => WaveCompose.counted(n, ended.kit)));
    App.updateUi();
  }

  const isRecording = () => !!take;

  // The notes of the keys that are held, as long as they are so far: [{ key, start, length }].
  function growing() {
    if (!take || take.kit) return [];
    const length = App.length(), now = heardFrame();
    // As strong as the others that were recorded, so that they play the same layer (Kajiba's docs/wave-layers.md).
    return [...take.down.values()].map(({ key, tick, frame }) => WaveTransport.recorded({ key, strength: WaveNotes.USUAL, from: tick, held: (now - frame) / perTick(), length, step: quantum() }));
  }

  // ---------- the piano ----------

  function keyDown(code) {
    if (App.chopKey(WaveTyping.stepOf(code))) return;
    const place = WaveTyping.stepOf(code), key = isKit() ? WaveTyping.padFor(code, at().firstPad, WaveSong.padsOf(track()).length) : WaveTyping.keyFor(code, state.octave);
    if (key === null) return;
    const tick = take ? heardTick() : null;
    if (take && WaveTransport.isRecorded(-countingIn(tick), quantum())) take.down.set(place, { key, tick, frame: heardFrame() });
    noteOn(place, key, take ? WaveNotes.USUAL : App.handStrength()); // a note that is recorded is heard as strong as it is kept
  }

  function keyUp(code) {
    const place = WaveTyping.stepOf(code);
    noteOff(place);
    if (!take || !take.down.has(place)) return;
    const one = take.down.get(place);
    take.down.delete(place);
    write(take, one);
  }

  // Lets go of everything that is held, and records it.
  function releaseKeys() {
    releaseAll();
    if (take) writeHeld(take);
  }

  // A box one types in and a list keep the letters and the digits.
  const keepsLetters = (el) => NumberBox.is(el) || App.isText(el) || el instanceof HTMLSelectElement;

  window.addEventListener('keydown', (ev) => {
    if (state.mode === 'edit' || !state.piano || ev.ctrlKey || ev.altKey || ev.metaKey || WaveTyping.stepOf(ev.code) === null) return;
    if (keepsLetters(ev.target) || state.busy || document.querySelector('dialog[open]')) return;
    ev.preventDefault();
    if (!ev.repeat) keyDown(ev.code);
  });
  window.addEventListener('keyup', (ev) => { if (WaveTyping.stepOf(ev.code) !== null) keyUp(ev.code); });

  // The letters and digits are a piano only while one wants them to be: a voice that writes them would play too.
  const PIANO = 'wave:piano', piano = $('btn-piano');
  function setPiano(on) {
    releaseKeys();
    state.piano = on;
    piano.setAttribute('aria-pressed', String(on));
    App.showCompose(); // also the letters in Sound
  }
  try {
    if (localStorage.getItem(PIANO) === 'off') state.piano = false;
  } catch (err) {
    // It is on, as it is the first time.
  }
  piano.setAttribute('aria-pressed', String(state.piano));
  piano.addEventListener('click', () => {
    setPiano(!state.piano);
    try {
      localStorage.setItem(PIANO, state.piano ? 'on' : 'off');
    } catch (err) {
      // It is as it is until Wave is closed.
    }
  });

  $('btn-record').addEventListener('click', record);
  // Whenever the song plays in Compose, where its button is, but never in Sound and Mix, where nothing shows it is on, and
  // never in Render (review 2026-12-06, 2.7; UX review 2026-12-06-4, M3). A turn while it plays is heard from the next beat;
  // so is a change of mode (setMode).
  const metronomeOn = () => state.mode === 'compose' && metronome.getAttribute('aria-pressed') === 'true';
  metronome.addEventListener('click', () => {
    metronome.setAttribute('aria-pressed', String(metronome.getAttribute('aria-pressed') !== 'true'));
    App.live.clicks(metronomeOn());
  });

  Object.assign(App, { record, takeStep, takeFrom, endTake, isRecording, growing, releaseKeys, metronomeOn });
})();
