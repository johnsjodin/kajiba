/* global Seq, History, Settings, Crop, Colour, Project, Opening, Naming, Output, Playback, Keys, CutKeys, Yuv, MP4, WebM, Gif, WebP, KajibaProject, KajibaLeave, KajibaRecover, KajibaPrints, CutClipForm, CutCreate, Session, NumberBox */
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const canvas = $('view');
  const g = canvas.getContext('2d');
  const wrap = $('view-wrap');
  const strip = $('strip');

  const DEFAULT_FPS = 16;
  const SEEK_TIMEOUT_MS = 15000;
  const KEY_FRAME_EVERY = 32;
  const MEMORY_LIMIT = 3 * 1024 * 1024 * 1024; // decoded frames are kept in memory
  const SHEET_MAX_SIDE = 16383;                // WebP's largest side; a canvas takes one more
  const GIF_SAMPLE_PIXELS = 4000000;           // pixels looked at when choosing a GIF's colours
  const VIDEO_FORMATS = {
    mp4: {
      label: 'MP4',
      mime: 'video/mp4',
      codecs: ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'].map((codec) => ({ codec, name: 'h264', extra: { avc: { format: 'avc' } } })),
    },
    webm: {
      label: 'WebM',
      mime: 'video/webm',
      codecs: [{ codec: 'vp09.00.10.08', name: 'vp9', extra: {} }, { codec: 'vp8', name: 'vp8', extra: {} }],
    },
  };
  const SHEET_FORMATS = {
    png: { label: 'PNG', mime: 'image/png', ext: 'png' },
    webp: { label: 'WebP', mime: 'image/webp', ext: 'webp' },
  };

  // A clip is { source, frames, first, last, reverse } (see seq.js); several clips
  // can share one source: { name, path, sha256, frames: ImageBitmap[], width,
  // height, fps }, where `path` is the file on disk it was read from (null for
  // one that came without a path), `size` and `sha256` that file's content as it was read.
  const state = {
    clips: [],
    pos: 0,          // frame shown, as a position in the whole sequence
    crop: null,      // { x, y, w, h } of the picture that is kept, or null for all of it (see crop.js)
    cropping: false, // the Crop group is open: the picture shows all of itself, with the crop marked
    pending: null,   // a Video Editor project that waits for its video files: { project, name, sources }
    loading: [],     // sources read for a project that is being opened, not in the sequence yet
    mark: null,      // the sequence as it was last opened, saved or exported (Project.changed)
    onlyOut: false,  // exported and not saved in a project since (markExported)
    leftOut: null,   // what Open project left out ({ project, count }, Project.leftOutOf): Save asks before it drops that
    playing: null,
    busy: false,
  };

  // FFmpeg (kajiba.media) is asked once whether it is there.
  let ffmpegThere = false;
  const ffmpegCheck = Promise.resolve()
    .then(() => window.kajiba.media.available())
    .catch(() => false)
    .then((there) => { ffmpegThere = !!there; return ffmpegThere; });

  // What the sequence is now, to compare with state.mark.
  const sequenceNow = () => ({ clips: state.clips, fps: fps(), crop: cropNow() });
  const markSaved = () => {
    state.mark = sequenceNow();
    state.onlyOut = false;
  };
  // Exported counts as saved, but the sequence itself is in no project: the copy in case of a crash stays.
  const markExported = () => {
    const onlyOut = state.onlyOut || unsaved();
    markSaved();
    state.onlyOut = onlyOut;
  };
  // Whether the sequence has changed since it was opened, saved or exported.
  const unsaved = () => Project.changed(state.mark, sequenceNow());

  // The sources that must stay in memory whatever happens to the undo steps,
  // besides the sequence's: those of a project being opened, and the clips Create shows.
  const heldSources = () => (state.pending ? state.pending.sources : []).concat(state.loading, CutCreate.sources());

  // Undo steps are { clips, pos, crop }. The clip lists are never changed in place, so a
  // step is just the old list. `live` is every source whose frames are in memory:
  // a source stays there while a clip or an undo step still uses it.
  // The frames that only undo steps still hold (removed clips, replaced files)
  // stay within UNDO_BYTES: past it the oldest steps are let go. A five second
  // Wan clip is 130 MB at 832 × 480 and 450 MB at 1280 × 720.
  const UNDO_LIMIT = 50;
  const UNDO_BYTES = 512 * 1024 * 1024;
  let history = History.create(UNDO_LIMIT);
  const live = new Set();

  const total = () => Seq.total(state.clips);
  const here = () => Seq.locate(state.clips, state.pos);
  const firstName = () => state.clips[0].source.name; // the exports are named after the first clip's file

  // The frame rate in use. The box always shows this value: a rate typed outside
  // 1 to 120 is brought into range and written back (fpsFromInput).
  let frameRate = DEFAULT_FPS;
  const fps = () => frameRate;

  // Every rate goes through Seq.rate, also one read from a file's header, so the
  // rate in use is always within 1 to 120. Returns what Seq.rate did to the value.
  function setFps(value) {
    const next = Seq.rate(value, frameRate);
    frameRate = next.value;
    $('fps').value = String(frameRate);
    return next.adjusted;
  }

  function fpsFromInput() {
    stop();
    const adjusted = setFps($('fps').value);
    renderAll();
    setStatus(adjusted === 'kept' ? 'The frame rate is a number from 1 to 120. Kept ' + frameRate + ' fps.'
      : adjusted === 'limited' ? 'The frame rate goes from 1 to 120. Set to ' + frameRate + ' fps.'
        : 'Frame rate ' + frameRate + ' fps');
  }

  // Frees the frames of every source that neither the sequence nor an undo step uses.
  function releaseUnused() {
    const lists = [state.clips].concat(History.steps(history).map((step) => step.clips));
    // The files read for a project that still waits for the rest of them, or is being opened.
    lists.push(heldSources().map((source) => ({ source })));
    for (const source of Seq.unusedSources(live, lists)) {
      source.frames.forEach((f) => f.close());
      live.delete(source);
    }
  }

  // Call before a change: keeps the sequence as it is now as an undo step.
  function remember(step) {
    history = History.push(history, step || snapshot());
    releaseUnused();
  }

  function dropHistory() {
    history = History.create(UNDO_LIMIT);
    releaseUnused();
  }

  // Lets go of the oldest undo steps while the frames only they hold pass
  // UNDO_BYTES. Runs on every redraw, which follows every change: what the
  // sequence uses is only known once the change is made.
  function keepUndoInBudget() {
    const inUse = [state.clips, heldSources().map((source) => ({ source }))];
    const fitted = History.fit(history, (steps) => Seq.sourceBytes(steps.map((step) => step.clips), inUse), UNDO_BYTES);
    if (fitted === history) return;
    history = fitted;
    releaseUnused();
  }

  // `target` is the step a move goes to (the end of `undo` or `redo`): an undo
  // or redo across Open project brings that step's project back (Session.wayBack).
  function restore(move, target, label) {
    if (state.busy) return;
    const before = KajibaProject.current();
    const moved = move(history, Session.wayBack(snapshot(), target, before));
    if (!moved) return;
    stop();
    history = moved.history;
    state.clips = moved.step.clips;
    state.crop = moved.step.crop || null;
    state.pos = Math.min(moved.step.pos, Math.max(0, total() - 1));
    const project = Session.projectAfter(moved.step, before);
    if (project !== before) KajibaProject.setCurrent(project);
    renderAll();
    setStatus(Session.saidAfter(label, before, project));
  }

  const undo = () => restore(History.back, history.undo[history.undo.length - 1], 'Undo');
  const redo = () => restore(History.forward, history.redo[history.redo.length - 1], 'Redo');

  // The sequence's own picture: the first clip's size. A crop is given in its pixels.
  function baseSize() {
    const first = state.clips[0];
    return first ? { width: first.source.width, height: first.source.height } : { width: 0, height: 0 };
  }

  // The crop in use, kept inside the picture as it is now (the first clip may have changed).
  const cropNow = () => Crop.fit(state.crop, baseSize().width, baseSize().height);

  // The size of what is shown and exported: the crop's, or the whole picture's,
  // with even sides for H.264.
  function size() {
    const base = baseSize();
    if (!base.width) return { width: 0, height: 0 };
    return Crop.size(state.crop, base.width, base.height);
  }

  // What an undo step keeps.
  const snapshot = () => ({ clips: state.clips, pos: state.pos, crop: state.crop });

  // An error said here goes into Cut's error log too (Help > Error log, shared/help-menu.js).
  NumberBox.hear(window, setStatus, () => $('status').textContent); // something a number box would not take (shared/number-box.js)
  function setStatus(text, isError) {
    $('status').textContent = $('status').title = text; // it is one line, so a long one is cut
    $('status').classList.toggle('error', !!isError);
    if (isError && window.KajibaErrorLog) window.KajibaErrorLog.report(text);
  }

  function setBusy(busy) {
    state.busy = busy;
    renderAll();
  }

  // ---------- drawing ----------

  // Draws a frame into the box at x, y, on black: the frame is fitted into the
  // sequence's picture, and the part the crop keeps fills the box (see crop.js).
  // Pass crop as null to draw the whole picture whatever the crop is.
  function paint(ctx, x, y, width, height, bitmap, crop = state.crop) {
    const base = baseSize();
    const at = Crop.place(crop, base.width, base.height, bitmap.width, bitmap.height, x, y, width, height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();
    ctx.fillStyle = '#000';
    ctx.fillRect(x, y, width, height);
    ctx.drawImage(bitmap, at.x, at.y, at.w, at.h);
    ctx.restore();
  }

  let tintSheet = null;             // a spare canvas for a frame with its colour correction
  const tintTables = new WeakMap(); // a correction's lookup table, made once

  // The picture of one of a clip's source frames: the frame itself, or, for a
  // clip with a colour correction, the frame run through it on a spare canvas.
  // The canvas is used again by the next call, so draw it before asking again.
  function frameImage(clip, frame) {
    const bitmap = clip.source.frames[frame];
    if (!clip.colour) return bitmap;
    if (!tintSheet || tintSheet.width !== bitmap.width || tintSheet.height !== bitmap.height) {
      tintSheet = new OffscreenCanvas(bitmap.width, bitmap.height);
    }
    const ctx = tintSheet.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    let lookup = tintTables.get(clip.colour);
    if (!lookup) {
      lookup = Colour.table(clip.colour);
      tintTables.set(clip.colour, lookup);
    }
    Colour.apply(pixels.data, lookup, pixels.data);
    ctx.putImageData(pixels, 0, 0);
    return tintSheet;
  }

  // Mean and spread of a picture's colours (see colour.js), for matching two clips.
  function statsOf(image) {
    const sheet = new OffscreenCanvas(image.width, image.height);
    const ctx = sheet.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    return Colour.stats(ctx.getImageData(0, 0, image.width, image.height).data, 4);
  }

  let mixSheet = null; // a spare canvas for the clip that fades in

  // Draws what a sequence position shows (from Seq.locate) into the box. Where
  // a clip fades in, the clip under it is drawn first and the clip fading in is
  // laid over it at its share of the mix. It is drawn on a canvas of its own
  // first: its black bars are part of its picture and must be mixed in too.
  function paintAt(ctx, x, y, width, height, at, crop = state.crop) {
    if (!at.under) {
      paint(ctx, x, y, width, height, frameImage(state.clips[at.clip], at.frame), crop);
      return;
    }
    // One at a time: frameImage hands out the same spare canvas every time.
    paint(ctx, x, y, width, height, frameImage(state.clips[at.under.clip], at.under.frame), crop);
    const w = Math.max(1, Math.ceil(width));
    const h = Math.max(1, Math.ceil(height));
    if (!mixSheet || mixSheet.width !== w || mixSheet.height !== h) mixSheet = new OffscreenCanvas(w, h);
    paint(mixSheet.getContext('2d'), 0, 0, w, h, frameImage(state.clips[at.clip], at.frame), crop);
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, width, height);
    ctx.clip();
    ctx.globalAlpha = at.mix;
    ctx.drawImage(mixSheet, x, y, w, h);
    ctx.restore();
  }

  // The picture size of every export: the sequence's size at the chosen scale (Output.size).
  function outSize() {
    const { width, height } = size();
    return Output.size(width, height, $('export-scale').value);
  }

  // Frame size and grid of the sprite sheet; grid is null when the sheet would be
  // larger than an image can be.
  function sheetLayout() {
    const { width, height } = outSize();
    return { frameWidth: width, frameHeight: height, grid: Seq.grid(total(), width, height, SHEET_MAX_SIDE) };
  }

  // What the crop cuts away is dimmed, and the part kept gets a frame.
  function drawCropMark(width, height) {
    const kept = dragCrop || cropNow();
    if (!kept) return;
    g.fillStyle = 'rgba(0, 0, 0, 0.6)';
    g.fillRect(0, 0, width, kept.y);
    g.fillRect(0, kept.y + kept.h, width, height - kept.y - kept.h);
    g.fillRect(0, kept.y, kept.x, kept.h);
    g.fillRect(kept.x + kept.w, kept.y, width - kept.x - kept.w, kept.h);
    const line = Math.max(2, Math.round(width / 300)); // about two pixels on screen, whatever the picture's size
    g.lineWidth = line;
    // A dark edge, then the theme's accent (shared/theme.css), so the frame shows on any picture.
    const theme = getComputedStyle(document.documentElement);
    g.strokeStyle = theme.getPropertyValue('--stage').trim() || '#000';
    g.strokeRect(kept.x - line * 1.5, kept.y - line * 1.5, kept.w + line * 3, kept.h + line * 3);
    g.strokeStyle = theme.getPropertyValue('--accent').trim() || '#fff';
    g.strokeRect(kept.x - line / 2, kept.y - line / 2, kept.w + line, kept.h + line);
  }

  let dragCrop = null; // the crop being drawn with the mouse, before it is let go

  // The crop boxes show the crop in use, or the whole picture.
  function renderCrop() {
    const base = baseSize();
    const kept = dragCrop || cropNow() || { x: 0, y: 0, w: base.width & ~1, h: base.height & ~1 };
    const off = !total() || state.busy;
    const values = { 'crop-x': kept.x, 'crop-y': kept.y, 'crop-w': kept.w, 'crop-h': kept.h };
    for (const id of Object.keys(values)) {
      $(id).disabled = off;
      put(id, total() ? String(values[id]) : ''); // always what is in use, also in the box just typed in
    }
    $('btn-crop-reset').disabled = off || !cropNow();
    $('crop-info').textContent = !total() ? 'Drag in the picture to mark the part to keep.'
      : cropNow() ? 'Keeps ' + kept.w + ' × ' + kept.h + ' of ' + base.width + ' × ' + base.height + ' in every export.'
        : 'Drag in the picture to mark the part to keep. It goes for the whole sequence and every export.';
  }

  // Sets the crop (null for the whole picture) as an undo step.
  function setCrop(crop) {
    const base = baseSize();
    const next = Crop.fit(crop, base.width, base.height);
    const now = cropNow();
    if (JSON.stringify(next) === JSON.stringify(now)) {
      renderAll();
      return;
    }
    stop();
    remember();
    state.crop = next;
    renderAll();
    setStatus(next ? 'Cropped to ' + next.w + ' × ' + next.h + ' at ' + next.x + ', ' + next.y : 'The whole picture is used again');
  }

  let listShows = -1; // the clip the list was last scrolled to

  function renderFrame() {
    const had = document.activeElement;
    const at = here();
    const n = total();
    if (at) {
      // While the crop is being set the whole picture is shown, with the crop marked on it.
      const { width, height } = state.cropping ? Crop.size(null, baseSize().width, baseSize().height) : size();
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const clip = state.clips[at.clip];
      paintAt(g, 0, 0, width, height, at, state.cropping ? null : state.crop);
      if (state.cropping) drawCropMark(width, height);
      if ($('scanlines').checked) {
        // Every other line darkened, in the preview only: exports draw their own frames.
        g.fillStyle = 'rgba(0, 0, 0, 0.4)';
        for (let y = 1; y < height; y += 2) g.fillRect(0, y, width, 1);
      }
      $('ro-frame').textContent = (state.pos + 1) + ' / ' + n;
      $('ro-clip-frame').textContent = (at.frame + 1) + ' / ' + clip.frames;
      const where = 'Frame ' + (state.pos + 1) + ' of ' + n + ', clip ' + (at.clip + 1) + ': ' + clip.source.name;
      canvas.setAttribute('aria-label', where);
      strip.setAttribute('aria-valuetext', where);
    } else {
      $('ro-frame').textContent = '-';
      $('ro-clip-frame').textContent = '-';
      canvas.setAttribute('aria-label', 'No clip loaded');
      strip.removeAttribute('aria-valuetext');
    }
    $('playhead').style.left = n ? 'calc(' + ((state.pos + 0.5) / n) * 100 + '% - 1px)' : '0';
    $('playhead').hidden = !n;
    strip.setAttribute('aria-valuemax', String(Math.max(1, n)));
    strip.setAttribute('aria-valuenow', String(state.pos + 1));

    const current = at ? at.clip : -1;
    document.querySelectorAll('.strip-clip').forEach((el, i) => el.classList.toggle('current', i === current));
    document.querySelectorAll('#clip-list button').forEach((el, i) => {
      if (i === current) el.setAttribute('aria-current', 'true');
      else el.removeAttribute('aria-current');
      // The list follows the playhead into another clip, and is left alone otherwise.
      if (i === current && current !== listShows) el.scrollIntoView({ block: 'nearest' });
    });
    listShows = current;
    // These depend on which clip the playhead is in, so they follow every move.
    $('btn-up').disabled = state.busy || current <= 0;
    $('btn-down').disabled = state.busy || current < 0 || current === state.clips.length - 1;
    refocus(had);
    renderTrim(at);
    renderSettings(at ? state.clips[at.clip].source : null);
  }

  let settingsShown; // the source whose settings are on screen

  // What the current clip's file says about how it was made (see settings.js).
  function renderSettings(source) {
    if (source === settingsShown) return;
    settingsShown = source;
    const box = $('clip-settings');
    box.textContent = '';
    const line = (text, className) => {
      const p = document.createElement('p');
      p.textContent = text;
      if (className) p.className = className;
      box.appendChild(p);
    };
    if (!source) {
      line('The prompt and settings stored in the current clip\'s file.', 'note');
      return;
    }
    const made = source.settings;
    if (!made || (!made.prompt && !made.params.length)) {
      line('This file carries no settings.', 'note');
      return;
    }
    if (made.prompt) line(made.prompt);
    if (made.negative) line('Negative: ' + made.negative);
    if (made.params.length) {
      const list = document.createElement('dl');
      for (const param of made.params) {
        const key = document.createElement('dt');
        key.textContent = param.key;
        const value = document.createElement('dd');
        value.textContent = param.value;
        list.append(key, value);
      }
      box.appendChild(list);
    }
  }

  // A clip that Create finished draws everything again while one may be writing a number: that box is left alone.
  let writing = null;
  const put = (id, value) => { if ($(id) !== writing) $(id).value = value; };
  function renderBehind() {
    writing = document.activeElement;
    try {
      renderAll();
    } finally {
      writing = null;
    }
  }

  let trimShown = '';

  function renderTrim(at) {
    const clip = at ? state.clips[at.clip] : null;
    const key = clip
      ? [at.clip, clip.first, clip.last, clip.reverse, clip.frames, Seq.speedOf(clip), Seq.used(clip), clip.fade || 0,
        Seq.maxFade(state.clips, at.clip), state.busy, clip.colour ? Colour.describe(clip.colour) : ''].join()
      : 'none' + state.busy;
    if (key === trimShown) return;
    trimShown = key;
    const off = !clip || state.busy;
    $('scope').textContent = clip ? 'Applies to: ' + clip.source.name : 'Applies to: no clip';
    $('scope').title = clip ? clip.source.name : '';
    for (const id of ['trim-first', 'trim-last']) {
      $(id).disabled = off;
      $(id).max = clip ? clip.frames : 1;
    }
    put('trim-first', clip ? clip.first + 1 : '');
    put('trim-last', clip ? clip.last + 1 : '');
    $('reverse').checked = !!clip && clip.reverse;
    $('reverse').disabled = off;
    for (const id of ['btn-start-here', 'btn-end-here', 'btn-trim-reset']) $(id).disabled = off;
    // A held frame has no speed of its own: how long it is held is set under Hold.
    const held = !!clip && Seq.isHold(clip);
    $('speed').value = String(clip && !held && Seq.SPEEDS.includes(Seq.speedOf(clip)) ? Seq.speedOf(clip) : 1);
    $('speed').disabled = off || clip.first === clip.last;
    $('btn-hold').disabled = off;
    $('btn-hold').textContent = held ? 'Set the hold' : 'Hold this frame';
    $('hold-frames').disabled = off;
    heldNow = held ? Seq.used(clip) : 0;
    renderHoldInfo();
    // The fade in from the clip before: the box shows what was asked for, the line what fits.
    const most = clip ? Seq.maxFade(state.clips, at.clip) : 0;
    const asked = clip ? clip.fade || 0 : 0;
    $('fade-frames').disabled = off || at.clip === 0 || most === 0;
    $('fade-frames').max = String(Math.max(most, 0));
    if (document.activeElement !== $('fade-frames')) $('fade-frames').value = clip ? String(asked) : '';
    $('fade-info').textContent = Seq.fadeNote(state.clips, clip ? at.clip : -1);
    // The colour correction: matched against the clip before, where the two
    // meet. A matched clip that has since become the first can still be unticked.
    $('colour-match').checked = !!clip && !!clip.colour;
    $('colour-match').disabled = off || (at.clip === 0 && !clip.colour);
  }

  let heldNow = 0; // how long the current clip is held, or 0 when it is not a hold
  const HOLD_RANGE = 'A hold is from ' + Seq.MIN_HOLD + ' to ' + Seq.MAX_HOLD + ' frames long.';

  // The box keeps what was typed; what the current hold is stands in the line under it.
  function renderHoldInfo() {
    const count = Seq.holdCount($('hold-frames').value);
    const typed = count !== null
      ? count + ' frames is ' + (count / fps()).toFixed(2) + ' s at ' + fps() + ' fps.'
      : HOLD_RANGE;
    $('hold-info').textContent = (heldNow ? 'This frame is held for ' + heldNow + ' frames. ' : '') + typed;
  }

  // The button that had the keyboard focus has just been switched off (nothing
  // left to undo, the clip is already first): its partner takes the focus over.
  const PARTNER = { 'btn-undo': 'btn-redo', 'btn-redo': 'btn-undo', 'btn-up': 'btn-down', 'btn-down': 'btn-up' };
  function refocus(had) {
    const partner = had && had.disabled && PARTNER[had.id] ? $(PARTNER[had.id]) : null;
    if (partner && !partner.disabled) partner.focus();
  }

  function renderAll() {
    keepUndoInBudget();
    const had = document.activeElement;
    const n = total();
    const { width, height } = size();
    $('drop-hint').hidden = n > 0;
    canvas.hidden = n === 0;
    // A project that waits for its video files says so where the eye is: the
    // status line is soon written over by something else.
    const needs = state.pending
      ? Project.build(state.pending.project, state.pending.sources.concat(state.clips.map((clip) => clip.source))).missing.join(', ')
      : '';
    const open = ', or use Open file in the File menu (Ctrl+O)';
    $('drop-hint').textContent = needs ? 'Drop ' + needs + ' here' + open
      : CutCreate.creating() ? 'Drop a picture here to make a clip from it, or use Open picture' : 'Drop video clips here' + open;
    // Where Save project and Export go.
    KajibaProject.showIn($('project-name'));
    $('file-name').textContent = needs ? state.pending.name + ' needs ' + needs
      : n ? state.clips.length + (state.clips.length === 1 ? ' clip, ' : ' clips, ') + n + ' frames'
        : 'No clips loaded';
    $('file-name').title = needs ? state.pending.name + ' needs ' + needs : '';
    $('ro-length').textContent = n ? (n / fps()).toFixed(2) + ' s' : '-';
    $('ro-size').textContent = n ? width + ' × ' + height : '-';

    const stripClips = $('strip-clips');
    const list = $('clip-list');
    // The list is rebuilt below: a clip that had keyboard focus gets it back.
    const focused = Array.from(list.querySelectorAll('button')).indexOf(document.activeElement);
    stripClips.textContent = '';
    list.textContent = '';
    const starts = Seq.starts(state.clips);
    state.clips.forEach((clip, i) => {
      const block = document.createElement('div');
      block.className = 'strip-clip';
      // As wide as the stretch where the clip is on top: up to where the next one starts.
      block.style.flex = ((i + 1 < starts.length ? starts[i + 1] : n) - starts[i]) + ' 0 0';
      block.title = clip.source.name + ', ' + Seq.describe(state.clips, i);
      const label = document.createElement('span');
      label.className = 'strip-name';
      label.textContent = clip.source.name;
      block.appendChild(label);
      stripClips.appendChild(block);

      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.disabled = state.busy;
      const name = document.createElement('span');
      name.className = 'clip-name';
      name.textContent = (i + 1) + '. ' + clip.source.name;
      const info = document.createElement('span');
      info.className = 'clip-info';
      info.textContent = Seq.describe(state.clips, i);
      button.append(name, info);
      button.title = 'Go to the start of this clip';
      button.addEventListener('click', () => { stop(); setPos(starts[i]); });
      item.appendChild(button);
      list.appendChild(item);
    });
    if (focused >= 0 && list.children.length) {
      list.children[Math.min(focused, list.children.length - 1)].firstChild.focus();
    }
    // A clip Create is making has its place last, in the list and beside the strip.
    const coming = CutCreate.coming();
    $('strip-coming').hidden = !coming;
    strip.style.flexGrow = String(coming ? Math.max(n, 1) : 1);
    $('strip-coming').style.flex = coming + ' 1 0';
    if (coming) {
      const item = document.createElement('li');
      item.className = 'coming';
      const name = document.createElement('span');
      name.textContent = (state.clips.length + 1) + '. Being made';
      const info = document.createElement('span');
      info.className = 'clip-info';
      info.textContent = coming + ' frames';
      item.append(name, info);
      list.appendChild(item);
    }

    const at = here();
    const none = !at || state.busy;
    $('btn-open').disabled = state.busy;
    $('btn-undo').disabled = state.busy || !history.undo.length;
    $('btn-redo').disabled = state.busy || !history.redo.length;
    $('fps').disabled = state.busy;
    $('btn-copy-frame').disabled = none;
    $('btn-play').disabled = none;
    showPlaying(!!state.playing);
    $('btn-to-start').disabled = none;
    $('btn-prev').disabled = none;
    $('btn-next').disabled = none;
    $('btn-duplicate').disabled = none;
    $('btn-out-back').disabled = none;
    $('btn-remove').disabled = none;

    const kind = EXPORTS[$('export-format').value] || EXPORTS.mp4;
    const problem = n ? kind.problem() : '';
    $('export-scale').disabled = none || !kind.scaled;
    $('export-format').disabled = state.busy;
    $('btn-export').disabled = none || !!problem;
    $('btn-file-export').disabled = $('btn-export').disabled; // the File menu's Export is the same command
    $('export-info').textContent = !n ? 'The whole sequence, at the frame rate above.' : problem || kind.info(n);
    trimShown = '';
    listShows = -1; // the list was rebuilt
    $('btn-save-project').disabled = none;
    $('btn-save-project-as').disabled = none;
    $('btn-open-project').disabled = state.busy;
    $('btn-close-project').disabled = state.busy || !!state.pending || !KajibaProject.current();
    // A Video Editor project that waits for its video files can be left unopened instead.
    $('btn-open-project').textContent = state.pending ? 'Cancel project' : 'Open project';
    canvas.classList.toggle('cropping', state.cropping);
    renderCrop();
    renderFrame();
    drawThumbs();
    CutCreate.render();
    refocus(had);
  }

  // Small pictures along the strip: each clip's stretch is tiled with frames at
  // the strip's height, every tile showing the frame that plays at its middle.
  function drawThumbs() {
    const thumbs = $('strip-thumbs');
    const ctx = thumbs.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const w = strip.clientWidth;
    const h = strip.clientHeight;
    if (thumbs.width !== Math.round(w * dpr) || thumbs.height !== Math.round(h * dpr)) {
      thumbs.width = Math.round(w * dpr);
      thumbs.height = Math.round(h * dpr);
    }
    // All of it, in its own pixels: w and h are whole CSS pixels, and the canvas can end in a part of one (in a smaller
    // window Kajiba draws its pages smaller), which was otherwise left half cleared (2026-12-06).
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, thumbs.width, thumbs.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = total();
    if (!n || !w || !h) return;
    const { width, height } = size();
    const tile = Math.max(8, (h * width) / height);
    const starts = Seq.starts(state.clips);
    state.clips.forEach((clip, i) => {
      const count = Seq.used(clip);
      const x0 = (starts[i] / n) * w;
      const x1 = ((starts[i] + count) / n) * w;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0, 0, x1 - x0, h);
      ctx.clip();
      for (let x = x0; x < x1; x += tile) {
        const middle = Math.min(x + tile / 2, x1);
        const pos = Math.min(starts[i] + count - 1, Math.max(starts[i], Math.floor((middle / w) * n)));
        const at = Seq.locate(state.clips, pos);
        paintAt(ctx, x, 0, tile, h, at);
      }
      ctx.restore();
    });
  }

  function setPos(pos) {
    const n = total();
    state.pos = Playback.clamp(pos, n);
    renderFrame();
  }

  // ---------- loading ----------

  function once(target, event, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error('The video did not respond')); }, timeoutMs);
      const ok = () => { cleanup(); resolve(); };
      // The browser engine does not play this file: FFmpeg may be able to help (readVideo).
      const fail = () => { cleanup(); reject(Object.assign(new Error('The browser could not read this video'), { unplayable: true })); };
      function cleanup() {
        clearTimeout(timer);
        target.removeEventListener(event, ok);
        target.removeEventListener('error', fail);
      }
      target.addEventListener(event, ok);
      target.addEventListener('error', fail);
    });
  }

  // Bytes of decoded frames in memory; with a clip list, only what those clips use.
  const memoryInUse = (clips) => Seq.heldBytes(clips ? clips.map((clip) => clip.source) : live);

  // Decodes every frame of a video's bytes into memory by seeking to the middle
  // of each frame. `header` is the frame count and rate to go by ({ frames, fps },
  // or null, when the frame rate box decides; see Seq.readPlan).
  async function decode(name, bytes, header, say) {
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    const url = URL.createObjectURL(new Blob([bytes]));
    const frames = [];
    try {
      const ready = once(video, 'loadeddata', SEEK_TIMEOUT_MS);
      video.src = url;
      await ready;
      // A header is believed only when it fits how long the video plays (Seq.readPlan).
      const { count, rate, guessed } = Seq.readPlan(header, video.duration, fps());
      const size = Seq.frameBytes(count, video.videoWidth, video.videoHeight);
      // Removed clips kept for undo give way before a new clip is turned down, but
      // only when that makes room: a clip that is too large anyway costs no undo steps.
      // What must stay whatever happens to the undo steps: the sequence, and the
      // files already read for a project that waits for the rest or is being opened.
      const kept = state.clips.concat(heldSources().map((source) => ({ source })));
      const room = Seq.room(memoryInUse(), memoryInUse(kept), size, MEMORY_LIMIT);
      if (room === 'drop-history') dropHistory();
      if (room === 'too-large') {
        throw new Error('Too large to keep in memory (' + count + ' frames at ' + video.videoWidth + ' × ' + video.videoHeight + ')');
      }
      for (let n = 0; n < count; n++) {
        const seeked = once(video, 'seeked', SEEK_TIMEOUT_MS);
        video.currentTime = (n + 0.5) / rate;
        await seeked;
        frames.push(await createImageBitmap(video));
        say('Reading ' + name + ': frame ' + (n + 1) + ' of ' + count);
      }
      return { name, frames, width: video.videoWidth, height: video.videoHeight, fps: rate, guessed };
    } catch (err) {
      frames.forEach((f) => f.close());
      throw err;
    } finally {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  }

  // Reads a video, { name, path, bytes } (path null when it has none), into a
  // source. A file Cut's own reader does not understand goes through FFmpeg
  // first when FFmpeg is there (Opening.plan): an MP4 of it to read, and the
  // exact frame count and rate from its probe. An MP4 the browser engine
  // cannot play is tried once more that way (Opening.retry).
  async function readVideo(item, say) {
    const other = Session.elsewhere(item.name, 'cut'); // a sound or a picture: the editor for it is named
    if (other) throw new Error(other);
    let header = null;
    let settings = null;
    try {
      header = MP4.info(item.bytes);
      settings = Settings.parse(MP4.description(item.bytes));
    } catch (err) {
      // Not an MP4 this app can read.
    }
    const ffmpeg = await ffmpegCheck;
    const how = { ffmpeg, path: !!item.path, converted: false };
    let bytes = item.bytes;
    const convert = async () => {
      say('Turning ' + item.name + ' into an MP4 with FFmpeg');
      header = Opening.header(await window.kajiba.media.probe(item.path)) || header;
      bytes = await window.kajiba.media.toMp4(item.path);
      how.converted = true;
    };
    if (Opening.plan({ mp4: !!header, ffmpeg, path: !!item.path }) === 'convert') await convert();
    let source;
    try {
      source = await decode(item.name, bytes, header, say);
    } catch (err) {
      if (!err.unplayable || !Opening.retry(how)) throw new Error(Opening.failure(err.message, how));
      await convert();
      source = await decode(item.name, bytes, header, say);
    }
    return { ...source, path: item.path || null, size: item.bytes.length, sha256: item.path ? await KajibaPrints.sha256(item.bytes, crypto.subtle) : null, settings, converted: how.converted };
  }

  // The notes about a source just read, for the status line.
  const readNotes = (source) => (source.guessed ? [Opening.guessNote(source.name, ffmpegThere)] : [])
    .concat(source.converted ? [source.name + ' was read through FFmpeg'] : []);

  // Reads the video files a waiting project names, and opens the project once
  // every clip in it has its file.
  async function fillProject(videos) {
    const pending = state.pending;
    const needed = new Set(Project.files(pending.project));
    const notes = [];
    stop();
    setBusy(true);
    for (const file of videos) {
      if (!needed.has(file.name)) {
        notes.push(file.name + ' is not in the project and was left out');
      } else if (!pending.sources.some((s) => s.name === file.name)) {
        try {
          const source = await readVideo(file, setStatus);
          live.add(source);
          pending.sources.push(source);
          notes.push(...readNotes(source));
        } catch (err) {
          notes.push('Could not read ' + file.name + ': ' + err.message);
        }
      }
    }
    // A clip in the sequence serves too, so its file need not be read again. A
    // file that only an undo step still holds does not: it may be another file
    // of the same name.
    const built = Project.build(pending.project, pending.sources.concat(state.clips.map((clip) => clip.source)));
    if (built.clips) {
      remember();
      state.clips = built.clips;
      state.pos = 0;
      state.crop = pending.project.crop;
      state.pending = null;
      if (pending.project.fps !== null) setFps(pending.project.fps);
      releaseUnused();
      markSaved();
      setBusy(false);
      setStatus(['Opened ' + pending.name + ': ' + built.clips.length + (built.clips.length === 1 ? ' clip' : ' clips')].concat(notes).join('. '));
      return;
    }
    // A file with the wrong frame count is let go, so the right one can be read in its place.
    pending.sources = pending.sources.filter((s) => !built.wrong.some((line) => line.startsWith(s.name + ' ')));
    releaseUnused();
    setBusy(false);
    const ask = built.missing.length
      ? pending.name + ' needs ' + built.missing.join(', ') + '. Add ' + (built.missing.length === 1 ? 'it' : 'them') + ' with Open file, or drop ' + (built.missing.length === 1 ? 'it' : 'them') + ' on the page'
      : '';
    setStatus(built.wrong.concat(notes, ask).filter(Boolean).join('. ') + '.', built.wrong.length > 0 || notes.some((n) => n.startsWith('Could not')));
  }

  function cancelProject() {
    if (!state.pending || state.busy) return;
    const name = state.pending.name;
    state.pending = null;
    releaseUnused();
    renderAll();
    setStatus('Left ' + name + ' unopened');
  }

  const wholeClip = (source) => ({ source, frames: source.frames.length, first: 0, last: source.frames.length - 1, reverse: false });

  // Adds video files as clips: { name, path, bytes } each. A project file among
  // them (.json) is opened instead: a Video Editor project waits for the videos
  // that come with it or after it, and Cut's own project.json in the projects
  // folder opens as Open project would. `notes` are said along with the result.
  async function addFiles(files, notes = []) {
    if (!files.length) {
      if (notes.length) setStatus(notes.join('. ') + '.', true);
      return;
    }
    if (state.busy) {
      setStatus('Busy with the job before. Add the files again when it is done.', true);
      return;
    }
    const projectFile = files.find((file) => Opening.isProjectFile(file.name));
    if (projectFile) {
      let project;
      try {
        project = Project.parse(new TextDecoder().decode(projectFile.bytes));
      } catch (err) {
        setStatus('Could not open ' + projectFile.name + ': ' + err.message, true);
        return;
      }
      if (project.version === Project.VERSION) {
        const name = Opening.projectOf(projectFile.path, await window.kajiba.projects.root().catch(() => null));
        if (name) await openProject(name);
        else setStatus('Could not open ' + projectFile.name + ': it is a Cut project outside the projects folder. Open projects with Open project.', true);
        return;
      }
      state.pending = { project, name: projectFile.name, sources: [] };
    }
    if (state.pending) {
      await fillProject(files.filter((file) => file !== projectFile));
      return;
    }
    stop();
    setBusy(true);
    const before = snapshot();
    let added = 0;
    for (const file of files) {
      try {
        const source = await readVideo(file, setStatus);
        live.add(source);
        if (!state.clips.length && !source.guessed) setFps(source.fps);
        const { width, height } = size();
        if (state.clips.length && (source.width !== width || source.height !== height)) {
          notes.push(file.name + ' is ' + source.width + ' × ' + source.height + ' and is scaled to fit ' + width + ' × ' + height);
        }
        notes.push(...readNotes(source));
        state.clips = state.clips.concat(wholeClip(source));
        added++;
      } catch (err) {
        notes.push('Could not read ' + file.name + ': ' + err.message);
      }
    }
    if (added) {
      remember(before);
      // Clips opened into an empty sequence are not work yet: they are files on disk.
      if (!before.clips.length) markSaved();
    }
    setBusy(false);
    const failed = notes.some((n) => /^Could not|is not a kind of file/.test(n));
    setStatus(['Added ' + added + (added === 1 ? ' clip' : ' clips')].concat(notes).join('. '), failed);
  }

  // Open file: videos, or a project file, picked in the main process's dialog.
  async function openFile() {
    if (state.busy) return;
    let picked;
    try {
      picked = await window.kajiba.files.open({ title: 'Open video files or a project file', multiple: true, filters: Opening.FILTERS });
    } catch (err) {
      setStatus('Could not open the file: ' + err.message, true);
      return;
    }
    await addFiles(picked.map((file) => ({ name: file.name, path: file.path, bytes: file.data })));
  }

  // Files dropped on the page: the main process is handed each one's path, and
  // refuses a kind of file Cut does not open.
  async function dropFiles(list) {
    const files = [];
    const notes = [];
    for (const file of list) {
      const where = await window.kajiba.files.dropped(file).catch(() => null);
      if (where) files.push({ name: file.name, path: where, bytes: new Uint8Array(await file.arrayBuffer()) });
      else notes.push(file.name + ' is not a kind of file Cut opens');
    }
    await addFiles(files, notes);
  }

  // Asks for a project in the project box. The page is busy meanwhile, so keys
  // behind the box do nothing. Resolves to the name, or null.
  async function askProject(options) {
    setBusy(true);
    try {
      return await KajibaProject.choose(options);
    } finally {
      setBusy(false);
    }
  }

  // Open project: Cut's project.json in the project's video/ folder. Every file
  // it names is checked against its fingerprint first; the clips of a file that
  // is missing or changed are left out, and the status line says which.
  async function openProject(name) {
    const projects = window.kajiba.projects;
    let project;
    try {
      const data = await KajibaProject.load(name, 'cut');
      if (!data) {
        KajibaProject.setCurrent(name);
        renderAll();
        setStatus(name + ' has no Cut project yet. Save project saves the sequence there.');
        return;
      }
      project = Project.parse(data);
      if (project.version !== Project.VERSION) throw new Error('its project.json is from the Video Editor: open it with Open file');
    } catch (err) {
      setStatus('Could not open ' + name + ': ' + err.message, true);
      return;
    }
    stop();
    setBusy(true);
    const notes = [];
    try {
      const folder = await projects.folder(name, 'cut');
      const files = Project.sortFiles(project, await projects.check(name, 'cut', Project.prints(project)), await window.kajiba.files.list(folder));
      for (const file of files.ok) {
        try {
          const path = KajibaPrints.join(folder, file);
          const source = await readVideo({ name: file, path, bytes: await window.kajiba.files.read(path) }, setStatus);
          live.add(source);
          state.loading.push(source);
          notes.push(...readNotes(source));
        } catch (err) {
          notes.push('Could not read ' + file + ': ' + err.message + '. Its clips were left out');
        }
      }
      const built = Project.buildSome(project, state.loading);
      const left = Project.leftOut(files, built.wrong);
      const said = [left].concat(notes).filter(Boolean);
      if (!built.clips.length) {
        setStatus('Could not open ' + name + ': ' + (said.join('. ') || 'none of its clips could be read') + '.', true);
        return;
      }
      // Undo brings the sequence back with the project it belonged to.
      const before = { ...snapshot(), crosses: true, project: KajibaProject.current() };
      state.clips = built.clips;
      state.pos = 0;
      state.crop = project.crop;
      state.pending = null;
      if (project.fps !== null) setFps(project.fps);
      state.loading = [];
      remember(before);
      KajibaProject.setCurrent(name);
      // With clips left out the sequence is not the saved one: leaving asks, and Save asks before it drops them.
      state.leftOut = Project.leftOutOf(name, project, built.clips);
      if (!state.leftOut) markSaved();
      else renderAll();
      setStatus(['Opened ' + name + ': ' + built.clips.length + (built.clips.length === 1 ? ' clip' : ' clips')].concat(said).join('. '), said.length > 0);
    } catch (err) {
      setStatus('Could not open ' + name + ': ' + err.message, true);
    } finally {
      state.loading = [];
      releaseUnused();
      setBusy(false);
    }
  }

  // The copy of the sequence kept in case of a crash (shared/recover.js): its project.json, and where the videos are. They are
  // files on the disk already, so they are not copied.
  const copies = KajibaRecover.attach({
    unsaved: () => state.onlyOut || unsaved(),
    busy: () => state.busy,
    now: () => [state.clips, fps(), JSON.stringify(cropNow())],
    async write() {
      const { saved, files, without } = Project.copyOf(sequenceNow());
      if (!saved) return false;
      const count = saved.clips.length, [first] = files;
      await window.kajiba.recovery.save('cut', {
        label: count + (count === 1 ? ' clip' : ' clips') + ' of ' + first.name + (files.length > 1 ? ' and ' + (files.length - 1) + ' more' : ''),
        project: KajibaProject.current(), paths: files.map((file) => file.path),
        data: JSON.stringify({ saved, names: files.map((file) => file.name), without: without + (state.leftOut ? state.leftOut.count : 0) }),
      });
      return true;
    },
    say: setStatus,
  });

  // Opens the copy the start page offered. It is not saved anywhere yet, so leaving asks; Save asks before it drops what the copy
  // could not bring back.
  async function openCopy(id) {
    setBusy(true);
    try {
      await KajibaRecover.opening(id, async (got) => {
        const { saved, names, without } = JSON.parse(got.data), project = Project.parse(saved), notes = [];
        const read = []; // { name, source, frames }: a source by its name in the copy, for buildSome
        for (const [i, print] of Project.prints(project).entries()) {
          const path = got.paths[i], name = names[i];
          try {
            if (!path) throw new Error('Kajiba may not read it');
            const source = await readVideo({ name, path, bytes: await window.kajiba.files.read(path) }, setStatus);
            live.add(source);
            state.loading.push(source);
            if (source.sha256 !== print.sha256) throw new Error('it has changed since the copy was made');
            read.push({ name: print.name, source, frames: source.frames });
            notes.push(...readNotes(source));
          } catch (err) {
            notes.push(name + (/ENOENT/.test(err.message) ? ' is not where it was' : ' could not be opened: ' + err.message.replace(/\.$/, '')));
          }
        }
        const built = Project.buildSome(project, read);
        notes.push(...built.wrong);
        if (!built.clips.length) throw new Error(notes.join('. '));
        state.clips = built.clips.map((clip) => ({ ...clip, source: clip.source.source }));
        state.pos = 0;
        state.crop = project.crop;
        if (project.fps !== null) setFps(project.fps);
        KajibaProject.setCurrent(got.project);
        const missing = without + saved.clips.length - built.clips.length;
        if (missing) {
          notes.push(missing + (missing === 1 ? ' clip is' : ' clips are') + ' not in it');
          state.leftOut = { project: got.project, count: missing };
        }
        copies.adopted();
        setStatus([KajibaRecover.openedText(got)].concat(notes).join('. '), missing > 0);
      });
    } catch (err) {
      setStatus('Could not open the copy: ' + err.message, true);
    } finally {
      state.loading = [];
      releaseUnused();
      setBusy(false);
    }
  }

  // File > Close project (docs/first-run.md): the sequence stays, with no project. An undo step as Open project's (crosses, with the
  // project), so undo brings it back (the suite's rule); the sequence is the same, so it is no less saved than it was.
  function closeProject() {
    const name = KajibaProject.current();
    if (!name || state.busy || state.pending) return;
    remember({ ...snapshot(), crosses: true, project: name });
    KajibaProject.setCurrent(null);
    renderAll();
    setStatus(Session.closedSaid(name));
  }

  // Open project from the button or Ctrl+Shift+O. While a Video Editor project
  // waits for its videos, the button leaves it unopened instead.
  async function chooseAndOpen() {
    if (state.busy) return;
    if (state.pending) {
      cancelProject();
      return;
    }
    const name = await askProject({ title: 'Open which project?', allowNew: false });
    if (name) await openProject(name);
  }

  // Asks, in a box in the page (no window of the system's), whether the Cut
  // sequence in project `name` may be replaced. Resolves to true for Replace;
  // Cancel and Escape give false. The page is busy meanwhile.
  // The box is the suite's (shared/project-ui.js); the page is busy while it is open.
  async function askReplace(name) {
    setBusy(true);
    try {
      return await KajibaProject.askReplace({
        title: 'Replace the Cut sequence in ' + name + '?',
        text: name + ' already has a sequence from Cut. Saving replaces it with this one; the video files in its folder stay.',
        replaceTitle: 'Save this sequence in ' + name + ' in place of the one there',
        cancelTitle: 'Save nothing: both sequences stay as they are (Escape)',
      });
    } finally {
      setBusy(false);
    }
  }

  // Asks whether to save into `name`, which was opened with `count` clips left
  // out: saving writes the sequence without them. The suite's box; busy meanwhile.
  async function askDropClips(name, count) {
    setBusy(true);
    try {
      const clips = count === 1 ? '1 clip' : count + ' clips';
      return await KajibaProject.askReplace({
        title: 'Save ' + name + ' without the clips left out?',
        text: clips + ' of ' + name + ' were left out when it was opened, because their files are missing or changed. Saving replaces its sequence with this one, without them. To keep them, put the files back and open the project again.',
        replaceTitle: 'Save this sequence in ' + name + ', without the ' + clips + ' left out',
        cancelTitle: 'Save nothing: the project keeps its ' + clips + ' (Escape)',
      });
    } finally {
      setBusy(false);
    }
  }

  // The fingerprints of the files a project's Cut folder already holds, from its
  // project.json, so copyIn need not copy them again.
  async function knownFiles(name) {
    try {
      const data = await KajibaProject.load(name, 'cut');
      return data ? Project.prints(Project.parse(data)) : [];
    } catch (err) {
      return []; // a project.json that cannot be read is written over below
    }
  }

  // Save project: copies every clip's video file into the project's video/
  // folder (each once; copyIn knows what is there) and writes project.json with
  // their fingerprints. With no project, or `as` another one, it asks first.
  async function saveProject(as) {
    if (state.busy || !total()) return;
    stop();
    let name = as ? null : KajibaProject.current();
    if (!name) {
      name = await askProject({ title: as ? 'Save as which project?' : 'Save to which project?' });
      // A Cut sequence already in the project picked is replaced only on a yes.
      const listed = name ? await window.kajiba.projects.list().catch(() => []) : [];
      if (!name || (Session.asksBeforeReplace('cut', name, KajibaProject.current(), listed) && !(await askReplace(name)))) {
        setStatus('Not saved');
        return;
      }
    }
    if (Project.dropsClips(state.leftOut, name) && !(await askDropClips(name, state.leftOut.count))) {
      setStatus('Not saved');
      return;
    }
    setBusy(true);
    try {
      const projects = window.kajiba.projects;
      const sources = Array.from(new Set(state.clips.map((clip) => clip.source)));
      const pathless = sources.filter((source) => !source.path).map((source) => source.name);
      if (pathless.length) throw new Error(pathless.join(', ') + ' did not come from a file on disk, so it cannot be copied into the project');
      const folder = await projects.folder(name, 'cut');
      const known = await knownFiles(name);
      const prints = new Map();
      const copied = [];
      const notes = [];
      for (const source of sources) {
        setStatus('Copying ' + source.name + ' into ' + name);
        const print = await projects.copyIn(name, 'cut', source.path, known);
        known.push(print);
        prints.set(source, print);
        if (print.copied) copied.push(print.name);
        if (source.sha256 && print.sha256 !== source.sha256) {
          notes.push(source.name + ' has changed on disk since it was opened: the project holds it as it is now');
        } else {
          source.path = KajibaPrints.join(folder, print.name); // the copy is the same file: later saves start from it
        }
      }
      await projects.save(name, 'cut', Project.make({ clips: state.clips, fps: fps(), crop: cropNow(), printFor: (source) => prints.get(source) }));
      KajibaProject.setCurrent(name);
      if (state.leftOut && state.leftOut.project === name) state.leftOut = null; // the project holds this sequence now
      markSaved();
      const count = state.clips.length + (state.clips.length === 1 ? ' clip' : ' clips');
      setStatus(['Saved ' + name + ': ' + count + (copied.length ? ', copied in ' + copied.join(', ') : '')].concat(notes).join('. '), notes.length > 0);
    } catch (err) {
      setStatus('Could not save the project: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  // ---------- playback ----------

  // The play button says, and shows as its icon, what a click does: Play or Stop.
  function showPlaying(playing) {
    const button = $('btn-play');
    button.textContent = playing ? 'Stop' : 'Play';
    button.classList.toggle('ic-play', !playing);
    button.classList.toggle('ic-stop', playing);
  }

  function stop() {
    if (!state.playing) return;
    cancelAnimationFrame(state.playing.raf);
    state.playing = null;
    showPlaying(false);
  }

  function play() {
    const n = total();
    if (!n || state.busy) return;
    state.pos = Playback.startFrom(state.pos, n);
    const session = { startTime: performance.now(), startPos: state.pos, raf: 0 };
    state.playing = session;
    showPlaying(true);
    const tick = (now) => {
      if (state.playing !== session) return;
      const { pos, ended } = Playback.position(session.startPos, now - session.startTime, fps(), total(), $('loop').checked);
      if (ended) {
        setPos(pos);
        stop();
        return;
      }
      if (pos !== state.pos) setPos(pos);
      session.raf = requestAnimationFrame(tick);
    };
    session.raf = requestAnimationFrame(tick);
  }

  // ---------- editing ----------

  // Replaces the current clip and keeps the playhead on the same source frame when it is still used.
  function editCurrent(change) {
    const at = here();
    if (!at || state.busy) return;
    stop();
    const old = state.clips[at.clip];
    const next = change(old, at.frame);
    if (!Seq.sameUse(next, old)) {
      remember();
      const clips = state.clips.slice();
      clips[at.clip] = next;
      state.clips = clips;
      state.pos = Seq.positionOf(clips, at.clip, at.frame);
    }
    renderAll();
  }

  // Reorders or copies clips and keeps the playhead on the same clip and frame.
  function rearrange(change) {
    const at = here();
    if (!at || state.busy) return;
    stop();
    const clip = state.clips[at.clip];
    const next = change(state.clips, at.clip);
    if (next.length === state.clips.length && next.every((c, i) => c === state.clips[i])) return;
    remember();
    state.clips = next;
    const index = state.clips.indexOf(clip);
    state.pos = index >= 0 ? Seq.positionOf(state.clips, index, at.frame) : Math.min(state.pos, Math.max(0, total() - 1));
    renderAll();
  }

  // Holds the frame shown for the number of frames in the Hold box, and puts the
  // playhead where the hold starts.
  function holdCurrent() {
    const at = here();
    if (!at || state.busy) return;
    const count = Seq.holdCount($('hold-frames').value);
    if (count === null) {
      setStatus(HOLD_RANGE);
      return;
    }
    if (at.under) {
      // The picture here is two clips mixed; a hold would keep only one of them.
      setStatus('This frame is part of a fade. Step past the fade to hold a frame.');
      return;
    }
    stop();
    remember();
    const name = state.clips[at.clip].source.name;
    const held = Seq.holdAt(state.clips, at.clip, at.frame, count);
    state.clips = held.clips;
    state.pos = Seq.starts(state.clips)[held.index];
    renderAll();
    setStatus('Frame ' + (at.frame + 1) + ' of ' + name + ' is held for ' + count + ' frames (' + (count / fps()).toFixed(2) + ' s).');
  }

  function removeCurrent() {
    const at = here();
    if (!at || state.busy) return;
    stop();
    const clip = state.clips[at.clip];
    const start = Seq.starts(state.clips)[at.clip];
    remember();
    state.clips = Seq.remove(state.clips, at.clip);
    state.pos = Math.min(start, Math.max(0, total() - 1));
    renderAll();
    setStatus('Removed ' + clip.source.name + '. Ctrl+Z brings it back.');
  }

  // Frame numbers are shown from 1. Seq.trim lets the end that changed win. An
  // emptied box is not a frame number: the trim stays and the old numbers return.
  function trimFromInputs() {
    const at = here();
    if (!at || state.busy) return;
    const trimmed = Seq.trimTyped(state.clips[at.clip], $('trim-first').value, $('trim-last').value);
    if (!trimmed) {
      trimShown = '';
      renderFrame();
      setStatus('Type a frame number from 1 to ' + state.clips[at.clip].frames + '. The trim is unchanged.');
      return;
    }
    editCurrent(() => trimmed);
  }

  // ---------- frames out ----------

  function framePng() {
    const at = here();
    if (!at) return Promise.resolve(null);
    const clip = state.clips[at.clip];
    const bitmap = clip.source.frames[at.frame];
    const out = document.createElement('canvas');
    if (cropNow() || at.under) {
      // What the picture shows: the part the crop keeps, and two clips mixed where one fades in.
      const { width, height } = size();
      out.width = width;
      out.height = height;
      paintAt(out.getContext('2d'), 0, 0, width, height, at);
    } else {
      out.width = bitmap.width;
      out.height = bitmap.height;
      out.getContext('2d').drawImage(frameImage(clip, at.frame), 0, 0);
    }
    const name = Naming.savedFrame(clip.source.name, at.frame);
    return new Promise((resolve) => out.toBlob((blob) => resolve({ blob, name }), 'image/png'));
  }

  const bytesOf = async (blob) => new Uint8Array(await blob.arrayBuffer());

  // Writes a finished export: into the project's video/ folder with no dialog,
  // as a new file (a taken name gets a number), or, with no project, where the
  // save dialog says. Returns what to call it in the status line, or null when
  // the dialog was cancelled.
  async function deliver(name, blob, description, ext) {
    const data = await bytesOf(blob);
    const project = KajibaProject.current();
    if (project) return (await window.kajiba.projects.export(project, 'cut', name, data)) + ' in ' + project;
    return window.kajiba.files.saveAs({ title: 'Export', suggestedName: name, filters: [{ name: description, extensions: [ext] }], data });
  }

  // The frame shown as a PNG file, an export of its own: the save dialog starts
  // in the project's image/ folder, so the frame can go on to Bloom.
  async function exportFrame() {
    if (state.busy || !total()) return;
    stop();
    setBusy(true);
    try {
      const frame = await framePng();
      const project = KajibaProject.current();
      const saved = await window.kajiba.files.saveAs({
        title: 'Save the frame shown',
        suggestedName: frame.name,
        defaultDir: project ? await window.kajiba.projects.folder(project, 'bloom') : undefined,
        filters: [{ name: 'PNG image', extensions: ['png'] }],
        data: await bytesOf(frame.blob),
      });
      setStatus(saved ? 'Saved ' + saved : 'Export cancelled');
    } catch (err) {
      setStatus('Could not save the frame: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function copyFrame() {
    if (state.busy) return;
    stop();
    const at = here();
    const frame = await framePng();
    if (!frame || !frame.blob) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': frame.blob })]);
      setStatus('Copied frame ' + (at.frame + 1) + ' to the clipboard');
    } catch (err) {
      setStatus('Could not copy the frame: ' + err.message, true);
    }
  }

  // ---------- export ----------

  // The first codec of the format that this browser can encode at this size.
  async function pickConfig(format, width, height, rate) {
    for (const choice of VIDEO_FORMATS[format].codecs) {
      const config = {
        codec: choice.codec,
        width,
        height,
        framerate: rate,
        bitrate: Output.bitrate(width, height, rate),
        bitrateMode: 'variable',
        latencyMode: 'quality',
        ...choice.extra,
      };
      const check = await VideoEncoder.isConfigSupported(config);
      if (check.supported) return { config, name: choice.name };
    }
    throw new Error('This browser cannot encode ' + VIDEO_FORMATS[format].label + ' at ' + width + ' × ' + height);
  }

  // Encodes the whole sequence and returns it as a video blob; format is 'mp4' or 'webm'.
  async function buildVideo(format, onProgress) {
    if (!('VideoEncoder' in window)) throw new Error('This browser has no video encoder (WebCodecs)');
    const n = total();
    const rate = fps();
    const { width, height } = outSize();
    if (!n) throw new Error('There is nothing to export');
    const { config, name: codecName } = await pickConfig(format, width, height, rate);

    const samples = [];
    let avcC = null;
    let failure = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        samples.push({ data, key: chunk.type === 'key', time: chunk.timestamp });
        const description = meta && meta.decoderConfig && meta.decoderConfig.description;
        if (description && !avcC) {
          avcC = ArrayBuffer.isView(description)
            ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength).slice()
            : new Uint8Array(description).slice();
        }
      },
      error: (err) => { failure = err; },
    });
    encoder.configure(config);

    const sheet = new OffscreenCanvas(width, height);
    const ctx = sheet.getContext('2d', { willReadFrequently: true });
    // For MP4 the encoder is handed limited-range YUV, not the canvas: given RGB,
    // Chrome's H.264 encoder writes the full range without saying so in the
    // file, and the video plays about 6 levels too light (measured 2026-11-17).
    // Its VP9 encoder converts and marks the stream itself, so WebM takes the canvas.
    const matrix = Yuv.matrixFor(height);
    try {
      for (let i = 0; i < n; i++) {
        if (failure) throw failure;
        const at = Seq.locate(state.clips, i);
        paintAt(ctx, 0, 0, width, height, at);
        const timing = Output.timing(i, rate);
        const frame = format === 'mp4'
          ? new VideoFrame(Yuv.fromRgba(ctx.getImageData(0, 0, width, height).data, width, height, matrix), {
            format: 'I420', codedWidth: width, codedHeight: height, colorSpace: Yuv.colourSpace(matrix), ...timing,
          })
          : new VideoFrame(sheet, timing);
        try {
          encoder.encode(frame, { keyFrame: i % KEY_FRAME_EVERY === 0 });
        } finally {
          frame.close();
        }
        while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 5));
        if (onProgress) onProgress(i + 1, n);
      }
      await encoder.flush();
      if (failure) throw failure;
    } finally {
      if (encoder.state !== 'closed') encoder.close();
    }
    if (samples.length !== n) throw new Error('The encoder returned ' + samples.length + ' frames for ' + n);
    samples.sort((a, b) => a.time - b.time);
    const file = format === 'mp4'
      ? MP4.mux({ width, height, fps: rate, avcC, samples, colour: Yuv.codes(matrix) })
      : WebM.mux({ width, height, fps: rate, codec: codecName, samples });
    return new Blob([file], { type: VIDEO_FORMATS[format].mime });
  }

  // Encodes the whole sequence as an animated GIF: one pass over the frames to
  // choose the colours, one to write them.
  async function buildGif(onProgress) {
    const n = total();
    const { width, height } = outSize();
    if (!n) throw new Error('There is nothing to export');
    const sheet = new OffscreenCanvas(width, height);
    const ctx = sheet.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    const pixelsOf = (i) => {
      const at = Seq.locate(state.clips, i);
      paintAt(ctx, 0, 0, width, height, at);
      return ctx.getImageData(0, 0, width, height).data;
    };
    const pause = () => new Promise((r) => setTimeout(r, 0)); // lets the status line update
    const gif = Gif.encoder(width, height);
    const step = Output.sampleStep(n, width, height, GIF_SAMPLE_PIXELS);
    for (let i = 0; i < n; i++) {
      gif.sample(pixelsOf(i), step);
      if (onProgress) onProgress('Choosing colours', i + 1, n);
      if (i % 8 === 7) await pause();
    }
    gif.finishPalette();
    const delays = Gif.delays(n, fps());
    for (let i = 0; i < n; i++) {
      gif.addFrame(pixelsOf(i), delays[i]);
      if (onProgress) onProgress('Writing frame', i + 1, n);
      if (i % 4 === 3) await pause();
    }
    return new Blob([gif.finish()], { type: 'image/gif' });
  }

  // Every frame of the sequence in one image, row by row; format is 'png' or
  // 'webp'. The file name carries what a game engine needs to cut it up again:
  // columns x rows, frame count, frame rate.
  function sheetName(format) {
    const kind = SHEET_FORMATS[format] || SHEET_FORMATS.png;
    return Naming.sheet(firstName(), kind.ext, sheetLayout().grid, total(), fps());
  }

  async function buildSheet(format) {
    const kind = SHEET_FORMATS[format] || SHEET_FORMATS.png;
    const n = total();
    const { frameWidth, frameHeight, grid } = sheetLayout();
    if (!n) throw new Error('There is nothing to export');
    if (!grid) throw new Error('Too large for one image at this scale');
    const sheet = new OffscreenCanvas(grid.width, grid.height);
    const ctx = sheet.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    for (let i = 0; i < n; i++) {
      const at = Seq.locate(state.clips, i);
      const x = (i % grid.cols) * frameWidth;
      const y = Math.floor(i / grid.cols) * frameHeight;
      paintAt(ctx, x, y, frameWidth, frameHeight, at);
    }
    const blob = await sheet.convertToBlob({ type: kind.mime, quality: 1 });
    if (blob.type !== kind.mime) throw new Error('This browser cannot write ' + kind.label + ' images');
    return { blob, name: sheetName(format), grid, frameWidth, frameHeight };
  }

  // Runs one export: build() returns { blob, note }, and deliver() writes it
  // (into the project, or where the save dialog says). Nothing can change while
  // it runs, so the name and the note still fit the file. Nothing is written
  // until the file is whole, and never over another file.
  async function runExport(name, build, description, ext) {
    if (state.busy || !total()) return;
    stop();
    setBusy(true);
    try {
      const made = await build();
      const saved = await deliver(name, made.blob, description, ext);
      if (!saved) {
        setStatus('Export cancelled');
        return;
      }
      markExported();
      setStatus('Exported ' + saved + ' (' + made.note + ', ' + Output.megabytes(made.blob.size) + ')');
    } catch (err) {
      setStatus('Export failed: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  // Encodes the whole sequence as Ogg Theora, which Redot plays: FFmpeg in the
  // main process takes each frame's RGBA as paintAt draws it (with crop, scale,
  // fades and colour, as every other export).
  async function buildTheora(onProgress) {
    const n = total();
    const { width, height } = outSize();
    if (!n) throw new Error('There is nothing to export');
    const theora = window.kajiba.media.theora;
    const id = await theora.start({ width, height, fps: fps() });
    const sheet = new OffscreenCanvas(width, height);
    const ctx = sheet.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    try {
      for (let i = 0; i < n; i++) {
        paintAt(ctx, 0, 0, width, height, Seq.locate(state.clips, i));
        const rgba = ctx.getImageData(0, 0, width, height).data;
        await theora.frame(id, new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength));
        if (onProgress) onProgress(i + 1, n);
      }
      return new Blob([await theora.finish(id)], { type: 'video/ogg' });
    } catch (err) {
      await theora.cancel(id).catch(() => {});
      throw err;
    }
  }

  function exportTheora() {
    return runExport(Naming.edit(firstName(), 'ogv'), async () => ({
      blob: await buildTheora((done, n) => setStatus('Encoding frame ' + done + ' of ' + n)),
      note: framesNote() + ', Theora',
    }), 'Ogg Theora video', 'ogv');
  }

  const framesNote = () => {
    const { width, height } = outSize();
    return total() + ' frames of ' + width + ' × ' + height + ' at ' + fps() + ' fps';
  };

  function exportVideo(format) {
    const kind = VIDEO_FORMATS[format];
    return runExport(Naming.edit(firstName(), format), async () => ({
      blob: await buildVideo(format, (done, n) => setStatus('Encoding frame ' + done + ' of ' + n)),
      note: framesNote(),
    }), kind.label + ' video', format);
  }

  function exportGif() {
    return runExport(Naming.edit(firstName(), 'gif'), async () => ({
      blob: await buildGif((what, done, n) => setStatus(what + ' ' + done + ' of ' + n)),
      note: framesNote(),
    }), 'GIF animation', 'gif');
  }

  function exportSheet(format) {
    const kind = SHEET_FORMATS[format];
    return runExport(sheetName(format), async () => {
      setStatus('Building the sprite sheet');
      const sheet = await buildSheet(format);
      return {
        blob: sheet.blob,
        note: sheet.grid.cols + ' columns, ' + sheet.grid.rows + ' rows, ' + total() + ' frames of ' + sheet.frameWidth + ' × ' + sheet.frameHeight,
      };
    }, kind.label + ' image', kind.ext);
  }

  // Encodes the whole sequence as an animated WebP: the browser makes a still
  // WebP of every frame, and webp.js puts them in one file.
  async function buildWebp(lossless, onProgress) {
    const n = total();
    const { width, height } = outSize();
    if (!n) throw new Error('There is nothing to export');
    const sheet = new OffscreenCanvas(width, height);
    const ctx = sheet.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    const frames = [];
    for (let i = 0; i < n; i++) {
      const at = Seq.locate(state.clips, i);
      paintAt(ctx, 0, 0, width, height, at);
      const blob = await sheet.convertToBlob({ type: 'image/webp', quality: lossless ? 1 : 0.9 });
      if (blob.type !== 'image/webp') throw new Error('This browser cannot write WebP images');
      frames.push(new Uint8Array(await blob.arrayBuffer()));
      if (onProgress) onProgress(i + 1, n);
    }
    return new Blob([WebP.animate({ width, height, frames, delays: WebP.delays(n, fps()) })], { type: 'image/webp' });
  }

  function exportWebp(lossless) {
    return runExport(Naming.edit(firstName(), 'webp'), async () => ({
      blob: await buildWebp(lossless, (done, n) => setStatus('Encoding frame ' + done + ' of ' + n)),
      note: framesNote() + (lossless ? ', lossless' : ''),
    }), 'WebP animation', 'webp');
  }

  const frameFileName = (i, n) => Naming.frameFile(firstName(), i, n);

  // Saves every frame of the sequence as its own PNG file, in a new folder of
  // its own: frames/<name>_1 (then _2, ...) in the project's video/ folder, or,
  // with no project, <name>_1 in a folder the user picks. No file is replaced.
  async function exportFrames() {
    if (state.busy || !total()) return;
    stop();
    setBusy(true);
    let saved = 0;
    try {
      const base = Naming.base(firstName());
      const project = KajibaProject.current();
      let dir;
      if (project) {
        dir = await window.kajiba.projects.exportFolder(project, 'cut', base);
      } else {
        const chosen = await window.kajiba.files.chooseFolder({ title: 'Export the PNG files into which folder?' });
        if (!chosen) {
          setStatus('Export cancelled');
          return;
        }
        dir = await window.kajiba.files.numberedFolder(chosen, base);
      }
      const n = total();
      const { width, height } = outSize();
      const sheet = new OffscreenCanvas(width, height);
      const ctx = sheet.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      for (let i = 0; i < n; i++) {
        const at = Seq.locate(state.clips, i);
        paintAt(ctx, 0, 0, width, height, at);
        await window.kajiba.files.writeNew(dir, frameFileName(i, n), await bytesOf(await sheet.convertToBlob({ type: 'image/png' })));
        saved++;
        setStatus('Saving frame ' + saved + ' of ' + n);
      }
      markExported();
      setStatus('Exported ' + n + ' PNG files of ' + width + ' × ' + height + ' to ' + dir
        + ' (' + frameFileName(0, n) + ' to ' + frameFileName(n - 1, n) + ')');
    } catch (err) {
      setStatus('Export failed after ' + saved + ' files: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  // The choices in the Format list. run() does the export, info(n) is the line
  // under the list, problem() says why it cannot be done (or '').
  const framesInfo = (n) => {
    const { width, height } = outSize();
    return n + ' frames of ' + width + ' × ' + height + ' at ' + fps() + ' fps';
  };
  const sheetProblem = () => (sheetLayout().grid ? '' : 'Too large for one image at this scale. Pick a smaller scale.');
  const sheetInfo = () => {
    const { grid } = sheetLayout();
    return 'Every frame in one image, row by row: ' + grid.cols + ' × ' + grid.rows + ' frames, ' + grid.width + ' × ' + grid.height + '.';
  };
  const none = () => '';
  // `scaled`: the Scale list applies to it.
  const EXPORTS = {
    mp4: { run: () => exportVideo('mp4'), scaled: true, problem: none, info: (n) => framesInfo(n) + ', H.264.' },
    webm: { run: () => exportVideo('webm'), scaled: true, problem: none, info: (n) => framesInfo(n) + ', VP9.' },
    ogv: {
      run: exportTheora,
      scaled: true,
      problem: () => (ffmpegThere ? '' : 'Ogg Theora needs FFmpeg, which is not there.'),
      info: (n) => framesInfo(n) + ', Theora, which Redot plays.',
    },
    webp: { run: () => exportWebp(false), scaled: true, problem: none, info: (n) => framesInfo(n) + '. Full colour, small files; loops forever.' },
    'webp-lossless': { run: () => exportWebp(true), scaled: true, problem: none, info: (n) => framesInfo(n) + '. Every pixel kept, large files; loops forever.' },
    gif: { run: exportGif, scaled: true, problem: () => Gif.rateProblem(fps()), info: (n) => framesInfo(n) + ', 256 colours; loops forever.' },
    frames: {
      run: exportFrames,
      scaled: true,
      problem: none,
      info: (n) => {
        const { width, height } = outSize();
        // A long clip name is cut here; the files get the whole name.
        const shown = Naming.shorten(frameFileName(0, n), 28);
        return n + ' PNG files of ' + width + ' × ' + height + ', ' + shown + ' and up, in a new folder '
          + (KajibaProject.current() ? 'under frames in the project.' : 'in the folder you choose.');
      },
    },
    'sheet-png': { run: () => exportSheet('png'), scaled: true, problem: sheetProblem, info: sheetInfo },
    'sheet-webp': { run: () => exportSheet('webp'), scaled: true, problem: sheetProblem, info: (n) => sheetInfo(n) + ' Lossless.' },
    frame: {
      run: exportFrame,
      scaled: false,
      problem: none,
      info: () => 'The frame shown, at full size. It asks where, starting in the project\'s image folder, for Bloom.',
    },
  };

  // ---------- controls ----------

  $('btn-open').addEventListener('click', openFile);

  window.addEventListener('dragover', (ev) => { ev.preventDefault(); wrap.classList.add('dragover'); });
  window.addEventListener('dragleave', () => wrap.classList.remove('dragover'));
  window.addEventListener('drop', (ev) => {
    ev.preventDefault();
    wrap.classList.remove('dragover');
    const files = CutCreate.takeDropped(Array.from(ev.dataTransfer.files)); // a picture is Create's
    if (!files.length) return;
    if (state.busy) {
      setStatus('Busy with the job before. Add the files again when it is done.', true);
      return;
    }
    dropFiles(files);
  });

  $('btn-play').addEventListener('click', () => (state.playing ? stop() : play()));
  $('btn-to-start').addEventListener('click', () => { stop(); setPos(0); });
  $('btn-prev').addEventListener('click', () => { stop(); setPos(state.pos - 1); });
  $('btn-next').addEventListener('click', () => { stop(); setPos(state.pos + 1); });
  $('fps').addEventListener('change', fpsFromInput);
  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);

  $('btn-up').addEventListener('click', () => rearrange((clips, i) => Seq.move(clips, i, i - 1)));
  $('btn-down').addEventListener('click', () => rearrange((clips, i) => Seq.move(clips, i, i + 1)));
  $('btn-duplicate').addEventListener('click', () => rearrange((clips, i) => Seq.duplicate(clips, i)));
  $('btn-out-back').addEventListener('click', () => {
    const at = here();
    if (!at || state.busy) return;
    const name = state.clips[at.clip].source.name;
    if (!Seq.outAndBack(state.clips, at.clip)) {
      setStatus('Out and back needs at least three frames of the clip in use.');
      return;
    }
    rearrange((clips, i) => Seq.outAndBack(clips, i));
    setStatus('Added the way back after ' + name + ', without the two end frames.');
  });
  $('scanlines').addEventListener('change', renderFrame);
  new ResizeObserver(drawThumbs).observe(strip);

  // ---------- project and crop ----------

  $('btn-save-project').addEventListener('click', () => saveProject(false));
  $('btn-save-project-as').addEventListener('click', () => saveProject(true));
  $('btn-open-project').addEventListener('click', chooseAndOpen);
  $('btn-close-project').addEventListener('click', closeProject);

  // The Crop group open means the crop is being set: the picture shows all of itself.
  $('crop-group').addEventListener('toggle', () => {
    state.cropping = $('crop-group').open;
    dragCrop = null;
    renderAll();
  });
  for (const id of ['crop-x', 'crop-y', 'crop-w', 'crop-h']) {
    $(id).addEventListener('change', () => {
      const typed = Crop.typed($('crop-x').value, $('crop-y').value, $('crop-w').value, $('crop-h').value);
      if (!typed) {
        $(id).blur();
        renderAll();
        setStatus('The crop is four numbers of pixels. It is unchanged.');
        return;
      }
      setCrop(typed);
    });
  }
  $('btn-crop-reset').addEventListener('click', () => setCrop(null));

  // Dragging in the picture, while the Crop group is open, marks the part to keep.
  let cropFrom = null;
  const picturePoint = (ev) => {
    const box = canvas.getBoundingClientRect();
    const base = baseSize();
    return { x: ((ev.clientX - box.left) / box.width) * base.width, y: ((ev.clientY - box.top) / box.height) * base.height };
  };
  canvas.addEventListener('pointerdown', (ev) => {
    if (!state.cropping || state.busy || !total() || ev.button !== 0) return;
    ev.preventDefault();
    stop();
    cropFrom = picturePoint(ev);
    try { canvas.setPointerCapture(ev.pointerId); } catch (err) { /* not capturable */ }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!cropFrom) return;
    const to = picturePoint(ev);
    dragCrop = Crop.between(cropFrom.x, cropFrom.y, to.x, to.y, baseSize().width, baseSize().height);
    renderCrop();
    renderFrame();
  });
  for (const type of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(type, () => {
      if (!cropFrom) return;
      const made = dragCrop;
      cropFrom = null;
      dragCrop = null;
      if (made) setCrop(made);
      else renderAll();
    });
  }
  $('btn-remove').addEventListener('click', removeCurrent);

  $('trim-first').addEventListener('change', trimFromInputs);
  $('trim-last').addEventListener('change', trimFromInputs);
  $('btn-start-here').addEventListener('click', () => editCurrent((clip, frame) => Seq.startAt(clip, frame)));
  $('btn-end-here').addEventListener('click', () => editCurrent((clip, frame) => Seq.endAt(clip, frame)));
  $('btn-trim-reset').addEventListener('click', () => editCurrent((clip) => Seq.trim(clip, 0, clip.frames - 1)));
  $('reverse').addEventListener('change', () => editCurrent((clip) => ({ ...clip, reverse: $('reverse').checked })));
  $('speed').addEventListener('change', () => editCurrent((clip) => Seq.withSpeed(clip, Number($('speed').value))));
  $('fade-frames').addEventListener('change', () => {
    const at = here();
    const faded = at ? Seq.fadeTyped(state.clips[at.clip], $('fade-frames').value) : null;
    $('fade-frames').blur();
    if (!faded) {
      trimShown = '';
      renderFrame();
      setStatus('A fade is a number of frames. It is unchanged.');
      return;
    }
    editCurrent(() => faded);
  });
  // Colour match: the clip before as it is shown (with its own correction, so a
  // chain of clips lines up) against this clip's file, since the correction
  // always starts from the file.
  // Ticking the box measures once; to measure again after a trim, untick and tick.
  $('colour-match').addEventListener('change', () => {
    const at = here();
    if (!at || state.busy) return;
    const clip = state.clips[at.clip];
    if (!$('colour-match').checked) {
      editCurrent((c) => ({ ...c, colour: null }));
      setStatus(clip.source.name + ' is shown as its file again.');
      return;
    }
    const pair = Seq.matchFrames(state.clips, at.clip);
    const colour = pair
      ? Colour.match(statsOf(clip.source.frames[pair.frame]), statsOf(frameImage(state.clips[pair.before], pair.beforeFrame)))
      : null;
    editCurrent((c) => ({ ...c, colour }));
    trimShown = '';
    renderFrame(); // the box goes back to unticked when there was nothing to correct
    setStatus(Colour.matchNote(clip.source.name, colour));
  });
  $('hold-frames').addEventListener('input', renderHoldInfo);
  $('btn-hold').addEventListener('click', holdCurrent);

  $('btn-copy-frame').addEventListener('click', copyFrame);
  $('btn-export').addEventListener('click', () => (EXPORTS[$('export-format').value] || EXPORTS.mp4).run());
  $('btn-file-export').addEventListener('click', () => $('btn-export').click());
  $('export-format').addEventListener('change', renderAll);
  $('export-scale').addEventListener('change', renderAll);

  // ---------- strip ----------

  function stripPos(ev) {
    const box = strip.getBoundingClientRect();
    return Playback.stripPos(ev.clientX, box.left, box.width, total());
  }

  let scrubbing = false;

  strip.addEventListener('pointerdown', (ev) => {
    if (!total() || state.busy) return;
    stop();
    scrubbing = true;
    // Capture keeps the drag alive outside the strip; a pointer that cannot be
    // captured still drags inside it.
    try { strip.setPointerCapture(ev.pointerId); } catch (err) { /* not capturable */ }
    setPos(stripPos(ev));
  });
  strip.addEventListener('pointermove', (ev) => {
    if (scrubbing && !state.busy) setPos(stripPos(ev));
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    strip.addEventListener(type, () => { scrubbing = false; });
  }

  // ---------- keyboard ----------

  const textBox = (ev) => ev.target instanceof HTMLTextAreaElement; // Create's What happens
  const slider = (ev) => ev.target instanceof HTMLInputElement && ev.target.type === 'range';
  // A number box, a drop-down, a slider and the text box use the arrow keys, letters and Ctrl+Z themselves.
  const typing = (ev) => NumberBox.is(ev.target) || textBox(ev) || slider(ev)
    || ev.target instanceof HTMLSelectElement;
  // The controls that need Space for themselves.
  // The project box (a dialog) keeps every key, so a project's name can have spaces.
  const wantsSpace = (ev) => (ev.target instanceof HTMLInputElement && ev.target.type === 'checkbox')
    || ev.target instanceof HTMLSelectElement || ev.target.tagName === 'SUMMARY' || textBox(ev)
    || (ev.target instanceof Element && !!ev.target.closest('dialog'));

  const numberBox = (ev) => NumberBox.is(ev.target);
  // A button, tick box or heading keeps the focus after a click; Delete there is
  // not meant for the sequence (the same rule as in Bloom and Wave).
  const onControl = (ev) => ev.target instanceof Element && !!ev.target.closest('button, input, select, summary, a');
  const BIG_STEP = 10; // frames a Shift+arrow steps

  // Moves the playhead with the keyboard: stops playback, and keeps the page from scrolling.
  const moveTo = (ev, pos) => { ev.preventDefault(); stop(); setPos(pos); };

  // Which shortcut a key press is comes from the table in keys.js; whether it
  // may be taken here is decided below. Space has a listener of its own (onSpace).
  // The button each file shortcut clicks (from CutKeys.BUTTONS): a button that is
  // switched off (busy, no clips, an export that cannot be done) does nothing.
  const FILE_BUTTONS = {};
  for (const [id, name] of Object.entries(CutKeys.BUTTONS)) if (Keys.FILES[name]) FILE_BUTTONS[name] = id;

  window.addEventListener('keydown', (ev) => {
    // The project box has its own keys (typing a name, Escape).
    if (ev.target instanceof Element && ev.target.closest('dialog')) return;
    const action = Keys.action(CutKeys.TABLE, ev);
    if (!action || action === 'play') return;
    if (action === 'help') {
      // with or without clips loaded, and also from a number box
      ev.preventDefault();
      $('btn-help').click();
      return;
    }
    if (FILE_BUTTONS[action]) {
      // from anywhere, also a number box; never the browser's own Save page
      ev.preventDefault();
      if (!state.busy) $(FILE_BUTTONS[action]).click();
      return;
    }
    if (action === 'generate') {
      ev.preventDefault();
      if (CutCreate.creating() && !ev.repeat) CutCreate.generate();
      return;
    }
    if (action === 'cancel') {
      // An open menu closes with Escape first.
      if (!CutCreate.creating() || !CutCreate.making() || document.querySelector('#menus details[open]')) return;
      ev.preventDefault();
      CutCreate.cancel();
      return;
    }
    // Only a number box and the text box have an undo of their own to keep.
    if ((action === 'undo' || action === 'redo') && !numberBox(ev) && !textBox(ev)) {
      ev.preventDefault();
      if (action === 'redo') redo();
      else undo();
      return;
    }
    if (state.busy || !total()) return;
    if (action === 'copyFrame') {
      if (typing(ev) || String(window.getSelection())) return; // the box's or the selected text's own copy
      ev.preventDefault();
      copyFrame();
      return;
    }
    // A number box and a drop-down use the arrows, Home, End, Delete and letters themselves.
    if (typing(ev)) return;
    if (CutCreate.creating() && (action === 'startHere' || action === 'endHere')) return; // Trim is not there to show it
    if (action === 'prevFrame') moveTo(ev, state.pos - 1);
    else if (action === 'nextFrame') moveTo(ev, state.pos + 1);
    else if (action === 'back') moveTo(ev, state.pos - BIG_STEP);
    else if (action === 'forward') moveTo(ev, state.pos + BIG_STEP);
    else if (action === 'first') moveTo(ev, 0);
    else if (action === 'last') moveTo(ev, total() - 1);
    else if (action === 'clipStart') moveTo(ev, Seq.clipEdge(state.clips, state.pos, -1));
    else if (action === 'clipEnd') moveTo(ev, Seq.clipEdge(state.clips, state.pos, 1));
    else if (action === 'startHere') $('btn-start-here').click();
    else if (action === 'endHere') $('btn-end-here').click();
    else if (action === 'remove' && !onControl(ev)) { ev.preventDefault(); removeCurrent(); }
  });

  // A tick box that was clicked with the mouse gives the focus up again, so that
  // Space goes back to play/stop; one reached with Tab keeps it.
  document.addEventListener('click', (ev) => {
    if (ev.detail > 0) {
      setTimeout(() => {
        const el = document.activeElement;
        if ((el instanceof HTMLInputElement && el.type === 'checkbox') || el.tagName === 'SUMMARY') el.blur();
      }, 0);
    }
  });

  // The same for a drop-down: a value picked with the mouse gives the focus up.
  let byMouse = false;
  window.addEventListener('pointerdown', () => { byMouse = true; }, true);
  window.addEventListener('keydown', () => { byMouse = false; }, true);
  document.addEventListener('change', (ev) => {
    if (byMouse && ev.target instanceof HTMLSelectElement) ev.target.blur();
  });

  // Space is play/stop wherever nothing else needs it: a tick box and a drop-down
  // with keyboard focus keep it, everything else gives it up. Swallowing both keydown and keyup keeps
  // a focused button from also being clicked.
  function onSpace(ev) {
    if (Keys.action(CutKeys.TABLE, ev) !== 'play' || wantsSpace(ev)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.type === 'keydown' && !ev.repeat && total() && !state.busy) state.playing ? stop() : play();
  }
  window.addEventListener('keydown', onSpace, true);
  window.addEventListener('keyup', onSpace, true);

  // Leaving with a sequence that was neither saved nor exported since it last
  // changed asks first: Save, Don't save, Cancel (shared/leave.js).
  // Another projects folder was chosen (shared/session.js, MOVED): undo does not go into a project any more.
  window.addEventListener(Session.MOVED, () => Session.forgetProjects(History.steps(history)));
  KajibaLeave.attach({ unsaved, save: () => saveProject(false), copies, running: CutCreate.running });

  // What Create (src/create.js) does with the sequence: reads a clip that was made, puts it last, or puts it in the place of another
  // of its tries.
  const startOf = (source) => Seq.starts(state.clips)[state.clips.findIndex((clip) => clip.source === source)];
  const create = {
    render: renderBehind, say: setStatus, stop, play, frameShown: framePng,
    busy: () => state.busy,
    playing: () => !!state.playing,
    project: () => KajibaProject.current(),
    hasClips: () => total() > 0,
    sequence: () => (total() ? { ...size(), fps: fps(), cropped: !!cropNow() } : null),
    uses: (source) => state.clips.some((clip) => clip.source === source),
    settings: () => (here() ? state.clips[here().clip].source.settings : null),
    async free() { while (state.busy) await new Promise((resolve) => setTimeout(resolve, 200)); },
    async read(path, name) {
      const source = await readVideo({ name, path, bytes: await window.kajiba.files.read(path) }, () => {});
      live.add(source);
      return source;
    },
    // `show`: go to it. Else what is played, shown and edited stays as it is.
    append(source, show = true) {
      const first = !state.clips.length;
      if (show) stop();
      remember();
      if (first) setFps(source.fps);
      state.clips = state.clips.concat(wholeClip(source));
      // As a file that is opened, it is on disk; but a project that is open has not got it.
      if (first && !KajibaProject.current()) markSaved();
      if (show) state.pos = startOf(source);
      renderBehind();
    },
    swap(tries, source) {
      const clips = CutClipForm.swap(state.clips, tries, source);
      if (!clips) {
        this.append(source);
        return;
      }
      stop();
      if (!this.uses(source)) {
        remember();
        state.clips = clips;
      }
      state.pos = startOf(source);
      renderAll();
    },
  };
  CutCreate.attach(create);

  // For trying things from the console and in tests: load a clip without the file
  // dialog (also from a blob URL; it has no path on disk), and build the export
  // without writing it.
  window.VideoEditor = {
    state,
    addFiles,
    addUrl: async (url, name) => addFiles([{ name: name || url.split('/').pop(), path: null, bytes: new Uint8Array(await (await fetch(url)).arrayBuffer()) }]),
    setPos,
    undo,
    redo,
    unsaved,
    get history() { return history; },
    buildVideo,
    buildGif,
    buildSheet,
    buildWebp,
    buildTheora,
    framePng,
    copies,
    ready: null, // resolves once the start (FFmpeg asked, the start page's project opened) is done
  };

  renderAll();
  // The copy of unsaved work the start page opened Cut with, or the project: its project.json opens at once
  // when there is one; otherwise the project is only remembered for Save.
  const asked = KajibaRecover.asked();
  window.VideoEditor.ready = ffmpegCheck.then(() => {
    renderAll(); // the Theora export waits for the answer
    if (asked) return openCopy(asked);
    const project = KajibaProject.current();
    return project ? openProject(project) : null;
  }).then(() => CutCreate.fromBloom());
})();
