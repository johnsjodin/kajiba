/* global DSP, FX, WAV, History, Sel, Len, Clock, View, Play, Mp3, Params, Keys, WaveKeys, WaveProject, KajibaProject, lamejs */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const canvas = $('wave');
  const g = canvas.getContext('2d');
  const wrap = $('wave-wrap');
  const scrollEl = $('scroll');
  const spacerEl = $('scroll-spacer');

  const RULER = 22;
  const BLOCK = 256;
  const EDGE_PX = 6;
  const UNDO_LIMIT = 50;
  // Sound that only undo steps still hold stays within this; past it the oldest
  // steps are let go. Ten minutes of stereo at 48 kHz is 230 MB.
  const UNDO_BYTES = 512 * 1024 * 1024;
  const PREVIEW_SECONDS = 15;
  const MENUS = ['menu-file', 'menu-generate', 'menu-channels', 'menu-split'];
  const EDITOR = 'wave'; // Wave's folder in a project is audio/ (main/projects.js)
  const kajiba = window.kajiba; // the main process: files, projects, FFmpeg (main/preload.js)
  const NEW_RATE = 44100; // a sound generated with no file open
  const KEYS = WaveKeys.WAVE_KEYS;

  const state = {
    doc: null,        // { sr, chs: Float32Array[] }
    name: 'audio',
    sel: null,        // { s, e } in samples, s < e
    head: 'e',        // the end of the selection that moves with Shift (see sel.js)
    cursor: 0,
    view: { start: 0, spp: 1 }, // left edge sample, samples per CSS pixel
    history: History.create(UNDO_LIMIT), // steps are snapshot()s (see history.js)
    playing: null,
    busy: false,
    mix: null,        // the sound chosen in Mix in file: { chs, sr, name }
    pieces: null,     // what Find pieces found: { doc, list: [{ s, e }], scope }
    // Where the open sound came from: { path, entry } (path: a file the main
    // process lets the page read, entry: its fingerprint in a project), or null
    // for a generated sound. Save project copies it in.
    source: null,
    savedDoc: null,   // the doc last opened, saved or exported (see WaveProject.unsaved)
    ffmpeg: false,    // whether kajiba.media can turn files into WAV
  };

  const unsaved = () => WaveProject.unsaved(state.doc, state.savedDoc);
  const pause = () => new Promise((r) => setTimeout(r, 20)); // lets the status line be painted first
  const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());
  const project = () => KajibaProject.current();

  // The pieces found, as long as the sound they were found in is still the one open.
  const pieces = () => (state.pieces && state.pieces.doc === state.doc ? state.pieces.list : null);

  let audioCtx = null;
  let audioBuffer = null;
  const peakCache = new WeakMap();

  const len = () => (state.doc ? state.doc.chs[0].length : 0);
  const width = () => canvas.clientWidth || 1;

  function getCtx() {
    if (!audioCtx) audioCtx = new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  // ---------- status and readouts ----------

  function setStatus(text, isError) {
    $('status').textContent = text;
    $('status').classList.toggle('error', !!isError);
  }

  const fmtTime = (samples) => Clock.format(samples, state.doc.sr);

  const range = () => Sel.range(state.sel, len());

  function updateUi() {
    const has = !!state.doc;
    const sel = !!state.sel;
    const lock = state.busy;
    const set = (id, on) => { $(id).disabled = !on || lock; };
    set('btn-undo', state.history.undo.length > 0);
    set('btn-redo', state.history.redo.length > 0);
    for (const id of ['btn-export-wav', 'btn-export-mp3', 'btn-to-start', 'btn-zoom-fit', 'btn-length',
      'btn-pitch', 'btn-reverse', 'btn-gain', 'btn-normalize', 'btn-trim', 'btn-insert-silence', 'btn-seamless',
      'btn-filter', 'btn-filter-preview', 'btn-crush', 'btn-crush-preview', 'btn-echo', 'btn-echo-preview',
      'btn-room', 'btn-room-preview', 'btn-split-find']) set(id, has);
    set('btn-play', has || !!state.playing); // a generated sound can be previewed, and stopped, with no file open
    for (const id of ['btn-generate', 'btn-gen-preview', 'btn-mix-choose']) set(id, true);
    set('btn-mix', has && !!state.mix);
    $('mix-name').textContent = state.mix ? state.mix.name : 'No file chosen';
    $('mix-name').title = state.mix ? state.mix.name : '';
    const noise = $('gen-wave').value === 'noise';
    $('gen-freq').disabled = noise;
    $('gen-freq-end').disabled = noise;
    const found = pieces();
    set('btn-split-save', !!found && found.length > 0);
    $('split-info').textContent = !found ? 'Find the pieces first. Each one is saved as a WAV file of its own.'
      : !found.length ? 'No sound found in ' + state.pieces.scope + ' at these settings.'
        : found.length + (found.length === 1 ? ' piece' : ' pieces') + ' found in ' + state.pieces.scope + ', marked in the sound.';
    for (const id of ['btn-delete', 'btn-crop', 'btn-fade-in', 'btn-fade-out', 'btn-zoom-sel', 'btn-mute']) set(id, has && sel);
    // What the channel buttons can do follows the sound that is open.
    const nch = has ? state.doc.chs.length : 0;
    set('btn-mono', nch > 1);
    set('btn-stereo', nch === 1);
    set('btn-swap', nch === 2);
    $('export-selection').disabled = !sel;
    if (!sel) $('export-selection').checked = false;
    $('btn-open').disabled = lock;
    $('btn-open-project').disabled = lock;
    set('btn-save', has);
    set('btn-save-as', has);
    const current = project();
    $('project-name').textContent = current || 'No project';
    $('project-name').title = current ? 'The project that Save project writes to: ' + current : 'No project yet: Save project asks which one';
    $('project-name').classList.toggle('none', !current);
    $('btn-play').textContent = state.playing ? 'Stop' : 'Play';
    $('drop-hint').hidden = has;
    $('file-name').textContent = has ? state.name : 'No file loaded';
    $('file-name').title = has ? state.name : '';
    $('scope').textContent = 'Applies to: ' + (sel ? 'selection' : 'whole file');
    canvas.setAttribute('aria-valuemax', String(len()));
    canvas.setAttribute('aria-valuenow', String(sel ? state.sel.s : state.cursor));
    canvas.setAttribute('aria-valuetext', !has ? 'No file loaded'
      : sel ? 'Selection ' + fmtTime(state.sel.s) + ' to ' + fmtTime(state.sel.e) : 'Cursor at ' + fmtTime(state.cursor));

    if (has) {
      const d = state.doc;
      $('ro-cursor').textContent = fmtTime(state.cursor);
      $('ro-selection').textContent = sel
        ? fmtTime(state.sel.s) + ' to ' + fmtTime(state.sel.e) + ' (' + ((state.sel.e - state.sel.s) / d.sr).toFixed(3) + ' s)'
        : 'none';
      $('ro-length').textContent = fmtTime(len());
      $('ro-format').textContent = d.sr + ' Hz, ' + (d.chs.length === 1 ? 'mono' : d.chs.length === 2 ? 'stereo' : d.chs.length + ' ch');
    } else {
      for (const id of ['ro-cursor', 'ro-selection', 'ro-length', 'ro-format']) $(id).textContent = '-';
    }
    syncLengthInputs('refresh');
  }

  // ---------- view ----------

  // The rules are in view.js; this puts the view it gives in place.
  function setView(view) {
    state.view = view;
    syncScrollbar();
  }

  // Scrolls the view so that a sample is in it.
  function reveal(sample) {
    const next = View.reveal(state.view, sample, len(), width());
    if (next !== state.view) setView(next);
  }

  const clampView = () => setView(View.clamp(state.view, len(), width()));

  function zoomFit() {
    setView(View.fit(len(), width()));
    draw();
  }

  function zoomTo(s, e) {
    setView(View.around(s, e, len(), width()));
    draw();
  }

  // + and -: dir 1 zooms in, -1 out, around the cursor or the moving end of the selection.
  function zoomStep(dir) {
    setView(View.zoomStep(state.view, dir, Sel.moving(place()), len(), width()));
    draw();
  }

  let syncingScroll = false;
  function syncScrollbar() {
    const bar = View.scrollbar(state.view, len(), width());
    spacerEl.style.width = bar.content + 'px';
    syncingScroll = true;
    scrollEl.scrollLeft = bar.left;
    requestAnimationFrame(() => { syncingScroll = false; });
  }

  scrollEl.addEventListener('scroll', () => {
    if (syncingScroll || !state.doc) return;
    const next = View.fromScroll(state.view, scrollEl.scrollLeft, scrollEl.scrollWidth - scrollEl.clientWidth, len(), width());
    if (!next) return;
    state.view = next;
    draw();
  });

  const sampleToX = (s) => View.xOf(state.view, s);
  const xToSample = (x) => View.sampleAt(state.view, x, len());

  // ---------- drawing ----------

  function peaksFor(ch) {
    let p = peakCache.get(ch);
    if (!p) {
      const nb = Math.ceil(ch.length / BLOCK);
      const lo = new Float32Array(nb);
      const hi = new Float32Array(nb);
      for (let b = 0; b < nb; b++) {
        let mn = Infinity;
        let mx = -Infinity;
        const end = Math.min(ch.length, (b + 1) * BLOCK);
        for (let i = b * BLOCK; i < end; i++) {
          const v = ch[i];
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
        lo[b] = mn;
        hi[b] = mx;
      }
      p = { lo, hi };
      peakCache.set(ch, p);
    }
    return p;
  }

  function resizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (state.doc) clampView();
    draw();
  }

  function css(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function drawRuler(W) {
    g.fillStyle = css('--panel');
    g.fillRect(0, 0, W, RULER);
    g.fillStyle = css('--muted');
    g.strokeStyle = css('--border');
    g.font = '11px system-ui, sans-serif';
    g.textBaseline = 'middle';
    for (const { x, text } of View.ruler(state.view, state.doc.sr, W).marks) {
      g.beginPath();
      g.moveTo(Math.round(x) + 0.5, RULER - 6);
      g.lineTo(Math.round(x) + 0.5, RULER);
      g.stroke();
      g.fillText(text, x + 4, RULER / 2);
    }
  }

  function drawChannel(ch, top, h, W) {
    const { start, spp } = state.view;
    const mid = top + h / 2;
    const amp = h / 2 - 3;
    g.strokeStyle = css('--border');
    g.beginPath();
    g.moveTo(0, Math.round(mid) + 0.5);
    g.lineTo(W, Math.round(mid) + 0.5);
    g.stroke();

    g.strokeStyle = css('--wave');
    g.fillStyle = css('--wave');
    const n = ch.length;

    if (spp < 1) {
      // Zoomed in past one sample per pixel: draw a line through the samples.
      const i0 = Math.max(0, Math.floor(start) - 1);
      const i1 = Math.min(n - 1, Math.ceil(start + W * spp) + 1);
      g.beginPath();
      for (let i = i0; i <= i1; i++) {
        const x = (i - start) / spp;
        const y = mid - ch[i] * amp;
        if (i === i0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
      if (spp < 0.2) {
        for (let i = i0; i <= i1; i++) g.fillRect((i - start) / spp - 1.5, mid - ch[i] * amp - 1.5, 3, 3);
      }
      return;
    }

    const pk = spp >= BLOCK ? peaksFor(ch) : null;
    for (let x = 0; x < W; x++) {
      const s0 = Math.floor(start + x * spp);
      const s1 = Math.min(n, Math.max(s0 + 1, Math.floor(start + (x + 1) * spp)));
      if (s0 >= n) break;
      let mn = Infinity;
      let mx = -Infinity;
      if (pk) {
        const b1 = Math.min(pk.lo.length, Math.ceil(s1 / BLOCK));
        for (let b = Math.floor(s0 / BLOCK); b < b1; b++) {
          if (pk.lo[b] < mn) mn = pk.lo[b];
          if (pk.hi[b] > mx) mx = pk.hi[b];
        }
      } else {
        for (let i = Math.max(0, s0); i < s1; i++) {
          const v = ch[i];
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
      }
      if (mn > mx) continue;
      const y0 = mid - mx * amp;
      const y1 = mid - mn * amp;
      g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
    }
  }

  function vline(x, color, H) {
    g.strokeStyle = color;
    g.beginPath();
    g.moveTo(Math.round(x) + 0.5, 0);
    g.lineTo(Math.round(x) + 0.5, H);
    g.stroke();
  }

  function playheadSample() {
    const p = state.playing;
    return p ? Play.position(p, audioCtx.currentTime - p.t0, state.doc.sr, len()) : null;
  }

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    if (!state.doc) return;

    drawRuler(W);
    if (state.sel) {
      const x0 = Math.max(0, sampleToX(state.sel.s));
      const x1 = Math.min(W, sampleToX(state.sel.e));
      if (x1 > x0) {
        g.fillStyle = css('--selection');
        g.fillRect(x0, RULER, x1 - x0, H - RULER);
      }
    }
    const chs = state.doc.chs;
    const h = (H - RULER) / chs.length;
    chs.forEach((ch, c) => drawChannel(ch, RULER + c * h, h, W));
    if (state.sel) {
      vline(sampleToX(state.sel.s), css('--accent'), H);
      vline(sampleToX(state.sel.e), css('--accent'), H);
    } else {
      vline(sampleToX(state.cursor), css('--cursor'), H);
    }
    // The pieces Find pieces found: a bar under the ruler over each one.
    const found = pieces();
    if (found) {
      g.fillStyle = css('--cursor');
      for (const p of found) {
        const x0 = Math.max(0, sampleToX(p.s));
        const x1 = Math.min(W, sampleToX(p.e));
        if (x1 > x0) g.fillRect(x0, RULER, Math.max(2, x1 - x0), 4);
      }
    }
    const ph = playheadSample();
    if (ph !== null) vline(sampleToX(ph), css('--playhead'), H);
  }

  // ---------- playback ----------

  function getAudioBuffer() {
    if (!audioBuffer) {
      const d = state.doc;
      audioBuffer = getCtx().createBuffer(d.chs.length, Math.max(1, len()), d.sr);
      d.chs.forEach((ch, c) => audioBuffer.copyToChannel(ch, c));
    }
    return audioBuffer;
  }

  function stop() {
    const p = state.playing;
    if (!p) return;
    state.playing = null;
    p.src.onended = null;
    try { p.src.stop(); } catch (e) { /* already stopped */ }
    updateUi();
    draw();
  }

  function play() {
    stop();
    if (!state.doc || !len()) return;
    const ctx = getCtx();
    const src = ctx.createBufferSource();
    src.buffer = getAudioBuffer();
    const p = Play.plan(state.sel, state.cursor, len(), state.doc.sr, $('loop').checked);
    if (p.loop) {
      src.loop = true;
      src.loopStart = p.loopStart;
      src.loopEnd = p.loopEnd;
      src.start(0, p.offset);
    } else {
      src.start(0, p.offset, p.duration);
    }
    started(src, { from: p.from, loop: p.loop, ls: p.ls, le: p.le });
  }

  // Marks src as what is playing and keeps the playhead moving while it does.
  function started(src, where) {
    const ctx = getCtx();
    src.connect(ctx.destination);
    src.onended = () => { if (state.playing && state.playing.src === src) stop(); };
    state.playing = Object.assign({ src, t0: ctx.currentTime }, where);
    updateUi();
    const tick = () => {
      if (!state.playing || state.playing.src !== src) return;
      draw();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // Plays channels that are not the open sound; the playhead runs from sample `from`.
  function playSound(chs, sr, from) {
    stop();
    if (!chs.length || !chs[0].length) throw new Error('nothing to play.');
    const ctx = getCtx();
    const buffer = ctx.createBuffer(chs.length, chs[0].length, sr);
    chs.forEach((ch, c) => buffer.copyToChannel(ch, c));
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.start(0);
    started(src, { from, loop: false });
  }

  // Plays what an effect would make of the selection (or the whole file)
  // without changing the sound: at most the first PREVIEW_SECONDS of it.
  async function preview(label, fn) {
    if (!state.doc || state.busy || !len()) return;
    stop();
    const sr = state.doc.sr;
    const r = range();
    const part = Play.previewPart(r.s, r.e, sr, PREVIEW_SECONDS);
    setStatus('Preview: ' + label + '...');
    await new Promise((done) => setTimeout(done, 20));
    try {
      playSound(fn(DSP.crop(state.doc.chs, part.s, part.e)), sr, part.s);
      setStatus('Preview: ' + label + (part.cut ? ' (the first ' + PREVIEW_SECONDS + ' seconds)' : '') + '. Nothing is changed until you apply.');
    } catch (err) {
      setStatus('Preview failed: ' + err.message, true);
    }
  }

  // ---------- document and history ----------

  function snapshot() {
    return { doc: state.doc, name: state.name, sel: state.sel, cursor: state.cursor, source: state.source };
  }

  function restore(snap) {
    stop();
    const otherFile = snap.name !== state.name;
    state.doc = snap.doc;
    state.name = snap.name;
    state.source = snap.source;
    state.sel = snap.sel;
    state.cursor = snap.cursor;
    state.head = 'e';
    audioBuffer = null;
    if (otherFile) zoomFit();
    else clampView();
    updateUi();
    draw();
  }

  // Opens a new sound. The one that was open, with its edits, becomes an undo
  // step, so a file opened or dropped by mistake costs one Ctrl+Z.
  // Lets go of the oldest undo steps while the sound only they hold passes
  // UNDO_BYTES. Run after a change, once the new sound is in place.
  function keepUndoInBudget() {
    state.history = History.fit(state.history, (steps) => DSP.heldBytes(steps.map((step) => step.doc.chs), state.doc.chs), UNDO_BYTES);
  }

  // `source` is where it came from (state.source); `opened` says it is a file or
  // a project as it is on disk, which counts as saved (a generated sound does not).
  function setDoc(chs, sr, name, { source = null, opened = false } = {}) {
    stop();
    const hadWork = unsaved();
    state.history = state.doc ? History.push(state.history, snapshot()) : History.create(UNDO_LIMIT);
    state.doc = { sr, chs };
    keepUndoInBudget();
    if (opened) state.savedDoc = WaveProject.markAfterOpen(hadWork, state.doc, state.savedDoc);
    state.name = name;
    state.source = source;
    state.sel = null;
    state.head = 'e';
    state.cursor = 0;
    audioBuffer = null;
    zoomFit();
    updateUi();
  }

  // Run an edit. fn returns { chs, sel?, cursor? }; heavy work gets a repaint first.
  // Resolves to true when the edit was made, false when it was refused or failed.
  async function edit(label, fn) {
    if (!state.doc || state.busy) return false;
    stop();
    // The buttons are disabled while it runs, which drops the keyboard focus.
    const focused = document.activeElement;
    let done = false;
    state.busy = true;
    updateUi();
    setStatus(label + '...');
    await new Promise((r) => setTimeout(r, 20));
    try {
      const before = snapshot();
      // A view that shows the whole sound keeps showing all of it when the
      // sound gets longer (an echo ringing out would otherwise end up out of view).
      const showsAll = View.showsAll(state.view, len(), width());
      const t = performance.now();
      const res = fn();
      if (!res.chs[0].length) throw new Error('That would leave an empty file.');
      state.history = History.push(state.history, before);
      state.doc = { sr: state.doc.sr, chs: res.chs };
      keepUndoInBudget();
      Object.assign(state, Sel.afterEdit(place(), res, len()));
      audioBuffer = null;
      setView(View.afterChange(state.view, showsAll, len(), width()));
      setStatus(label + ' done (' + Math.round(performance.now() - t) + ' ms)');
      done = true;
    } catch (err) {
      setStatus(label + ' failed: ' + err.message, true);
    }
    state.busy = false;
    updateUi();
    draw();
    if (focused && focused !== document.body && document.activeElement === document.body && !focused.disabled) focused.focus();
    return done;
  }

  // Apply fn to the selection (or the whole file) and keep the result selected.
  function editRange(label, fn) {
    return edit(label, () => {
      const { s, e } = range();
      const seg = fn(DSP.crop(state.doc.chs, s, e));
      const chs = DSP.replaceRange(state.doc.chs, s, e, seg);
      return { chs, sel: state.sel ? { s, e: s + seg[0].length } : null };
    });
  }

  function step(move, label) {
    if (state.busy) return;
    const moved = move(state.history, snapshot());
    if (!moved) return;
    state.history = moved.history;
    restore(moved.step);
    setStatus(label);
  }

  const undo = () => step(History.back, 'Undo');
  const redo = () => step(History.forward, 'Redo');

  // ---------- loading ----------

  // The bytes of a file (ArrayBuffer or Uint8Array) as { chs, sr }, through the browser engine.
  async function decode(bytes) {
    const buf = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    // Decode at the file's own rate when we can read it; otherwise the device rate.
    const rate = WAV.wavSampleRate(buf) || getCtx().sampleRate;
    let decoded;
    try {
      decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(buf.slice(0));
    } catch (e) {
      decoded = await getCtx().decodeAudioData(buf.slice(0));
    }
    const chs = [];
    for (let c = 0; c < decoded.numberOfChannels; c++) chs.push(decoded.getChannelData(c).slice());
    return { chs, sr: decoded.sampleRate };
  }

  // The sound in a file, { path, name, data }, as { chs, sr }: through the
  // browser engine or FFmpeg, in the order project.js gives. `data` (the bytes)
  // may be missing; it is read when the browser engine needs it. Throws a
  // sentence that says why, and whether FFmpeg was there.
  async function soundOf(file) {
    let last = null;
    for (const way of WaveProject.steps(file.name, state.ffmpeg)) {
      try {
        let sound;
        if (way === 'ffmpeg') {
          setStatus('Taking the sound out of ' + file.name + ' with FFmpeg...');
          sound = await decode(await kajiba.media.toWav(file.path).catch(async (err) => {
            // FFmpeg's last line for a file with no sound is "Error opening output
            // files": ask ffprobe what the file has before saying why.
            const info = await kajiba.media.probe(file.path).catch(() => null);
            throw info && !info.audio ? new Error('there is no sound in it.') : err;
          }));
        } else {
          sound = await decode(file.data || await kajiba.files.read(file.path));
        }
        if (!sound.chs.length || !sound.chs[0].length) throw new Error('there is no sound in it.');
        return sound;
      } catch (err) {
        last = err;
      }
    }
    throw new Error(WaveProject.openError(last && last.message, state.ffmpeg));
  }

  // Opens a sound file, { path, name, data }, in place of the one that is open.
  async function loadFile(file) {
    if (state.busy) {
      setStatus('Busy with the job before. Open ' + file.name + ' again when it is done.', true);
      return;
    }
    state.busy = true;
    updateUi();
    setStatus('Loading ' + file.name + '...');
    try {
      const { chs, sr } = await soundOf(file);
      const previous = state.doc ? state.name : null;
      setDoc(chs, sr, file.name, { source: file.path ? { path: file.path, entry: null } : null, opened: true });
      setStatus('Loaded ' + file.name + (previous ? '. Ctrl+Z brings back ' + previous + '.' : ''));
    } catch (err) {
      setStatus('Could not read ' + file.name + ': ' + err.message, true);
    } finally {
      state.busy = false;
      updateUi();
    }
  }

  // Asks for a sound file in the main process's dialog: { path, name, data }, or null.
  async function chooseSound(title) {
    const [file] = await kajiba.files.open({ title, filters: WaveProject.filters(state.ffmpeg) });
    return file || null;
  }

  async function openFile() {
    if (state.busy) return;
    closeMenus();
    try {
      const file = await chooseSound('Open a sound, or the sound of a video');
      if (file) await loadFile(file);
    } catch (err) {
      setStatus('Could not open the file: ' + err.message, true);
    }
  }

  // The sound that Mix in file lays on top of the open one.
  function setMix(chs, sr, name) {
    state.mix = { chs, sr, name };
    updateUi();
  }

  async function loadMix(file) {
    if (state.busy) return;
    state.busy = true;
    updateUi();
    setStatus('Loading ' + file.name + '...');
    try {
      const { chs, sr } = await soundOf(file);
      setMix(chs, sr, file.name);
      setStatus('Chose ' + file.name + ' (' + (chs[0].length / sr).toFixed(2) + ' s) to mix in.');
    } catch (err) {
      setStatus('Could not read ' + file.name + ': ' + err.message, true);
    } finally {
      state.busy = false;
      updateUi();
    }
  }

  // ---------- projects ----------

  // Asks, in a box in the page (no window of the system's), whether the Wave
  // sound in project `name` may be replaced. Resolves to true for Replace;
  // Cancel and Escape give false. The page is busy meanwhile. (As in Cut.)
  function askReplace(name) {
    state.busy = true;
    updateUi();
    return new Promise((resolve) => {
      const el = (tag, props) => Object.assign(document.createElement(tag), props);
      const replace = el('button', { type: 'button', id: 'btn-replace-yes', className: 'primary', textContent: 'Replace', title: 'Save this sound in ' + name + ' in place of the one there' });
      const cancel = el('button', { type: 'button', id: 'btn-replace-no', textContent: 'Cancel', title: 'Save nothing: both sounds stay as they are (Escape)' });
      const box = el('dialog', { className: 'kajiba-dialog', id: 'replace-box' });
      const buttons = el('div', { className: 'kajiba-dialog-buttons' });
      buttons.style.gap = '8px';
      buttons.append(cancel, replace);
      box.append(el('h2', { textContent: 'Replace the Wave sound in ' + name + '?' }),
        el('p', { textContent: name + ' already has a sound from Wave. Saving puts this one in its place; the source sounds and exports in its audio folder stay.' }), buttons);
      const done = (yes) => {
        box.close();
        box.remove();
        state.busy = false;
        updateUi();
        resolve(yes);
      };
      replace.addEventListener('click', () => done(true));
      cancel.addEventListener('click', () => done(false));
      box.addEventListener('cancel', (ev) => { ev.preventDefault(); done(false); });
      document.body.append(box);
      box.showModal();
      cancel.focus();
    });
  }

  // Saves the work in a project (design: "Projektmappen"): the source copied in
  // once per content, the edited sound written as the project's own WAV
  // (replaced at each save), and project.json with both fingerprints. `as`
  // asks for the project even when there is one.
  async function saveProject(as) {
    if (!state.doc || state.busy) return;
    closeMenus();
    let name = as ? null : project();
    if (!name) {
      name = await KajibaProject.choose({ title: as ? 'Save as which project?' : 'Save to which project?' });
      // A Wave sound already in the project picked is replaced only on a yes.
      const listed = name ? await kajiba.projects.list().catch(() => []) : [];
      if (!name || (WaveProject.asksBeforeReplace(name, project(), listed) && !(await askReplace(name)))) {
        setStatus('Save project cancelled');
        return;
      }
    }
    const doc = state.doc;
    const shown = state.name;
    const source = state.source;
    state.busy = true;
    updateUi();
    setStatus('Saving the project ' + name + '...');
    await pause();
    try {
      const P = kajiba.projects;
      const folder = await P.folder(name, EDITOR);
      // What the project held before: its files are known by fingerprint, and its WAV is replaced.
      let before = null;
      try {
        before = WaveProject.read(await P.load(name, EDITOR));
      } catch (err) {
        before = null; // none yet, or one that cannot be read: this save replaces it
      }
      // A source that cannot be copied (moved or removed since it was opened)
      // does not stop the save: the edited sound is what the project opens.
      // A source with no file (missing when its project was opened) keeps its
      // fingerprint in that project only: in another one it would name a file that is not there.
      let entry = source && !source.path && name === project() ? source.entry : null;
      let notCopied = source && !source.path && source.entry && !entry
        ? ' The source sound ' + source.entry.name + ' is missing, so the project has only the edited sound.' : '';
      if (source && source.path) {
        const known = [before && before.source, before && before.edit, entry].filter(Boolean);
        try {
          entry = await P.copyIn(name, EDITOR, source.path, known);
        } catch (err) {
          entry = null;
          notCopied = ' The source sound could not be copied in (' + err.message + '), so the project has only the edited sound.';
        }
      }
      const editName = WaveProject.editName(WaveProject.stem(shown), before && before.edit.name,
        await kajiba.files.list(folder), entry ? [entry.name] : []);
      const bytes = new Uint8Array(WAV.encodeWav(doc.chs, doc.sr));
      await P.writeFile(name, EDITOR, editName, bytes);
      const edit = { name: editName, size: bytes.length, sha256: WaveProject.hex(await crypto.subtle.digest('SHA-256', bytes)) };
      await P.save(name, EDITOR, WaveProject.record({ name: shown, sampleRate: doc.sr, channels: doc.chs.length, samples: doc.chs[0].length, source: entry, edit }));
      KajibaProject.setCurrent(name);
      state.savedDoc = doc;
      // From now on the source is the copy in the project, which stays where it is.
      if (entry && source.path && state.source === source) state.source = { path: WaveProject.join(folder, entry.name), entry };
      setStatus('Saved the project ' + name + ': ' + editName + (entry && entry.copied ? ', and ' + entry.name + ' copied in' : '') + '.' + notCopied, !!notCopied);
    } catch (err) {
      setStatus('Save project failed: ' + err.message, true);
    } finally {
      state.busy = false;
      updateUi();
    }
  }

  // Opens the sound saved in a project, `name`, or asks which. A project with
  // no Wave part yet becomes the one Save project writes to.
  async function openProject(name) {
    if (state.busy) return;
    closeMenus();
    if (!name) {
      name = await KajibaProject.choose({ title: 'Open which project?', allowNew: false });
      if (!name) { setStatus('Open project cancelled'); return; }
    }
    state.busy = true;
    updateUi();
    setStatus('Opening the project ' + name + '...');
    let opened = null;
    try {
      const P = kajiba.projects;
      const raw = await P.load(name, EDITOR);
      if (!raw) {
        KajibaProject.setCurrent(name);
        setStatus('The project ' + name + ' has no sound from Wave yet. Save project saves the sound there.');
        return;
      }
      const saved = WaveProject.read(raw);
      const files = [saved.edit].concat(saved.source ? [saved.source] : []);
      const folder = await P.folder(name, EDITOR);
      const plan = WaveProject.plan(saved, await P.check(name, EDITOR, files), await kajiba.files.list(folder));
      const problems = plan.problems.length ? ': ' + plan.problems.join('; ') + '.' : '.';
      if (!plan.open) throw new Error(plan.problems.join('; ') + '.');
      const file = plan.open === 'edit' ? saved.edit : saved.source;
      const sound = await soundOf({ path: WaveProject.join(folder, file.name), name: file.name, data: await P.readFile(name, EDITOR, file.name) });
      opened = { sound, saved, folder, problems, bad: plan.problems.length > 0, sourceThere: plan.sourceThere };
    } catch (err) {
      setStatus('Could not open the project ' + name + ': ' + err.message, true);
      return;
    } finally {
      state.busy = false;
      updateUi();
    }
    const { sound, saved, folder } = opened;
    KajibaProject.setCurrent(name);
    // A source that is missing keeps its fingerprint (the next save says so again) but has no file to copy.
    setDoc(sound.chs, sound.sr, saved.name, {
      source: saved.source ? { path: opened.sourceThere ? WaveProject.join(folder, saved.source.name) : null, entry: saved.source } : null,
      opened: true,
    });
    setStatus('Opened the project ' + name + opened.problems, opened.bad);
  }

  // ---------- export ----------

  // The rules (channels, rate, frames) are in mp3.js; lamejs does the encoding.
  const encodeMp3 = (chs, sr, kbps) => new Blob(Mp3.encode(chs, sr, kbps, lamejs.Mp3Encoder), { type: 'audio/mpeg' });

  // The file an export writes, without the save dialog.
  function build(kind) {
    const d = state.doc;
    const chs = $('export-selection').checked && state.sel ? DSP.crop(d.chs, state.sel.s, state.sel.e) : d.chs;
    return kind === 'wav'
      ? new Blob([WAV.encodeWav(chs, d.sr)], { type: 'audio/wav' })
      : encodeMp3(chs, d.sr, Number($('mp3-bitrate').value));
  }

  // Exports into the project's audio folder with no dialog (never over a file:
  // a taken name gets a number), or with no project where the save dialog says.
  // An export of the whole sound counts as saved; one of the selection does not.
  async function exportAs(kind) {
    if (!state.doc || state.busy) return;
    closeMenus();
    const fileName = WaveProject.stem(state.name) + '-edit.' + kind;
    const where = project();
    const doc = state.doc;
    const whole = !($('export-selection').checked && state.sel);
    state.busy = true;
    updateUi();
    try {
      setStatus('Encoding ' + kind.toUpperCase() + '...');
      await pause();
      const bytes = await bytesOf(build(kind));
      let written;
      if (where) {
        written = (await kajiba.projects.export(where, EDITOR, fileName, bytes)) + ' in the project ' + where;
      } else {
        written = await kajiba.files.saveAs({
          title: 'Export ' + kind.toUpperCase(),
          suggestedName: fileName,
          filters: [{ name: kind === 'wav' ? 'WAV audio' : 'MP3 audio', extensions: [kind] }],
          data: bytes,
        });
        if (!written) { setStatus('Export cancelled'); return; }
      }
      if (whole) state.savedDoc = doc;
      setStatus('Exported ' + written + ' (' + Math.round(bytes.length / 1024) + ' kB)');
    } catch (err) {
      setStatus('Export failed: ' + err.message, true);
    } finally {
      state.busy = false;
      updateUi();
    }
  }

  // ---------- mouse on the waveform ----------

  let drag = null; // { anchor, moved, x0 }

  // Where the cursor and the selection are, in the shape sel.js works on.
  const place = () => ({ sel: state.sel, head: state.head, cursor: state.cursor });

  // Selects from an anchor to a sample (a mouse drag); nothing selected when they meet.
  function selectBetween(anchor, to) {
    Object.assign(state, Sel.between(anchor, to));
  }

  // Shows a place worked out by sel.js, with the end that moved in view.
  function goTo(next) {
    Object.assign(state, next);
    reveal(Sel.moving(next));
    updateUi();
    draw();
  }

  const selectTo = (sample) => goTo(Sel.extendTo(place(), sample, len()));
  const moveCursor = (sample) => goTo(Sel.cursorTo(sample, len()));

  function edgeAt(x) {
    if (!state.sel) return null;
    if (Math.abs(x - sampleToX(state.sel.s)) <= EDGE_PX) return 's';
    if (Math.abs(x - sampleToX(state.sel.e)) <= EDGE_PX) return 'e';
    return null;
  }

  const localX = (ev) => ev.clientX - canvas.getBoundingClientRect().left;

  canvas.addEventListener('pointerdown', (ev) => {
    if (!state.doc || ev.button !== 0) return;
    // A mouse click takes the focus from a field, so the keys go to the sound
    // again, but does not put it on the waveform: only Tab shows its focus ring.
    ev.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    const x = localX(ev);
    const edge = edgeAt(x);
    // Dragging an edge keeps the opposite edge as the anchor.
    const extend = ev.shiftKey && !edge; // Shift + click: from the anchor to here, no drag needed
    const anchor = edge === 's' ? state.sel.e : edge === 'e' ? state.sel.s : extend ? Sel.anchor(place()) : xToSample(x);
    drag = { anchor, moved: !!edge || extend, x0: x };
    canvas.setPointerCapture(ev.pointerId);
    if (extend) {
      selectBetween(anchor, xToSample(x));
      updateUi();
      draw();
    }
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!state.doc) return;
    const x = localX(ev);
    if (!drag) {
      canvas.style.cursor = edgeAt(x) ? 'ew-resize' : 'crosshair';
      return;
    }
    if (!drag.moved && Math.abs(x - drag.x0) < 3) return;
    drag.moved = true;
    selectBetween(drag.anchor, xToSample(x));
    updateUi();
    draw();
  });

  // A drag the system took away (a dialog, Alt+Tab) ends where it was, so the
  // next hover does not go on selecting.
  const dropDrag = () => { drag = null; };
  canvas.addEventListener('pointercancel', dropDrag);
  // (After a pointerup the capture is let go too, but drag is already null then.)
  canvas.addEventListener('lostpointercapture', dropDrag);

  canvas.addEventListener('pointerup', (ev) => {
    if (!drag) return;
    const wasClick = !drag.moved;
    drag = null;
    if (wasClick) {
      state.sel = null;
      state.cursor = xToSample(localX(ev));
      const wasPlaying = !!state.playing;
      updateUi();
      draw();
      if (wasPlaying) play();
    } else if (state.sel) {
      state.cursor = state.sel.s;
      updateUi();
    }
  });

  canvas.addEventListener('dblclick', () => {
    if (!state.doc) return;
    selectBetween(0, len());
    updateUi();
    draw();
  });

  canvas.addEventListener('wheel', (ev) => {
    if (!state.doc) return;
    ev.preventDefault();
    const sideways = ev.shiftKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY);
    setView(sideways ? View.pan(state.view, ev.deltaX || ev.deltaY, len(), width())
      : View.wheelZoom(state.view, localX(ev), ev.deltaY, len(), width()));
    draw();
  }, { passive: false });

  // ---------- opening and drag and drop ----------

  $('btn-open').addEventListener('click', openFile);
  $('btn-save').addEventListener('click', () => saveProject(false));
  $('btn-save-as').addEventListener('click', () => saveProject(true));
  $('btn-open-project').addEventListener('click', () => openProject(null));

  window.addEventListener('dragover', (ev) => { ev.preventDefault(); wrap.classList.add('dragover'); });
  window.addEventListener('dragleave', () => wrap.classList.remove('dragover'));
  // A dropped file is opened by its path (the main process lets the page read
  // it), so Save project can copy it in.
  window.addEventListener('drop', async (ev) => {
    ev.preventDefault();
    wrap.classList.remove('dragover');
    const f = ev.dataTransfer.files[0];
    if (!f) return;
    const where = await kajiba.files.dropped(f);
    if (!where) { setStatus(f.name + ' is not a sound or a video, so Wave cannot open it.', true); return; }
    loadFile({ path: where, name: f.name, data: null });
  });

  // ---------- tool buttons ----------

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

  $('btn-length').addEventListener('click', () => {
    const base = lengthBase();
    const factor = Len.factor(lenTyped, $('len-percent').value, base);
    if (!Len.allowed(factor)) {
      const limits = Len.range(base);
      setStatus(lenTyped.seconds !== null
        ? 'Length must be between ' + limits.min + ' and ' + limits.max + ' seconds here (10 to 1000 percent).'
        : 'Length must be between 10 and 1000 percent.', true);
      return;
    }
    if (factor === 1) return;
    const { s, e } = range();
    if (refuseSize(Len.lengthAfter(len(), e - s, factor))) return;
    const keep = $('len-keep-pitch').checked;
    const sr = state.doc.sr;
    editRange(keep ? 'Change length (pitch kept)' : 'Change length (pitch follows)', (seg) => (
      keep ? DSP.stretch(seg, factor, sr) : DSP.resample(seg, Math.max(1, Math.round(seg[0].length * factor)))
    )).then((done) => { if (done) { $('len-percent').value = 100; syncLengthInputs('percent'); } });
  });

  $('pitch-slider').addEventListener('input', () => { $('pitch-semitones').value = $('pitch-slider').value; });
  $('pitch-semitones').addEventListener('input', () => { $('pitch-slider').value = $('pitch-semitones').value; });

  // Cursor back to the very start, selection cleared, view scrolled there.
  function toStart() {
    if (!state.doc) return;
    const wasPlaying = !!state.playing;
    stop();
    state.sel = null;
    state.cursor = 0;
    setView(View.clamp({ start: 0, spp: state.view.spp }, len(), width()));
    updateUi();
    draw();
    if (wasPlaying) play();
  }

  $('btn-to-start').addEventListener('click', toStart);

  $('btn-pitch').addEventListener('click', () => {
    const semi = Number($('pitch-semitones').value);
    if (!(semi >= -24 && semi <= 24)) { setStatus('Pitch must be between -24 and 24 semitones.', true); return; }
    if (!semi) return;
    const { s, e } = range();
    if (refuseSize(Len.pitchPeak(len(), e - s, semi))) return;
    const sr = state.doc.sr;
    editRange('Change pitch', (seg) => DSP.pitchShift(seg, semi, sr))
      .then((done) => { if (done) { $('pitch-semitones').value = 0; $('pitch-slider').value = 0; } });
  });

  $('btn-reverse').addEventListener('click', () => editRange('Reverse', DSP.reverse));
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

  $('btn-normalize').addEventListener('click', () => editRange('Normalize', (seg) => {
    const p = DSP.peak(seg);
    if (!p) throw new Error('nothing but silence here.');
    return DSP.gain(seg, 0.98 / p);
  }));

  function deleteSelection() {
    if (!state.sel) return;
    const { s, e } = state.sel;
    edit('Delete', () => ({ chs: DSP.deleteRange(state.doc.chs, s, e), sel: null, cursor: s }));
  }

  $('btn-delete').addEventListener('click', deleteSelection);
  $('btn-crop').addEventListener('click', () => {
    if (!state.sel) return;
    const { s, e } = state.sel;
    edit('Keep selection', () => ({ chs: DSP.crop(state.doc.chs, s, e), sel: null, cursor: 0 })).then((done) => { if (done) zoomFit(); });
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
    if (Keys.action(KEYS, ev) !== 'apply' || !(t instanceof HTMLInputElement) || t.type !== 'number') return;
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
    editRange('Trim silence', (seg) => {
      const out = FX.trimSilence(seg, db);
      if (!out[0].length) throw new Error('nothing but silence here.');
      if (out[0].length === seg[0].length) throw new Error('no silence at the ends to trim.');
      return out;
    });
  });

  $('btn-insert-silence').addEventListener('click', () => {
    const seconds = field('silence-seconds', 0.01, FX.MAX_SECONDS, 'Seconds of silence');
    if (seconds === null) return;
    const at = state.sel ? state.sel.s : state.cursor;
    const n = Math.round(seconds * state.doc.sr);
    if (refuseSize(len() + n)) return;
    edit('Insert silence', () => ({ chs: FX.insertSilence(state.doc.chs, at, n), sel: { s: at, e: at + n }, cursor: at }));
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
    editRange('Seamless loop', (seg) => FX.seamlessLoop(seg, fade));
  });

  // The channels are the whole file's, so these never work on the selection alone.
  function channels(label, fn) {
    closeMenus();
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
      const file = await chooseSound('Choose a sound to mix in');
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

  // The sound the Generate menu describes, as one channel at the given rate, or null.
  function generated(sr) {
    const noise = $('gen-wave').value === 'noise';
    const seconds = field('gen-seconds', 0.01, FX.MAX_SECONDS, 'Seconds');
    if (seconds === null) return null;
    if (refuseSize((state.doc ? len() : 0) + seconds * sr)) return null;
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
    const sound = generated(sr);
    if (!sound) return;
    try {
      playSound([sound], sr, state.doc ? (state.sel ? state.sel.s : state.cursor) : 0);
      setStatus('Preview: ' + genLabel() + ', ' + (sound.length / sr).toFixed(2) + ' s.');
    } catch (err) {
      setStatus('Preview failed: ' + err.message, true);
    }
  });

  $('btn-generate').addEventListener('click', () => {
    if (state.busy) return;
    const sr = state.doc ? state.doc.sr : NEW_RATE;
    const sound = generated(sr);
    if (!sound) return;
    closeMenus();
    if (!state.doc) {
      setDoc([sound], sr, 'generated.wav');
      setStatus('Made a new sound: ' + genLabel() + ', ' + (sound.length / sr).toFixed(2) + ' s.');
      return;
    }
    const at = state.sel ? state.sel.s : state.cursor;
    edit('Insert ' + genLabel(), () => {
      const segs = state.doc.chs.map(() => sound.slice());
      return { chs: DSP.replaceRange(state.doc.chs, at, at, segs), sel: { s: at, e: at + sound.length }, cursor: at };
    });
  });

  // ---------- split at silence ----------

  $('btn-split-find').addEventListener('click', () => {
    if (!state.doc || state.busy) return;
    const db = field('split-db', -90, -6, 'The silence level');
    if (db === null) return;
    const pause = field('split-pause', 0.01, 60, 'The pause');
    if (pause === null) return;
    const sr = state.doc.sr;
    const { s, e } = range();
    const list = FX.findPieces(DSP.crop(state.doc.chs, s, e), sr, db, pause).map((p) => ({ s: p.s + s, e: p.e + s }));
    if (list.length > FX.MAX_PIECES) {
      state.pieces = null;
      updateUi();
      draw();
      setStatus('That would be ' + list.length + ' pieces, more than ' + FX.MAX_PIECES + '. Try a longer pause or a lower level.', true);
      return;
    }
    state.pieces = { doc: state.doc, list, scope: state.sel ? 'the selection' : 'the whole file' };
    updateUi();
    draw();
    setStatus(list.length ? 'Found ' + list.length + (list.length === 1 ? ' piece.' : ' pieces.') : 'Found no sound at these settings.', !list.length);
  });

  // The pieces as WAV files, named after the sound: [{ name, blob }].
  function buildPieces() {
    const found = pieces() || [];
    const names = FX.pieceNames(state.name, found.length, 'wav');
    return found.map((p, i) => ({
      name: names[i],
      blob: new Blob([WAV.encodeWav(DSP.crop(state.doc.chs, p.s, p.e), state.doc.sr)], { type: 'audio/wav' }),
    }));
  }

  // In a project: a new folder of its own, audio/pieces/<name>_1 (_2 the next
  // time), so nothing is ever in the way. With no project: a folder the user
  // picks, refused when it already has any of the names (a piece from an
  // earlier split would otherwise be left among the new ones).
  $('btn-split-save').addEventListener('click', async () => {
    const found = pieces();
    if (!found || !found.length || state.busy) return;
    closeMenus();
    const where = project();
    state.busy = true;
    updateUi();
    let written = 0;
    try {
      let dir;
      if (where) {
        const folder = await kajiba.projects.folder(where, EDITOR);
        dir = await kajiba.files.numberedFolder(WaveProject.join(folder, 'pieces'), WaveProject.stem(state.name));
      } else {
        dir = await kajiba.files.chooseFolder({ title: 'Save the pieces in which folder?' });
        if (!dir) { setStatus('Save pieces cancelled'); return; }
      }
      const out = buildPieces();
      if (!where) {
        const taken = WaveProject.clashes(out.map((p) => p.name), await kajiba.files.list(dir));
        if (taken.length) {
          setStatus('The folder ' + dir + ' already has ' + taken[0] + (taken.length > 1 ? ' and ' + (taken.length - 1) + ' more of these files' : '')
            + '. Nothing was saved: choose an empty folder, or move them first.', true);
          return;
        }
      }
      setStatus('Saving ' + found.length + ' pieces...');
      await pause();
      for (const piece of out) {
        await kajiba.files.writeNew(dir, piece.name, await bytesOf(piece.blob));
        written++;
      }
      const folderName = dir.split(/[\\/]/).pop();
      setStatus('Saved ' + written + (written === 1 ? ' piece' : ' pieces') + ' in ' + (where ? 'pieces\\' + folderName + ' in the project ' + where : dir) + '.');
    } catch (err) {
      setStatus('Save pieces failed after ' + written + ' of ' + found.length + ': ' + err.message, true);
    } finally {
      state.busy = false;
      updateUi();
    }
  });

  // ---------- menus ----------

  // Closes the menus. The focus goes to the button of a menu it was inside,
  // so that it is not lost when what was focused disappears.
  function closeMenus() {
    for (const id of MENUS) {
      const menu = $(id);
      const inside = menu.open && menu.contains(document.activeElement);
      menu.open = false;
      if (inside) menu.firstElementChild.focus();
    }
  }

  // A menu that the focus leaves with Tab closes, so it is not left open over the sound.
  for (const id of MENUS) {
    $(id).addEventListener('focusout', (ev) => {
      if (ev.relatedTarget instanceof Node && !$(id).contains(ev.relatedTarget)) $(id).open = false;
    });
  }

  // A click outside an open menu closes it.
  document.addEventListener('pointerdown', (ev) => {
    if (!(ev.target instanceof Element) || !ev.target.closest('details.menu')) closeMenus();
  });

  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);
  $('btn-play').addEventListener('click', () => (state.playing ? stop() : play()));
  $('btn-zoom-fit').addEventListener('click', zoomFit);
  $('btn-zoom-sel').addEventListener('click', () => state.sel && zoomTo(state.sel.s, state.sel.e));
  $('btn-export-wav').addEventListener('click', () => exportAs('wav'));
  $('btn-export-mp3').addEventListener('click', () => exportAs('mp3'));

  // ---------- keyboard ----------

  // An arrow: dir -1 or 1, a step of eight pixels of the view or one (`fine`).
  const arrow = (dir, fine, shift) => goTo(Sel.arrow(place(), dir, View.arrowStep(state.view.spp, fine), shift, len()));

  // What the keys in the table do to the sound (src/keys.js). Undo and redo,
  // play, apply, help and closing a menu have handlers of their own.
  const SOUND_KEYS = {
    start: toStart,
    end: () => moveCursor(len()),
    selectToStart: () => selectTo(0),
    selectToEnd: () => selectTo(len()),
    left: () => arrow(-1, false, false),
    right: () => arrow(1, false, false),
    fineLeft: () => arrow(-1, true, false),
    fineRight: () => arrow(1, true, false),
    selectLeft: () => arrow(-1, false, true),
    selectRight: () => arrow(1, false, true),
    selectFineLeft: () => arrow(-1, true, true),
    selectFineRight: () => arrow(1, true, true),
    selectAll: () => { selectBetween(0, len()); updateUi(); draw(); },
    delete: deleteSelection,
    zoomIn: () => zoomStep(1),
    zoomOut: () => zoomStep(-1),
    zoomAll: zoomFit,
  };

  // Files and projects (Keys.FILES): the same from inside a box, since no box
  // has a use of its own for them. Not while the project box is open.
  const FILE_KEYS = {
    openFile: openFile,
    openProject: () => openProject(null),
    saveProject: () => saveProject(false),
    saveProjectAs: () => saveProject(true),
    export: () => exportAs('wav'),
  };

  // The project box (shared/project-ui.js) keeps every key: its name box takes spaces, arrows and Ctrl+Z.
  const inDialog = (ev) => ev.target instanceof Element && !!ev.target.closest('dialog');

  window.addEventListener('keydown', (ev) => {
    const act = Keys.action(KEYS, ev);
    if (!FILE_KEYS[act]) return;
    ev.preventDefault();
    if (ev.repeat || document.querySelector('dialog[open]')) return;
    FILE_KEYS[act]();
  });

  window.addEventListener('keydown', (ev) => {
    const t = ev.target;
    if (inDialog(ev)) return;
    // A number box keeps its own Ctrl+Z; a number box, a slider and a drop-down
    // keep the arrows, Home, End, Delete, + and -.
    const typing = t instanceof HTMLInputElement && t.type === 'number';
    const ownKeys = typing || (t instanceof HTMLInputElement && t.type === 'range') || t instanceof HTMLSelectElement;
    const act = Keys.action(KEYS, ev);
    if (act === 'undo' || act === 'redo') {
      if (typing) return;
      ev.preventDefault();
      if (act === 'redo') redo();
      else undo();
      return;
    }
    if (!SOUND_KEYS[act] || ownKeys || !state.doc || state.busy) return;
    // A button, tick box or menu heading keeps the focus after a click; Delete
    // there is not meant for the sound (the same rule as in Bloom and Cut).
    if (act === 'delete' && t instanceof Element && t.closest('button, input, select, summary, a')) return;
    ev.preventDefault();
    SOUND_KEYS[act]();
  });

  const isTickBox = (el) => el instanceof HTMLInputElement && el.type === 'checkbox';
  const isHeading = (el) => el instanceof HTMLElement && el.tagName === 'SUMMARY';

  // A tick box or a group heading that was clicked with the mouse gives the
  // focus up again, so that Space goes back to play/stop; one reached with Tab keeps it.
  document.addEventListener('click', (ev) => {
    if (ev.detail > 0) {
      setTimeout(() => {
        const el = document.activeElement;
        if (isTickBox(el) || isHeading(el)) el.blur();
      }, 0);
    }
  });

  // Escape closes an open menu and puts the focus back on its button.
  window.addEventListener('keydown', (ev) => {
    if (Keys.action(KEYS, ev) !== 'closeMenu') return;
    const open = MENUS.map($).find((m) => m.open);
    if (!open) return;
    ev.preventDefault();
    closeMenus();
    open.firstElementChild.focus();
  });

  // The same for a drop-down: a value picked with the mouse gives the focus up.
  let byMouse = false;
  window.addEventListener('pointerdown', () => { byMouse = true; }, true);
  window.addEventListener('keydown', () => { byMouse = false; }, true);
  document.addEventListener('change', (ev) => {
    if (byMouse && ev.target instanceof HTMLSelectElement) ev.target.blur();
  });

  // F1 opens the help page in a new tab, with or without a sound open, and
  // from inside a box or a menu too: no control has a use of its own for it.
  window.addEventListener('keydown', (ev) => {
    if (Keys.action(KEYS, ev) !== 'help') return;
    ev.preventDefault();
    $('btn-help').click();
  });

  // Space is play/stop wherever nothing else needs it: a tick box and a drop-down
  // with keyboard focus keep it, everything else gives it up. Swallowing both
  // keydown and keyup keeps a focused button from also being clicked.
  const onSpace = (ev) => {
    if (Keys.action(KEYS, ev) !== 'play' || inDialog(ev) || isTickBox(ev.target) || isHeading(ev.target) || ev.target instanceof HTMLSelectElement) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.type === 'keydown' && !ev.repeat && (state.doc || state.playing) && !state.busy) state.playing ? stop() : play();
  };
  window.addEventListener('keydown', onSpace, true);
  window.addEventListener('keyup', onSpace, true);

  // Leaving with work that is not saved asks first (the main process asks Leave or Stay).
  window.addEventListener('beforeunload', (ev) => {
    if (!unsaved()) return;
    ev.preventDefault();
    ev.returnValue = '';
  });

  new ResizeObserver(resizeCanvas).observe(wrap);
  updateUi();
  resizeCanvas();

  // Whether FFmpeg is there, then the project from the start page (?project=),
  // opened at once when it has a Wave part. `ready` resolves when that is done.
  const ready = (async () => {
    try {
      state.ffmpeg = !!(await kajiba.media.available());
    } catch (err) {
      state.ffmpeg = false;
    }
    if (project()) await openProject(project());
    updateUi();
  })();

  // For debugging and automated checks from the console.
  // select(s, e) selects samples s to e; select(n, n) leaves a bare cursor at n.
  function select(s, e) {
    if (s === e) Object.assign(state, Sel.cursorTo(s, len()));
    else { selectBetween(s, e); state.cursor = state.sel.s; }
    updateUi();
    draw();
  }

  window.AudioEditor = { state, ready, unsaved, setDoc, setMix, select, encodeMp3, build, buildPieces, play, stop, draw, undo, redo };
})();
