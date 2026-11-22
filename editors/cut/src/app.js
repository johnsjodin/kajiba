/* global Seq, History, Settings, Crop, Colour, Project, Yuv, MP4, WebM, Gif, WebP */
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
  // can share one source: { name, frames: ImageBitmap[], width, height, fps }.
  const state = {
    clips: [],
    pos: 0,          // frame shown, as a position in the whole sequence
    crop: null,      // { x, y, w, h } of the picture that is kept, or null for all of it (see crop.js)
    cropping: false, // the Crop group is open: the picture shows all of itself, with the crop marked
    pending: null,   // a project that waits for its video files: { project, sources }
    playing: null,
    busy: false,
  };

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
  const baseName = (name) => name.replace(/\.[^.]+$/, '') || 'video';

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
    // The files read for a project that still waits for the rest of them.
    if (state.pending) lists.push(state.pending.sources.map((source) => ({ source })));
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
    const inUse = [state.clips].concat(state.pending ? [state.pending.sources.map((source) => ({ source }))] : []);
    const fitted = History.fit(history, (steps) => Seq.sourceBytes(steps.map((step) => step.clips), inUse), UNDO_BYTES);
    if (fitted === history) return;
    history = fitted;
    releaseUnused();
  }

  function restore(move, label) {
    if (state.busy) return;
    const moved = move(history, snapshot());
    if (!moved) return;
    stop();
    history = moved.history;
    state.clips = moved.step.clips;
    state.crop = moved.step.crop || null;
    state.pos = Math.min(moved.step.pos, Math.max(0, total() - 1));
    renderAll();
    setStatus(label);
  }

  const undo = () => restore(History.back, 'Undo');
  const redo = () => restore(History.forward, 'Redo');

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

  function setStatus(text, isError) {
    $('status').textContent = text;
    $('status').classList.toggle('error', !!isError);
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

  // The picture size of every export: the sequence's size at the chosen scale,
  // kept even because H.264 needs that.
  function outSize() {
    const { width, height } = size();
    const scale = Number($('export-scale').value) || 1;
    return { width: Math.max(2, Math.round(width * scale) & ~1), height: Math.max(2, Math.round(height * scale) & ~1) };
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
    g.strokeStyle = '#0f1115';
    g.strokeRect(kept.x - line * 1.5, kept.y - line * 1.5, kept.w + line * 3, kept.h + line * 3);
    g.strokeStyle = '#5fb3ff';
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
      $(id).value = total() ? String(values[id]) : ''; // always what is in use, also in the box just typed in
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
    $('trim-first').value = clip ? clip.first + 1 : '';
    $('trim-last').value = clip ? clip.last + 1 : '';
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
    // The fade in from the clip before: what was asked for, and what fits.
    const most = clip ? Seq.maxFade(state.clips, at.clip) : 0;
    const fade = clip ? Seq.fadeOf(state.clips, at.clip) : 0;
    const asked = clip ? clip.fade || 0 : 0;
    $('fade-frames').disabled = off || at.clip === 0 || most === 0;
    $('fade-frames').max = String(Math.max(most, 0));
    if (document.activeElement !== $('fade-frames')) $('fade-frames').value = clip ? String(asked) : '';
    $('fade-info').textContent = !clip ? 'Mixes the end of the clip before into the start of this one.'
      : at.clip === 0 ? 'The first clip has no clip before it to fade from.'
        : most === 0 ? 'One of the two clips is too short to share a frame.'
          : fade < asked ? 'Only ' + fade + ' fit: a fade is at most half of each of the two clips.'
            // two lines at most: with the colour box under it, a third line makes the column scroll
            : fade ? 'Fades in from the clip before over ' + fade + (fade === 1 ? ' frame' : ' frames') + '. The sequence is ' + fade + ' shorter.'
              : 'Mixes the end of the clip before into the start of this one. Up to ' + most + ' frames here.';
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

  function clipInfo(clip, index) {
    if (Seq.isHold(clip)) {
      const fadeIn = Seq.fadeOf(state.clips, index);
      return 'frame ' + (clip.first + 1) + ' of ' + clip.frames + ', held for ' + Seq.used(clip) + ' frames' + (fadeIn ? ', fades in over ' + fadeIn : '');
    }
    const whole = clip.first === 0 && clip.last === clip.frames - 1;
    const range = whole ? clip.frames + ' frames' : 'frames ' + (clip.first + 1) + ' to ' + (clip.last + 1) + ' of ' + clip.frames;
    const speed = Seq.speedOf(clip) === 1 ? '' : ', ' + Seq.speedOf(clip) * 100 + '% speed';
    const fade = Seq.fadeOf(state.clips, index);
    return range + speed + (clip.reverse ? ', backwards' : '') + (fade ? ', fades in over ' + fade + (fade === 1 ? ' frame' : ' frames') : '')
      + (clip.colour ? ', colour matched' : '');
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
    $('drop-hint').textContent = needs ? 'Drop ' + needs + ' here, or click Add clips' : 'Drop video clips here, or click Add clips';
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
      block.title = clip.source.name + ', ' + clipInfo(clip, i);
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
      info.textContent = clipInfo(clip, i);
      button.append(name, info);
      button.title = 'Go to the start of this clip';
      button.addEventListener('click', () => { stop(); setPos(starts[i]); });
      item.appendChild(button);
      list.appendChild(item);
    });
    if (focused >= 0 && list.children.length) {
      list.children[Math.min(focused, list.children.length - 1)].firstChild.focus();
    }

    const at = here();
    const none = !at || state.busy;
    $('btn-open').disabled = state.busy;
    $('btn-undo').disabled = state.busy || !history.undo.length;
    $('btn-redo').disabled = state.busy || !history.redo.length;
    $('fps').disabled = state.busy;
    $('btn-save-frame').disabled = none;
    $('btn-copy-frame').disabled = none;
    $('btn-play').disabled = none;
    $('btn-play').textContent = state.playing ? 'Stop' : 'Play';
    $('btn-to-start').disabled = none;
    $('btn-prev').disabled = none;
    $('btn-next').disabled = none;
    $('btn-duplicate').disabled = none;
    $('btn-out-back').disabled = none;
    $('btn-remove').disabled = none;

    const kind = EXPORTS[$('export-format').value] || EXPORTS.mp4;
    const problem = n ? kind.problem() : '';
    $('export-scale').disabled = none;
    $('export-format').disabled = state.busy;
    $('btn-export').disabled = none || !!problem;
    $('export-info').textContent = !n ? 'The whole sequence, at the frame rate above.' : problem || kind.info(n);
    trimShown = '';
    listShows = -1; // the list was rebuilt
    $('btn-save-project').disabled = none;
    $('btn-open-project').disabled = state.busy;
    // A project that waits for its video files can be left unopened instead.
    $('btn-open-project').textContent = state.pending ? 'Cancel project' : 'Open project';
    canvas.classList.toggle('cropping', state.cropping);
    renderCrop();
    renderFrame();
    drawThumbs();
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
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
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
    state.pos = n ? Math.min(n - 1, Math.max(0, Math.round(pos) || 0)) : 0;
    renderFrame();
  }

  // ---------- loading ----------

  function once(target, event, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(new Error('The video did not respond')); }, timeoutMs);
      const ok = () => { cleanup(); resolve(); };
      const fail = () => { cleanup(); reject(new Error('The browser could not read this video')); };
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
  function memoryInUse(clips) {
    const sources = clips ? new Set(clips.map((clip) => clip.source)) : live;
    let bytes = 0;
    for (const s of sources) bytes += s.frames.length * s.width * s.height * 4;
    return bytes;
  }

  // Decodes every frame of a file into memory by seeking to the middle of each frame.
  async function decode(file, onProgress) {
    let info = null;
    let settings = null;
    try {
      const bytes = await file.arrayBuffer();
      info = MP4.info(bytes);
      settings = Settings.parse(MP4.description(bytes));
    } catch (err) {
      // Not an MP4 this app can read: the frame rate box decides, below.
    }
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    const url = URL.createObjectURL(file);
    const frames = [];
    try {
      const ready = once(video, 'loadeddata', SEEK_TIMEOUT_MS);
      video.src = url;
      await ready;
      // A header is believed only when it fits how long the video plays (Seq.readPlan).
      const { count, rate, guessed } = Seq.readPlan(info, video.duration, fps());
      const bytes = count * video.videoWidth * video.videoHeight * 4;
      // Removed clips kept for undo give way before a new clip is turned down, but
      // only when that makes room: a clip that is too large anyway costs no undo steps.
      // What must stay whatever happens to the undo steps: the sequence, and the
      // files already read for a project that waits for the rest.
      const kept = state.clips.concat(state.pending ? state.pending.sources.map((source) => ({ source })) : []);
      const room = Seq.room(memoryInUse(), memoryInUse(kept), bytes, MEMORY_LIMIT);
      if (room === 'drop-history') dropHistory();
      if (room === 'too-large') {
        throw new Error('Too large to keep in memory (' + count + ' frames at ' + video.videoWidth + ' × ' + video.videoHeight + ')');
      }
      for (let n = 0; n < count; n++) {
        const seeked = once(video, 'seeked', SEEK_TIMEOUT_MS);
        video.currentTime = (n + 0.5) / rate;
        await seeked;
        frames.push(await createImageBitmap(video));
        onProgress(n + 1, count);
      }
      return { name: file.name, frames, width: video.videoWidth, height: video.videoHeight, fps: rate, guessed, settings };
    } catch (err) {
      frames.forEach((f) => f.close());
      throw err;
    } finally {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  }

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
          const source = await decode(file, (done, count) => setStatus('Reading ' + file.name + ': frame ' + done + ' of ' + count));
          live.add(source);
          pending.sources.push(source);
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
      setBusy(false);
      setStatus(['Opened ' + pending.name + ': ' + built.clips.length + (built.clips.length === 1 ? ' clip' : ' clips')].concat(notes).join('. '));
      return;
    }
    // A file with the wrong frame count is let go, so the right one can be read in its place.
    pending.sources = pending.sources.filter((s) => !built.wrong.some((line) => line.startsWith(s.name + ' ')));
    releaseUnused();
    setBusy(false);
    const ask = built.missing.length
      ? pending.name + ' needs ' + built.missing.join(', ') + '. Add ' + (built.missing.length === 1 ? 'it' : 'them') + ' with Add clips, or drop ' + (built.missing.length === 1 ? 'it' : 'them') + ' on the page'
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

  // Adds video files as clips. A project file among them (.json) is opened
  // instead, and the videos that come with it or after it go to the project.
  async function addFiles(files) {
    if (!files.length) return;
    if (state.busy) {
      setStatus('Busy with the job before. Add the files again when it is done.', true);
      return;
    }
    const projectFile = files.find((file) => /\.json$/i.test(file.name));
    if (projectFile) {
      try {
        const project = Project.parse(await projectFile.text());
        state.pending = { project, name: projectFile.name, sources: [] };
      } catch (err) {
        setStatus('Could not open ' + projectFile.name + ': ' + err.message, true);
        return;
      }
    }
    if (state.pending) {
      await fillProject(files.filter((file) => file !== projectFile));
      return;
    }
    stop();
    setBusy(true);
    const notes = [];
    const before = snapshot();
    let added = 0;
    for (const file of files) {
      try {
        const source = await decode(file, (done, count) => setStatus('Reading ' + file.name + ': frame ' + done + ' of ' + count));
        live.add(source);
        if (!state.clips.length && !source.guessed) setFps(source.fps);
        const { width, height } = size();
        if (state.clips.length && (source.width !== width || source.height !== height)) {
          notes.push(file.name + ' is ' + source.width + ' × ' + source.height + ' and is scaled to fit ' + width + ' × ' + height);
        }
        if (source.guessed) notes.push(file.name + ': frame count worked out from the frame rate box');
        state.clips = state.clips.concat({ source, frames: source.frames.length, first: 0, last: source.frames.length - 1, reverse: false });
        added++;
      } catch (err) {
        notes.push('Could not read ' + file.name + ': ' + err.message);
      }
    }
    if (added) remember(before);
    setBusy(false);
    const failed = notes.some((n) => n.startsWith('Could not'));
    setStatus(['Added ' + added + (added === 1 ? ' clip' : ' clips')].concat(notes).join('. '), failed);
  }

  // ---------- playback ----------

  function stop() {
    if (!state.playing) return;
    cancelAnimationFrame(state.playing.raf);
    state.playing = null;
    $('btn-play').textContent = 'Play';
  }

  function play() {
    const n = total();
    if (!n || state.busy) return;
    if (state.pos >= n - 1) state.pos = 0;
    const session = { startTime: performance.now(), startPos: state.pos, raf: 0 };
    state.playing = session;
    $('btn-play').textContent = 'Stop';
    const tick = (now) => {
      if (state.playing !== session) return;
      const count = total();
      let pos = session.startPos + Math.floor(((now - session.startTime) * fps()) / 1000);
      if (pos >= count) {
        if (!$('loop').checked) {
          setPos(count - 1);
          stop();
          return;
        }
        pos %= count;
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
    const name = baseName(clip.source.name) + '-frame' + String(at.frame + 1).padStart(3, '0') + '.png';
    return new Promise((resolve) => out.toBlob((blob) => resolve({ blob, name }), 'image/png'));
  }

  // Asks where a file goes. The save dialog only opens within a few seconds of a
  // click or key press, so an export asks before it starts working, not after.
  // Returns null when the dialog was cancelled.
  async function pickTarget(name, description, mime, ext) {
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: name,
          types: [{ description, accept: { [mime]: ['.' + ext] } }],
        });
        return { handle };
      } catch (err) {
        if (err.name === 'AbortError') return null;
        // No dialog to be had here: a plain download instead.
      }
    }
    return { download: name };
  }

  // Writes the file where pickTarget said, and returns what to call it in the
  // status line. A write that fails is thrown, not hidden behind a download.
  async function writeTarget(target, blob) {
    if (target.handle) {
      const w = await target.handle.createWritable();
      await w.write(blob);
      await w.close();
      return target.handle.name;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = target.download;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return target.download + ' to the downloads folder';
  }

  async function saveFrame() {
    if (state.busy) return;
    stop();
    const frame = await framePng();
    if (!frame || !frame.blob) return;
    try {
      const target = await pickTarget(frame.name, 'PNG image', 'image/png', 'png');
      if (target) setStatus('Saved ' + await writeTarget(target, frame.blob));
    } catch (err) {
      setStatus('Could not save the frame: ' + err.message, true);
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
        bitrate: Math.max(2000000, Math.round(width * height * rate * 0.8)),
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
        const timing = { timestamp: Math.round((i * 1e6) / rate), duration: Math.round(1e6 / rate) };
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
    const step = Math.max(1, Math.floor((n * width * height) / GIF_SAMPLE_PIXELS));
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
    const { grid } = sheetLayout();
    const layout = grid ? grid.cols + 'x' + grid.rows + '-' : '';
    return baseName(state.clips[0].source.name) + '-sheet-' + layout + total() + 'f-' + fps() + 'fps.' + kind.ext;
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

  // Runs one export: the save dialog first, then build() returns { blob, note }.
  // Nothing can change while it runs, so the name and the note still fit the file.
  async function runExport(name, build, description, mime, ext) {
    if (state.busy || !total()) return;
    stop();
    setBusy(true);
    let target = null;
    try {
      target = await pickTarget(name, description, mime, ext);
      if (!target) {
        setStatus('Export cancelled');
        return;
      }
      const made = await build();
      const saved = await writeTarget(target, made.blob);
      setStatus('Exported ' + saved + ' (' + made.note + ', ' + megabytes(made.blob.size) + ')');
    } catch (err) {
      // The save dialog creates a new file empty; a file that was there is left as
      // it was until the write is done.
      const left = target && target.handle ? '. If ' + target.handle.name + ' is a new file, it may be empty.' : '';
      setStatus('Export failed: ' + err.message + left, true);
    } finally {
      setBusy(false);
    }
  }

  // Saves the clip list as a project file. The videos are not in it: the file
  // names them, and asks for them when it is opened.
  async function saveProject() {
    if (state.busy || !total()) return;
    stop();
    const text = JSON.stringify(Project.make({ clips: state.clips, fps: fps(), crop: cropNow() }), null, 2);
    const name = baseName(state.clips[0].source.name) + '-project.json';
    try {
      const target = await pickTarget(name, 'Video Editor project', 'application/json', 'json');
      if (!target) return;
      const saved = await writeTarget(target, new Blob([text], { type: 'application/json' }));
      setStatus('Saved ' + saved + '. It holds the clip list, not the videos: keep the video files.');
    } catch (err) {
      setStatus('Could not save the project: ' + err.message, true);
    }
  }

  const megabytes = (bytes) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0) + ' MB';
  const framesNote = () => {
    const { width, height } = outSize();
    return total() + ' frames of ' + width + ' × ' + height + ' at ' + fps() + ' fps';
  };

  function exportVideo(format) {
    const kind = VIDEO_FORMATS[format];
    return runExport(baseName(state.clips[0].source.name) + '-edit.' + format, async () => ({
      blob: await buildVideo(format, (done, n) => setStatus('Encoding frame ' + done + ' of ' + n)),
      note: framesNote(),
    }), kind.label + ' video', kind.mime, format);
  }

  function exportGif() {
    return runExport(baseName(state.clips[0].source.name) + '-edit.gif', async () => ({
      blob: await buildGif((what, done, n) => setStatus(what + ' ' + done + ' of ' + n)),
      note: framesNote(),
    }), 'GIF animation', 'image/gif', 'gif');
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
    }, kind.label + ' image', kind.mime, kind.ext);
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
    return runExport(baseName(state.clips[0].source.name) + '-edit.webp', async () => ({
      blob: await buildWebp(lossless, (done, n) => setStatus('Encoding frame ' + done + ' of ' + n)),
      note: framesNote() + (lossless ? ', lossless' : ''),
    }), 'WebP animation', 'image/webp', 'webp');
  }

  const frameFileName = (i, n) => baseName(state.clips[0].source.name) + '-' + String(i + 1).padStart(Math.max(4, String(n).length), '0') + '.png';

  // Saves every frame of the sequence as its own PNG file in a folder the user
  // picks. The folder is asked for first, while the click still counts.
  async function exportFrames() {
    if (state.busy || !total()) return;
    if (!window.showDirectoryPicker) {
      setStatus('This browser cannot save into a folder. A sprite sheet holds the same frames in one file.', true);
      return;
    }
    stop();
    setBusy(true);
    let saved = 0;
    try {
      let folder;
      try {
        folder = await window.showDirectoryPicker({ mode: 'readwrite' });
      } catch (err) {
        if (err.name !== 'AbortError') throw err;
        setStatus('Export cancelled');
        return;
      }
      const n = total();
      const { width, height } = outSize();
      const sheet = new OffscreenCanvas(width, height);
      const ctx = sheet.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      for (let i = 0; i < n; i++) {
        const at = Seq.locate(state.clips, i);
        paintAt(ctx, 0, 0, width, height, at);
        const blob = await sheet.convertToBlob({ type: 'image/png' });
        const file = await folder.getFileHandle(frameFileName(i, n), { create: true });
        const w = await file.createWritable();
        await w.write(blob);
        await w.close();
        saved++;
        setStatus('Saving frame ' + saved + ' of ' + n);
      }
      setStatus('Exported ' + n + ' PNG files of ' + width + ' × ' + height + ' to ' + folder.name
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
  const EXPORTS = {
    mp4: { run: () => exportVideo('mp4'), problem: none, info: (n) => framesInfo(n) + ', H.264.' },
    webm: { run: () => exportVideo('webm'), problem: none, info: (n) => framesInfo(n) + ', VP9.' },
    webp: { run: () => exportWebp(false), problem: none, info: (n) => framesInfo(n) + '. Full colour, small files; loops forever.' },
    'webp-lossless': { run: () => exportWebp(true), problem: none, info: (n) => framesInfo(n) + '. Every pixel kept, large files; loops forever.' },
    gif: { run: exportGif, problem: () => Gif.rateProblem(fps()), info: (n) => framesInfo(n) + ', 256 colours; loops forever.' },
    frames: {
      run: exportFrames,
      problem: none,
      info: (n) => {
        const { width, height } = outSize();
        // A long clip name is cut here; the files get the whole name.
        const first = frameFileName(0, n);
        const shown = first.length > 28 ? first.slice(0, 12) + '...' + first.slice(-13) : first;
        return n + ' PNG files of ' + width + ' × ' + height + ' in a folder you choose, ' + shown + ' and up. Files with those names are replaced.';
      },
    },
    'sheet-png': { run: () => exportSheet('png'), problem: sheetProblem, info: sheetInfo },
    'sheet-webp': { run: () => exportSheet('webp'), problem: sheetProblem, info: (n) => sheetInfo(n) + ' Lossless.' },
  };

  // ---------- controls ----------

  $('btn-open').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', (ev) => {
    const files = Array.from(ev.target.files);
    ev.target.value = '';
    addFiles(files);
  });

  window.addEventListener('dragover', (ev) => { ev.preventDefault(); wrap.classList.add('dragover'); });
  window.addEventListener('dragleave', () => wrap.classList.remove('dragover'));
  window.addEventListener('drop', (ev) => {
    ev.preventDefault();
    wrap.classList.remove('dragover');
    addFiles(Array.from(ev.dataTransfer.files));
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

  $('btn-save-project').addEventListener('click', saveProject);
  $('btn-open-project').addEventListener('click', () => (state.pending ? cancelProject() : $('project-input').click()));
  $('project-input').addEventListener('change', (ev) => {
    const files = Array.from(ev.target.files);
    ev.target.value = '';
    addFiles(files);
  });

  // The Crop group open means the crop is being set: the picture shows all of itself.
  $('crop-group').addEventListener('toggle', () => {
    state.cropping = $('crop-group').open;
    dragCrop = null;
    renderAll();
  });
  for (const id of ['crop-x', 'crop-y', 'crop-w', 'crop-h']) {
    $(id).addEventListener('change', () => {
      const typed = ['crop-x', 'crop-y', 'crop-w', 'crop-h'].map((field) => $(field).value.trim());
      if (typed.some((v) => v === '' || !Number.isFinite(Number(v)))) {
        $(id).blur();
        renderAll();
        setStatus('The crop is four numbers of pixels. It is unchanged.');
        return;
      }
      setCrop({ x: Number(typed[0]), y: Number(typed[1]), w: Number(typed[2]), h: Number(typed[3]) });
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
    const typed = $('fade-frames').value.trim();
    $('fade-frames').blur();
    if (typed === '' || !Number.isFinite(Number(typed))) {
      trimShown = '';
      renderFrame();
      setStatus('A fade is a number of frames. It is unchanged.');
      return;
    }
    editCurrent((clip) => Seq.withFade(clip, Number(typed)));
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
    const before = at.clip > 0 ? state.clips[at.clip - 1] : null;
    const colour = before
      ? Colour.match(statsOf(clip.source.frames[Seq.ends(clip).first]), statsOf(frameImage(before, Seq.ends(before).last)))
      : null;
    editCurrent((c) => ({ ...c, colour }));
    trimShown = '';
    renderFrame(); // the box goes back to unticked when there was nothing to correct
    setStatus(colour ? 'Matched ' + clip.source.name + ' to the clip before: ' + Colour.describe(colour) + '.'
      : 'The two clips already match where they meet. Nothing was changed.');
  });
  $('hold-frames').addEventListener('input', renderHoldInfo);
  $('btn-hold').addEventListener('click', holdCurrent);

  $('btn-save-frame').addEventListener('click', saveFrame);
  $('btn-copy-frame').addEventListener('click', copyFrame);
  $('btn-export').addEventListener('click', () => (EXPORTS[$('export-format').value] || EXPORTS.mp4).run());
  $('export-format').addEventListener('change', renderAll);
  $('export-scale').addEventListener('change', renderAll);

  // ---------- strip ----------

  function stripPos(ev) {
    const box = strip.getBoundingClientRect();
    return Math.floor(((ev.clientX - box.left) / box.width) * total());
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

  // A number box and a drop-down use the arrow keys, letters and Ctrl+Z themselves.
  const typing = (ev) => (ev.target instanceof HTMLInputElement && ev.target.type === 'number')
    || ev.target instanceof HTMLSelectElement;
  // The controls that need Space for themselves.
  const wantsSpace = (ev) => (ev.target instanceof HTMLInputElement && ev.target.type === 'checkbox')
    || ev.target instanceof HTMLSelectElement || ev.target.tagName === 'SUMMARY';

  window.addEventListener('keydown', (ev) => {
    const ctrl = ev.ctrlKey || ev.metaKey;
    const key = ev.key.toLowerCase();
    if (ctrl && key === 's') {
      ev.preventDefault(); // never the browser's own Save page
      if (!state.busy && total()) saveFrame();
      return;
    }
    // Only a number box has an undo of its own to keep.
    if (ctrl && (key === 'z' || key === 'y') && !(ev.target instanceof HTMLInputElement && ev.target.type === 'number')) {
      ev.preventDefault();
      if (key === 'y' || ev.shiftKey) redo();
      else undo();
      return;
    }
    if (state.busy || !total()) return;
    if (ctrl && key === 'c' && !typing(ev) && !String(window.getSelection())) {
      ev.preventDefault();
      copyFrame();
      return;
    }
    if (ctrl || ev.altKey || typing(ev)) return;
    const step = ev.shiftKey ? 10 : 1;
    if (ev.key === 'ArrowLeft') { ev.preventDefault(); stop(); setPos(state.pos - step); }
    else if (ev.key === 'ArrowRight') { ev.preventDefault(); stop(); setPos(state.pos + step); }
    else if (ev.key === 'Home') { ev.preventDefault(); stop(); setPos(0); }
    else if (ev.key === 'End') { ev.preventDefault(); stop(); setPos(total() - 1); }
    else if (ev.key.toLowerCase() === 'i') $('btn-start-here').click();
    else if (ev.key.toLowerCase() === 'o') $('btn-end-here').click();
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

  // F1 opens the help page in a new tab, with or without clips loaded.
  window.addEventListener('keydown', (ev) => {
    if (ev.key !== 'F1') return;
    ev.preventDefault();
    $('btn-help').click();
  });

  // Space is play/stop wherever nothing else needs it: a tick box and a drop-down
  // with keyboard focus keep it, everything else gives it up. Swallowing both keydown and keyup keeps
  // a focused button from also being clicked.
  function onSpace(ev) {
    if (ev.code !== 'Space' || wantsSpace(ev)) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.type === 'keydown' && !ev.repeat && total() && !state.busy) state.playing ? stop() : play();
  }
  window.addEventListener('keydown', onSpace, true);
  window.addEventListener('keyup', onSpace, true);

  // For trying things from the console and in tests: load a clip without the file
  // dialog (needs http), and build the export without the save dialog.
  window.VideoEditor = {
    state,
    addFiles,
    addUrl: async (url, name) => addFiles([new File([await (await fetch(url)).blob()], name || url.split('/').pop())]),
    setPos,
    undo,
    redo,
    get history() { return history; },
    buildVideo,
    buildGif,
    buildSheet,
    buildWebp,
    framePng,
  };

  renderAll();
})();
