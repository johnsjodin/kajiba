// Edit: the tools in the panels and the menus.
/* global WaveApp, WavePoints, Len, DSP, Params, FX, Keys, NumberBox, WaveLoudness */
(function () {
  'use strict';

  const App = WaveApp;
  const {
    $, keys, state, setStatus, leaveMenu, len, range, setDoc, edit, editRange, zoomFit, playSound, preview,
    chooseSounds, loadMix, updateUi,
  } = App;

  const NEW_RATE = 44100; // a sound generated with no file open

  // ---------- length and pitch ----------

  // The seconds typed in Seconds, or null when Percent or the slider was used
  // last. Percent only shows them rounded, so Apply works from the seconds.
  // The rules are in len.js.
  let lenTyped = Len.none(0);

  function lengthBase() {
    const r = range();
    return (r.e - r.s) / state.doc.sr;
  }

  // from: which control was just used, or 'refresh' when the selection may have changed.
  function syncLengthInputs(from) {
    if (!state.doc) { $('len-seconds').value = ''; return; }
    const base = lengthBase();
    // A redraw with the same selection leaves the boxes alone: Seconds may be half typed.
    if (from === 'refresh' && !Len.stale(lenTyped, base)) return;
    lenTyped = from === 'seconds' ? Len.typed($('len-seconds').value, base)
      : from === 'refresh' ? Len.refresh(lenTyped, base)
        : Len.none(base);
    if (lenTyped.seconds !== null) {
      $('len-percent').value = Len.percentOf(lenTyped.seconds, base);
    } else if (from !== 'seconds') {
      if (from === 'slider') $('len-percent').value = $('len-slider').value;
      const pct = Number($('len-percent').value);
      if (pct > 0) $('len-seconds').value = Len.secondsOf(pct, base);
    }
    $('len-slider').value = $('len-percent').value;
  }

  $('len-percent').addEventListener('input', () => syncLengthInputs('percent'));
  $('len-seconds').addEventListener('input', () => syncLengthInputs('seconds'));
  $('len-slider').addEventListener('input', () => syncLengthInputs('slider'));

  // The factor Length is set to, or null when it cannot be one (and it says why).
  function lengthFactor() {
    const base = lengthBase();
    const factor = Len.factor(lenTyped, $('len-percent').value, base);
    if (Len.allowed(factor)) return factor;
    const limits = Len.range(base);
    setStatus(lenTyped.seconds !== null
      ? 'Length must be between ' + limits.min + ' and ' + limits.max + ' seconds here (10 to 1000 percent).'
      : 'Length must be between 10 and 1000 percent.', true);
    return null;
  }
  const lengthLabel = () => ($('len-keep-pitch').checked ? 'Change length (pitch kept)' : 'Change length (pitch follows)');

  // What Length and Pitch say when they are set to change nothing, as they are to begin with (UX review 2026-12-06-3, L4).
  const SAME_LENGTH = 'Set a length other than 100 percent first.';
  const SAME_PITCH = 'Set a pitch other than 0 semitones first.';

  $('btn-length').addEventListener('click', () => {
    const factor = lengthFactor();
    if (factor === 1) setStatus(SAME_LENGTH, true);
    if (factor === null || factor === 1) return;
    const { s, e } = range();
    if (refuseSize(Len.lengthAfter(len(), e - s, factor))) return;
    const label = lengthLabel();
    editRange(label, lengthOf(label, factor))
      .then((done) => { if (done) { $('len-percent').value = 100; syncLengthInputs('percent'); } });
  });
  $('btn-length-preview').addEventListener('click', () => {
    const factor = lengthFactor();
    if (factor === 1) setStatus(SAME_LENGTH, true);
    if (factor === null || factor === 1) return;
    const label = lengthLabel();
    preview(label, lengthOf('Preview: ' + label, factor), (span) => refuseSize(Len.lengthAfter(span, span, factor)));
  });

  // Length and Pitch take long (seconds for a minute of sound), so they are worked out on the Worker, with Cancel
  // (review 2026-12-06, 3.4: a minute of stereo stood the page still for up to 9 seconds). Each gives what editRange takes.
  function lengthOf(label, factor) {
    const keep = $('len-keep-pitch').checked, sr = state.doc.sr;
    return (seg) => (keep ? App.away(label, 'stretch', [seg, factor, sr]) : App.away(label, 'resample', [seg, Math.max(1, Math.round(seg[0].length * factor))]));
  }
  function pitchOf(label, semi) {
    const sr = state.doc.sr;
    return (seg) => App.away(label, 'pitchShift', [seg, semi, sr]);
  }

  $('pitch-slider').addEventListener('input', () => { $('pitch-semitones').value = $('pitch-slider').value; });
  $('pitch-semitones').addEventListener('input', () => { $('pitch-slider').value = $('pitch-semitones').value; });

  // The semitones Pitch is set to, or null when they cannot be or are 0 (and it says why).
  function pitchSteps() {
    const semi = Number($('pitch-semitones').value);
    if (semi === 0) setStatus(SAME_PITCH, true);
    else if (semi >= -24 && semi <= 24) return semi;
    else setStatus('Pitch must be between -24 and 24 semitones.', true);
    return null;
  }

  $('btn-pitch').addEventListener('click', () => {
    const semi = pitchSteps();
    if (!semi) return;
    const { s, e } = range();
    if (refuseSize(Len.pitchPeak(len(), e - s, semi))) return;
    editRange('Change pitch', pitchOf('Change pitch', semi))
      .then((done) => { if (done) { $('pitch-semitones').value = 0; $('pitch-slider').value = 0; } });
  });
  $('btn-pitch-preview').addEventListener('click', () => {
    const semi = pitchSteps();
    if (semi) preview('Change pitch', pitchOf('Preview: Change pitch', semi), (span) => refuseSize(Len.pitchPeak(span, span, semi)));
  });

  $('btn-reverse').addEventListener('click', () => editRange('Reverse', DSP.reverse, WavePoints.reversed));
  $('btn-fade-in').addEventListener('click', () => editRange('Fade in', (seg) => DSP.fade(seg, true)));
  $('btn-fade-out').addEventListener('click', () => editRange('Fade out', (seg) => DSP.fade(seg, false)));

  $('btn-gain').addEventListener('click', () => {
    const db = Number($('gain-db').value);
    if (!(db >= -48 && db <= 48)) { setStatus('Gain must be between -48 and 48 dB.', true); return; }
    if (!db) return;
    const gain = Params.gain(db);
    editRange(gain.label, (seg) => DSP.gain(seg, gain.factor))
      .then((done) => { if (done) { $('gain-db').value = 0; $('gain-slider').value = 0; } });
  });

  $('gain-slider').addEventListener('input', () => { $('gain-db').value = $('gain-slider').value; });
  $('gain-db').addEventListener('input', () => { $('gain-slider').value = $('gain-db').value; });

  // Normalize to the target beside it, in dB peak or in LUFS (loudness.js). Each unit keeps a target of its own in
  // the box: -1 dB peak, -23 LUFS at first.
  // Only a target Normalize can take is kept for a unit, so that what comes back is never wrong with no mark on it (UX
  // review 2026-12-06-4, L9).
  const normTargets = { peak: '-1', lufs: '-23' };
  const NORM_LOW = -60, NORM_HIGH = 0;
  let normUnit = $('norm-unit').value;
  $('norm-unit').addEventListener('change', () => {
    if (FX.inRange($('norm-target').value, NORM_LOW, NORM_HIGH) !== null) normTargets[normUnit] = $('norm-target').value;
    normUnit = $('norm-unit').value;
    $('norm-target').value = normTargets[normUnit];
    $('norm-target').removeAttribute('aria-invalid');
  });

  $('btn-normalize').addEventListener('click', () => {
    if (!state.doc) return;
    const unit = $('norm-unit').value;
    const target = field('norm-target', NORM_LOW, NORM_HIGH, 'Normalize to');
    if (target === null) return;
    const sr = state.doc.sr;
    editRange('Normalize to ' + target + (unit === 'lufs' ? ' LUFS' : ' dB peak'), (seg) => {
      const { factor, why } = WaveLoudness.normalizing(seg, sr, target, unit);
      if (why) throw new Error(why + '.');
      return DSP.gain(seg, factor);
    });
  });

  function deleteSelection() {
    if (!state.sel) return;
    const { s, e } = state.sel;
    edit('Delete', () => ({ chs: DSP.deleteRange(state.doc.chs, s, e), sel: null, cursor: s, moves: WavePoints.removed(s, e) }));
  }

  // ---------- copy, cut and paste ----------

  // What Copy and Cut took (state.clip: { chs, sr, name }), for any sound: Paste puts it in at the cursor or in place
  // of the selection, Paste as mix lays it on top as Mix in file does. A copy of the samples, so no sound is held by it.
  function copySelection() {
    if (!state.doc) return false;
    if (!state.sel) { setStatus('Select a part of the sound first, then copy it.', true); return false; }
    const { s, e } = state.sel;
    state.clip = { chs: DSP.crop(state.doc.chs, s, e), sr: state.doc.sr, name: state.name };
    setStatus('Copied ' + ((e - s) / state.doc.sr).toFixed(3) + ' s of ' + state.name + '. Ctrl+V puts it in.');
    updateUi();
    return true;
  }

  function cutSelection() {
    if (!state.sel || !copySelection()) return;
    const { s, e } = state.sel;
    edit('Cut', () => ({ chs: DSP.deleteRange(state.doc.chs, s, e), sel: null, cursor: s, moves: WavePoints.removed(s, e) }));
  }

  // How long the copied part is in the shown sound's rate (FX.conform makes it so), or null when there is none, said.
  function clipLength() {
    if (!state.doc) return null;
    if (!state.clip) { setStatus('Nothing has been copied yet: select a part of a sound and copy it (Ctrl+C).', true); return null; }
    return FX.mixedLength(0, 0, state.clip.chs[0].length, state.clip.sr, state.doc.sr);
  }

  function paste() {
    const n = clipLength();
    if (n === null) return;
    const { s, e } = state.sel || { s: state.cursor, e: state.cursor };
    if (refuseSize(len() - (e - s) + n)) return;
    const clip = state.clip;
    edit(state.sel ? 'Paste over the selection' : 'Paste', () => {
      const other = FX.conform(clip.chs, clip.sr, state.doc.chs.length, state.doc.sr);
      return { chs: DSP.replaceRange(state.doc.chs, s, e, other), sel: { s, e: s + n }, cursor: s, moves: [...WavePoints.removed(s, e), ...WavePoints.added(s, n)] };
    });
  }

  function pasteMix() {
    const n = clipLength();
    if (n === null) return;
    const level = field('mix-level', 1, 400, 'The level of Mix in file');
    if (level === null) return;
    const at = state.sel ? state.sel.s : state.cursor;
    if (refuseSize(FX.mixedLength(len(), at, state.clip.chs[0].length, state.clip.sr, state.doc.sr))) return;
    const clip = state.clip;
    edit('Paste as mix', () => {
      const other = FX.conform(clip.chs, clip.sr, state.doc.chs.length, state.doc.sr);
      return { chs: FX.mixIn(state.doc.chs, at, other, level / 100), sel: { s: at, e: at + n }, cursor: at };
    });
  }

  // Menu commands: the menu bar closes the Edit menu after them (as for the channels below).
  $('btn-cut').addEventListener('click', cutSelection);
  $('btn-copy').addEventListener('click', copySelection);
  $('btn-paste').addEventListener('click', paste);
  $('btn-paste-mix').addEventListener('click', pasteMix);

  $('btn-delete').addEventListener('click', deleteSelection);
  $('btn-crop').addEventListener('click', () => {
    if (!state.sel) return;
    const { s, e } = state.sel;
    edit('Keep selection', () => ({ chs: DSP.crop(state.doc.chs, s, e), sel: null, cursor: 0, moves: WavePoints.kept(s, e, 0, len()) })).then((done) => { if (done) zoomFit(); });
  });

  // ---------- silence, loop, channels ----------

  // Says so and gives true when a sound of this many samples (in the open
  // sound's channels) would be more than the app should hold in memory.
  function refuseSize(samples) {
    const big = FX.tooLarge(samples, state.doc ? state.doc.chs.length : 1);
    if (big) setStatus('That would make the sound too long to hold in memory.', true);
    return big;
  }

  // A number box read against its limits; says what is wrong and gives null when it is outside.
  function field(id, lo, hi, name) {
    const el = $(id);
    const v = FX.inRange(el.value, lo, hi);
    if (v === null) {
      // The status line is far from a box in the other panel, so the box itself
      // is marked and gets the focus.
      setStatus(name + ' must be between ' + lo + ' and ' + hi + '.', true);
      el.setAttribute('aria-invalid', 'true');
      el.focus();
    }
    return v;
  }

  // A box that was marked as wrong is unmarked as soon as it is changed.
  document.addEventListener('input', (ev) => {
    if (ev.target instanceof HTMLElement) ev.target.removeAttribute('aria-invalid');
  });

  // Enter in a number box applies the tool the box belongs to (data-apply on
  // the tool, the row or the menu names the button).
  window.addEventListener('keydown', (ev) => {
    const t = ev.target;
    if (Keys.action(keys(), ev) !== 'apply' || !NumberBox.is(t)) return;
    const host = t.closest('[data-apply]');
    const button = host && $(host.dataset.apply);
    if (!button || button.disabled) return;
    ev.preventDefault();
    button.click();
  });

  // Every tool is a group with its heading as its name, so that two boxes
  // called Mix or Seconds can be told apart by a screen reader.
  document.querySelectorAll('.tool').forEach((tool, i) => {
    const heading = tool.querySelector('h2');
    heading.id = 'tool-' + i;
    tool.setAttribute('role', 'group');
    tool.setAttribute('aria-labelledby', heading.id);
  });

  $('btn-trim').addEventListener('click', () => {
    const db = field('trim-db', -90, -6, 'The silence level');
    if (db === null) return;
    let bounds = null;
    editRange('Trim silence', (seg) => {
      bounds = FX.soundBounds(seg, db);
      const out = FX.trimSilence(seg, db);
      if (!out[0].length) throw new Error('nothing but silence here.');
      if (out[0].length === seg[0].length) throw new Error('no silence at the ends to trim.');
      return out;
    }, (s, e) => WavePoints.kept(s + bounds.s, s + bounds.e, s, e));
  });

  $('btn-insert-silence').addEventListener('click', () => {
    const seconds = field('silence-seconds', 0.01, FX.MAX_SECONDS, 'Seconds of silence');
    if (seconds === null) return;
    const at = state.sel ? state.sel.s : state.cursor;
    const n = Math.round(seconds * state.doc.sr);
    if (refuseSize(len() + n)) return;
    edit('Insert silence', () => ({ chs: FX.insertSilence(state.doc.chs, at, n), sel: { s: at, e: at + n }, cursor: at, moves: WavePoints.added(at, n) }));
  });

  $('btn-mute').addEventListener('click', () => { if (state.sel) editRange('Mute', FX.mute); });

  $('btn-seamless').addEventListener('click', () => {
    const seconds = field('loop-seconds', 0.01, 60, 'The crossfade');
    if (seconds === null) return;
    const r = range();
    const fade = Math.round(seconds * state.doc.sr);
    const most = FX.maxLoopFade(r.e - r.s);
    if (fade > most) {
      setStatus('The crossfade can be at most half the sound: ' + (most / state.doc.sr).toFixed(2) + ' seconds here.', true);
      return;
    }
    // Its end is blended into its start, and is gone.
    editRange('Seamless loop', (seg) => FX.seamlessLoop(seg, fade), (s, e, n) => WavePoints.removed(s + n, e));
  });

  // The channels are the whole file's, so these never work on the selection alone. They are menu commands: the menu bar
  // closes the menu after them and leaves the focus to leaveMenu (closing it here put the focus on the heading first).
  function channels(label, fn) {
    edit(label, () => ({ chs: fn(state.doc.chs) }));
  }

  $('btn-mono').addEventListener('click', () => channels('Make mono', FX.toMono));
  $('btn-stereo').addEventListener('click', () => channels('Make stereo', FX.toStereo));
  $('btn-swap').addEventListener('click', () => channels('Swap left and right', FX.swapChannels));

  // ---------- effects ----------

  // An effect with settings: read() gives { label, fn } from the boxes (or
  // null, having said what is wrong). fn works on a segment; when its result
  // is longer than the segment (a tail), the extra is laid over what follows.
  function effect(applyId, previewId, read) {
    $(applyId).addEventListener('click', () => {
      const fx = read();
      if (!fx) return;
      edit(fx.label, () => {
        const { s, e } = range();
        const seg = fx.fn(DSP.crop(state.doc.chs, s, e));
        return { chs: FX.spliceWithTail(state.doc.chs, s, e, seg) };
      });
    });
    $(previewId).addEventListener('click', () => {
      const fx = read();
      if (fx) preview(fx.label, fx.fn);
    });
  }

  effect('btn-filter', 'btn-filter-preview', () => {
    const sr = state.doc.sr;
    const top = FX.topFrequency(sr);
    const bass = $('filter-bass-on').checked ? field('filter-bass', 20, top, 'Cut bass below') : 0;
    if (bass === null) return null;
    const treble = $('filter-treble-on').checked ? field('filter-treble', 20, top, 'Cut treble above') : 0;
    if (treble === null) return null;
    const problem = FX.filterProblem(bass, treble);
    if (problem) { setStatus(problem, true); return null; }
    const p = Params.filter(bass, treble);
    return { label: p.label, fn: (seg) => FX.filterChain(seg, p.bass, p.treble, sr) };
  });

  effect('btn-crush', 'btn-crush-preview', () => {
    const sr = state.doc.sr;
    const bits = field('crush-bits', 1, 16, 'Bits');
    if (bits === null) return null;
    const rate = field('crush-rate', 500, 192000, 'The sample rate');
    if (rate === null) return null;
    const p = Params.crush(bits, rate, sr);
    return { label: p.label, fn: (seg) => FX.crush(seg, p.bits, p.ratio) };
  });

  effect('btn-echo', 'btn-echo-preview', () => {
    const seconds = field('echo-delay', 0.01, 5, 'The delay');
    if (seconds === null) return null;
    const feedback = field('echo-feedback', 0, 95, 'Feedback');
    if (feedback === null) return null;
    const mix = field('echo-mix', 1, 100, 'Mix'); // at 0 nothing would be heard, but an undo step made
    if (mix === null) return null;
    const p = Params.echo(seconds, feedback, mix, $('echo-tail').checked, state.doc.sr);
    return { label: p.label, fn: (seg) => FX.echo(seg, p.delay, p.feedback, p.mix, p.tail) };
  });

  effect('btn-room', 'btn-room-preview', () => {
    const sr = state.doc.sr;
    const decay = field('room-decay', 0.1, 10, 'The decay');
    if (decay === null) return null;
    const size = field('room-size', 50, 200, 'The size');
    if (size === null) return null;
    const mix = field('room-mix', 1, 100, 'Mix');
    if (mix === null) return null;
    const p = Params.room(decay, size, mix, $('room-tail').checked, sr);
    return { label: p.label, fn: (seg) => FX.reverb(seg, sr, p.opts) };
  });

  // ---------- mix in another file ----------

  $('btn-mix-choose').addEventListener('click', async () => {
    if (state.busy) return;
    try {
      const [file] = await chooseSounds('Choose a sound to mix in', false);
      if (file) await loadMix(file);
    } catch (err) {
      setStatus('Could not open the file: ' + err.message, true);
    }
  });

  $('btn-mix').addEventListener('click', () => {
    if (!state.mix) return;
    const level = field('mix-level', 1, 400, 'The level');
    if (level === null) return;
    const at = state.sel ? state.sel.s : state.cursor;
    const mix = state.mix;
    if (refuseSize(FX.mixedLength(len(), at, mix.chs[0].length, mix.sr, state.doc.sr))) return;
    edit('Mix in ' + mix.name, () => {
      const other = FX.conform(mix.chs, mix.sr, state.doc.chs.length, state.doc.sr);
      return { chs: FX.mixIn(state.doc.chs, at, other, level / 100) };
    });
  });

  // ---------- generator ----------

  // The sound the Generate menu describes, as one channel at the given rate, or null. `beside` is how many
  // samples it goes in with.
  function generated(sr, beside) {
    const noise = $('gen-wave').value === 'noise';
    const seconds = field('gen-seconds', 0.01, FX.MAX_SECONDS, 'Seconds');
    if (seconds === null) return null;
    if (refuseSize(beside + seconds * sr)) return null;
    const top = FX.topFrequency(sr);
    const freq = noise ? 440 : field('gen-freq', 20, top, 'From');
    if (freq === null) return null;
    const freqEnd = noise || $('gen-freq-end').value === '' ? freq : field('gen-freq-end', 20, top, 'To');
    if (freqEnd === null) return null;
    const level = field('gen-level', 1, 100, 'Level');
    if (level === null) return null;
    return FX.generate(sr, {
      wave: $('gen-wave').value, freq, freqEnd, seconds, level: level / 100, seed: Math.floor(Math.random() * 4294967296),
    });
  }

  const genLabel = () => $('gen-wave').selectedOptions[0].textContent + ($('gen-wave').value === 'noise' ? '' : ' wave');

  $('gen-wave').addEventListener('change', updateUi);

  $('btn-gen-preview').addEventListener('click', () => {
    if (state.busy) return;
    const sr = state.doc ? state.doc.sr : NEW_RATE;
    const sound = generated(sr, 0);
    if (!sound) return;
    try {
      playSound([sound], sr, state.doc ? (state.sel ? state.sel.s : state.cursor) : 0);
      setStatus('Preview: ' + genLabel() + ', ' + (sound.length / sr).toFixed(2) + ' s.');
    } catch (err) {
      setStatus('Preview failed: ' + err.message, true);
    }
  });

  // Done in the Generate menu: it is closed as any menu one is done with, so that Space plays what was made (UX review
  // 2026-12-06 (2), L2: the focus was left on the heading, and Space opened the menu again).
  const doneGenerating = () => { if ($('menu-generate').open) leaveMenu($('menu-generate')); };

  $('btn-generate-new').addEventListener('click', () => {
    if (state.busy) return;
    const sr = state.doc ? state.doc.sr : NEW_RATE;
    const sound = generated(sr, 0);
    if (!sound) return;
    doneGenerating();
    try {
      setDoc([sound], sr, 'generated.wav');
      setStatus('Made a new sound: ' + genLabel() + ', ' + (sound.length / sr).toFixed(2) + ' s.');
    } catch (err) {
      setStatus('Could not make the sound: ' + err.message, true);
    }
  });

  $('btn-generate').addEventListener('click', () => {
    if (state.busy || !state.doc) return;
    const sound = generated(state.doc.sr, len());
    if (!sound) return;
    doneGenerating();
    const at = state.sel ? state.sel.s : state.cursor;
    edit('Insert ' + genLabel(), () => {
      const segs = state.doc.chs.map(() => sound.slice());
      return { chs: DSP.replaceRange(state.doc.chs, at, at, segs), sel: { s: at, e: at + sound.length }, cursor: at, moves: WavePoints.added(at, sound.length) };
    });
  });

  Object.assign(App, { syncLengthInputs, deleteSelection, copySelection, cutSelection, paste, pasteMix, field });
})();
