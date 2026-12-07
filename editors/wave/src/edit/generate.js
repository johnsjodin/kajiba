// Edit: the Generate menu. Tone makes a beep, a sweep or noise from its boxes; Game sound makes a sound for a game at
// random, as sfxr does (src/sfxr.js; Kajiba's docs/wave-sfxr.md). Either way, Preview plays what New sound and Insert at
// cursor put in: what was heard is what is kept.
/* global WaveApp, WaveSfxr, WavePoints, DSP, FX */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, leaveMenu, len, setDoc, edit, playSound, arrows, field, refuseSize } = App;

  const NEW_RATE = 44100; // a tone made with no file open
  const newSeed = () => Math.floor(Math.random() * 4294967296);
  const TONE_BOXES = ['gen-wave', 'gen-seconds', 'gen-freq', 'gen-freq-end', 'gen-level'];
  const SORT_BUTTONS = WaveSfxr.SORTS.map(([sort]) => 'gen-' + sort);

  // What the menu makes now: 'tone' or 'game'. Only in the page, as the boxes are.
  let kind = 'tone';
  // The tone's noise: the same until one of its boxes is changed, so that Preview and New sound give the same hiss.
  let toneSeed = newSeed();
  // The game sound made last, { sort, settings, samples }, or null. Only in the page.
  let game = null;

  const seconds = (samples, sr) => (samples.length / sr).toFixed(2) + ' s';

  // ---------- tone ----------

  // The tone the boxes describe, as one channel at the given rate, or null. `beside` is how many samples it goes in with.
  function tone(sr, beside) {
    const noise = $('gen-wave').value === 'noise';
    const length = field('gen-seconds', 0.01, FX.MAX_SECONDS, 'Seconds');
    if (length === null) return null;
    if (refuseSize(beside + length * sr)) return null;
    const top = FX.topFrequency(sr);
    const freq = noise ? 440 : field('gen-freq', 20, top, 'From');
    if (freq === null) return null;
    const freqEnd = noise || $('gen-freq-end').value === '' ? freq : field('gen-freq-end', 20, top, 'To');
    if (freqEnd === null) return null;
    const level = field('gen-level', 1, 100, 'Level');
    if (level === null) return null;
    return FX.generate(sr, { wave: $('gen-wave').value, freq, freqEnd, seconds: length, level: level / 100, seed: toneSeed });
  }

  const toneName = () => $('gen-wave').selectedOptions[0].textContent + ($('gen-wave').value === 'noise' ? '' : ' wave');

  for (const id of TONE_BOXES) $(id).addEventListener('input', () => { toneSeed = newSeed(); });
  $('gen-wave').addEventListener('change', () => { toneSeed = newSeed(); App.updateUi(); });

  // ---------- game sound ----------

  const gameName = () => WaveSfxr.nameOf(game.sort);

  // Makes a game sound of a sort, or a little else than the last one (Mutate), and plays it at once (John, 2026-12-06:
  // "Ja, spela direkt").
  function makeGame(sort) {
    if (state.busy) return;
    const mutated = sort === 'mutate';
    if (mutated && !game) return;
    const settings = mutated ? WaveSfxr.mutate(game.settings, newSeed()) : WaveSfxr.make(sort, newSeed());
    const samples = WaveSfxr.render(settings);
    if (WaveSfxr.isSilent(samples)) {
      setStatus('That made no sound at all. Try again.', true);
      return;
    }
    game = { sort: mutated ? game.sort : sort, settings, samples };
    App.updateUi();
    try {
      playSound([samples], WaveSfxr.RATE, state.doc ? (state.sel ? state.sel.s : state.cursor) : 0);
      setStatus(gameName() + (mutated ? ', a little changed' : '') + ': ' + seconds(samples, WaveSfxr.RATE) + '. Preview plays it again, New sound keeps it.');
    } catch (err) {
      setStatus('Could not play it: ' + err.message, true);
    }
  }

  for (const [sort] of WaveSfxr.SORTS) $('gen-' + sort).addEventListener('click', () => makeGame(sort));
  $('gen-mutate').addEventListener('click', () => makeGame('mutate'));

  // The arrows go between the nine as they stand, three to a row: Left and Right to the one before or after, Up and Down to the
  // one above or below, Home and End to the first and the last. One that is grey (Mutate before a sound) is passed over. They
  // only move the focus; Enter makes the sound (UX review 2026-12-07, M1).
  const COLUMNS = 3;
  const GRID_STEPS = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS };
  $('gen-game-part').addEventListener('keydown', (ev) => {
    const all = [...$('gen-game-part').querySelectorAll('button')], here = all.indexOf(ev.target), step = GRID_STEPS[ev.key];
    if (here < 0 || ev.ctrlKey || ev.altKey || ev.shiftKey || ev.metaKey || (!step && ev.key !== 'Home' && ev.key !== 'End')) return;
    ev.preventDefault();
    ev.stopPropagation();
    const usable = all.filter((button) => !button.disabled), at = usable.indexOf(ev.target);
    const to = ev.key === 'Home' ? usable[0] : ev.key === 'End' ? usable[usable.length - 1] : Math.abs(step) === 1 ? usable[at + step] : all[here + step];
    if (to && !to.disabled) to.focus();
  });

  // ---------- Tone or Game sound ----------

  function showKind(now) {
    kind = now;
    App.press($('gen-tone'), now === 'tone');
    App.press($('gen-game'), now === 'game');
    $('gen-tone-part').hidden = now !== 'tone';
    $('gen-game-part').hidden = now !== 'game';
    // Alt+G goes to the menu's first control, as in every menu: here the choice, on the one that is pressed.
    $('menu-generate').dataset.focus = 'gen-' + now;
    App.updateUi();
  }

  $('gen-tone').addEventListener('click', () => showKind('tone'));
  $('gen-game').addEventListener('click', () => showKind('game'));
  arrows($('gen-kind'), 'button');

  // ---------- Preview, New sound, Insert at cursor ----------

  // What the menu would put in, as channels at a rate, with its name, or null. `sr` is the rate a tone is made at.
  function made(sr, beside) {
    if (kind === 'game') return game && { chs: [game.samples], sr: WaveSfxr.RATE, name: gameName(), file: game.sort + '.wav' };
    const sound = tone(sr, beside);
    return sound && { chs: [sound], sr, name: toneName(), file: 'generated.wav' };
  }

  $('btn-gen-preview').addEventListener('click', () => {
    if (state.busy) return;
    const sound = made(state.doc ? state.doc.sr : NEW_RATE, 0);
    if (!sound) return;
    try {
      playSound(sound.chs, sound.sr, state.doc ? (state.sel ? state.sel.s : state.cursor) : 0);
      setStatus('Preview: ' + sound.name + ', ' + seconds(sound.chs[0], sound.sr) + '.');
    } catch (err) {
      setStatus('Preview failed: ' + err.message, true);
    }
  });

  // Done in the Generate menu: it is closed as any menu one is done with, so that Space plays what was made (UX review
  // 2026-12-06 (2), L2: the focus was left on the heading, and Space opened the menu again).
  const doneGenerating = () => { if ($('menu-generate').open) leaveMenu($('menu-generate')); };

  $('btn-generate-new').addEventListener('click', () => {
    if (state.busy) return;
    const sound = made(state.doc ? state.doc.sr : NEW_RATE, 0);
    if (!sound) return;
    doneGenerating();
    try {
      setDoc(sound.chs.map((ch) => ch.slice()), sound.sr, sound.file);
      setStatus('Made a new sound: ' + sound.name + ', ' + seconds(sound.chs[0], sound.sr) + '.');
    } catch (err) {
      setStatus('Could not make the sound: ' + err.message, true);
    }
  });

  $('btn-generate').addEventListener('click', () => {
    if (state.busy || !state.doc) return;
    const sound = made(state.doc.sr, len());
    if (!sound) return;
    // A game sound is made at the model's rate, and goes in at the shown sound's, in all its channels. Refused before anything
    // is made at that rate, as Wave's rule is.
    if (refuseSize(len() + FX.conformedLength(sound.chs[0].length, sound.sr, state.doc.sr))) return;
    const [one] = FX.conform(sound.chs, sound.sr, 1, state.doc.sr);
    doneGenerating();
    const at = state.sel ? state.sel.s : state.cursor;
    edit('Insert ' + sound.name, () => {
      const segs = state.doc.chs.map(() => one.slice());
      return { chs: DSP.replaceRange(state.doc.chs, at, at, segs), sel: { s: at, e: at + one.length }, cursor: at, moves: WavePoints.added(at, one.length) };
    });
  });

  // The menu's buttons as they can be used now: Preview, New sound and Mutate need a game sound in Game sound.
  function syncGenerate(set, has) {
    const ready = kind === 'tone' || !!game;
    set('btn-gen-preview', ready);
    set('btn-generate-new', ready);
    set('btn-generate', has && ready);
    set('gen-mutate', !!game);
    for (const id of SORT_BUTTONS) set(id, true);
    const noise = $('gen-wave').value === 'noise';
    $('gen-freq').disabled = noise;
    $('gen-freq-end').disabled = noise;
  }

  Object.assign(App, { syncGenerate });
})();
