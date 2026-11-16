/* global Seq, MP4, WebM, Gif */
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
    playing: null,
    busy: false,
  };

  const total = () => Seq.total(state.clips);
  const here = () => Seq.locate(state.clips, state.pos);
  const baseName = (name) => name.replace(/\.[^.]+$/, '') || 'video';

  function fps() {
    const v = Number($('fps').value);
    return v >= 1 && v <= 120 ? v : DEFAULT_FPS;
  }

  // The sequence's picture size: the first clip's, made even for H.264.
  function size() {
    const first = state.clips[0];
    if (!first) return { width: 0, height: 0 };
    return { width: first.source.width & ~1, height: first.source.height & ~1 };
  }

  function setStatus(text, isError) {
    $('status').textContent = text;
    $('status').classList.toggle('error', !!isError);
  }

  function setBusy(busy) {
    state.busy = busy;
    renderAll();
  }

  // ---------- drawing ----------

  // Draws a frame into the box at x, y: scaled to fit, centred, on black.
  function paint(ctx, x, y, width, height, bitmap) {
    ctx.fillStyle = '#000';
    ctx.fillRect(x, y, width, height);
    const scale = Math.min(width / bitmap.width, height / bitmap.height);
    const w = bitmap.width * scale;
    const h = bitmap.height * scale;
    ctx.drawImage(bitmap, x + (width - w) / 2, y + (height - h) / 2, w, h);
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

  function renderFrame() {
    const at = here();
    const n = total();
    if (at) {
      const { width, height } = size();
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const clip = state.clips[at.clip];
      paint(g, 0, 0, width, height, clip.source.frames[at.frame]);
      $('ro-frame').textContent = (state.pos + 1) + ' / ' + n;
      $('ro-clip-frame').textContent = (at.frame + 1) + ' / ' + clip.frames;
    } else {
      $('ro-frame').textContent = '-';
      $('ro-clip-frame').textContent = '-';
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
    });
    // These depend on which clip the playhead is in, so they follow every move.
    $('btn-up').disabled = state.busy || current <= 0;
    $('btn-down').disabled = state.busy || current < 0 || current === state.clips.length - 1;
    renderTrim(at);
  }

  let trimShown = '';

  function renderTrim(at) {
    const clip = at ? state.clips[at.clip] : null;
    const key = clip ? [at.clip, clip.first, clip.last, clip.reverse, clip.frames, state.busy].join() : 'none' + state.busy;
    if (key === trimShown) return;
    trimShown = key;
    const off = !clip || state.busy;
    $('scope').textContent = clip ? 'Applies to: ' + clip.source.name : 'Applies to: no clip';
    for (const id of ['trim-first', 'trim-last']) {
      $(id).disabled = off;
      $(id).max = clip ? clip.frames : 1;
    }
    $('trim-first').value = clip ? clip.first + 1 : '';
    $('trim-last').value = clip ? clip.last + 1 : '';
    $('reverse').checked = !!clip && clip.reverse;
    $('reverse').disabled = off;
    for (const id of ['btn-start-here', 'btn-end-here', 'btn-trim-reset']) $(id).disabled = off;
  }

  function clipInfo(clip) {
    const n = Seq.used(clip);
    const range = n === clip.frames ? clip.frames + ' frames' : 'frames ' + (clip.first + 1) + ' to ' + (clip.last + 1) + ' of ' + clip.frames;
    return range + (clip.reverse ? ', backwards' : '');
  }

  function renderAll() {
    const n = total();
    const { width, height } = size();
    $('drop-hint').hidden = n > 0;
    canvas.hidden = n === 0;
    $('file-name').textContent = n
      ? state.clips.length + (state.clips.length === 1 ? ' clip, ' : ' clips, ') + n + ' frames'
      : 'No clips loaded';
    $('ro-length').textContent = n ? (n / fps()).toFixed(2) + ' s' : '-';
    $('ro-size').textContent = n ? width + ' × ' + height : '-';

    const stripClips = $('strip-clips');
    const list = $('clip-list');
    stripClips.textContent = '';
    list.textContent = '';
    const starts = Seq.starts(state.clips);
    state.clips.forEach((clip, i) => {
      const block = document.createElement('div');
      block.className = 'strip-clip';
      block.style.flex = Seq.used(clip) + ' 0 0';
      block.textContent = clip.source.name;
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
      info.textContent = clipInfo(clip);
      button.append(name, info);
      button.addEventListener('click', () => { stop(); setPos(starts[i]); });
      item.appendChild(button);
      list.appendChild(item);
    });

    const at = here();
    const none = !at || state.busy;
    $('btn-open').disabled = state.busy;
    $('btn-save-frame').disabled = none;
    $('btn-copy-frame').disabled = none;
    $('btn-play').disabled = none;
    $('btn-play').textContent = state.playing ? 'Stop' : 'Play';
    $('btn-to-start').disabled = none;
    $('btn-prev').disabled = none;
    $('btn-next').disabled = none;
    $('btn-duplicate').disabled = none;
    $('btn-remove').disabled = none;

    const sheet = sheetLayout();
    $('export-scale').disabled = none;
    for (const id of ['btn-export-mp4', 'btn-export-webm', 'btn-export-gif']) $(id).disabled = none;
    for (const id of ['btn-export-sheet-png', 'btn-export-sheet-webp']) $(id).disabled = none || !sheet.grid;
    if (!n) {
      $('export-info').textContent = 'The whole sequence, at the frame rate above.';
      $('sheet-info').textContent = 'Every frame in one image, row by row.';
    } else {
      $('export-info').textContent = n + ' frames of ' + sheet.frameWidth + ' × ' + sheet.frameHeight + ' at ' + fps() + ' fps.';
      $('sheet-info').textContent = sheet.grid
        ? sheet.grid.cols + ' × ' + sheet.grid.rows + ' frames, image ' + sheet.grid.width + ' × ' + sheet.grid.height + '.'
        : 'Too large for one image at this scale. Pick a smaller scale.';
    }
    trimShown = '';
    renderFrame();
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

  function memoryInUse() {
    const sources = new Set(state.clips.map((clip) => clip.source));
    let bytes = 0;
    for (const s of sources) bytes += s.frames.length * s.width * s.height * 4;
    return bytes;
  }

  // Decodes every frame of a file into memory by seeking to the middle of each frame.
  async function decode(file, onProgress) {
    let info = null;
    try {
      info = MP4.info(await file.arrayBuffer());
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
      const rate = info ? info.fps : fps();
      const count = info ? info.frames : Math.max(1, Math.round(video.duration * rate));
      const bytes = count * video.videoWidth * video.videoHeight * 4;
      if (memoryInUse() + bytes > MEMORY_LIMIT) {
        throw new Error('Too large to keep in memory (' + count + ' frames at ' + video.videoWidth + ' × ' + video.videoHeight + ')');
      }
      for (let n = 0; n < count; n++) {
        const seeked = once(video, 'seeked', SEEK_TIMEOUT_MS);
        video.currentTime = (n + 0.5) / rate;
        await seeked;
        frames.push(await createImageBitmap(video));
        onProgress(n + 1, count);
      }
      return { name: file.name, frames, width: video.videoWidth, height: video.videoHeight, fps: rate, guessed: !info };
    } catch (err) {
      frames.forEach((f) => f.close());
      throw err;
    } finally {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  }

  async function addFiles(files) {
    if (state.busy || !files.length) return;
    stop();
    setBusy(true);
    const notes = [];
    let added = 0;
    for (const file of files) {
      try {
        const source = await decode(file, (done, count) => setStatus('Reading ' + file.name + ': frame ' + done + ' of ' + count));
        if (!state.clips.length && !source.guessed) $('fps').value = String(Math.round(source.fps * 100) / 100);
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
    const clips = state.clips.slice();
    clips[at.clip] = change(clips[at.clip], at.frame);
    state.clips = clips;
    state.pos = Seq.positionOf(clips, at.clip, at.frame);
    renderAll();
  }

  // Reorders or copies clips and keeps the playhead on the same clip and frame.
  function rearrange(change) {
    const at = here();
    if (!at || state.busy) return;
    stop();
    const clip = state.clips[at.clip];
    state.clips = change(state.clips, at.clip);
    const index = state.clips.indexOf(clip);
    state.pos = index >= 0 ? Seq.positionOf(state.clips, index, at.frame) : Math.min(state.pos, Math.max(0, total() - 1));
    renderAll();
  }

  function removeCurrent() {
    const at = here();
    if (!at || state.busy) return;
    stop();
    const clip = state.clips[at.clip];
    const start = Seq.starts(state.clips)[at.clip];
    state.clips = Seq.remove(state.clips, at.clip);
    if (!state.clips.some((c) => c.source === clip.source)) clip.source.frames.forEach((f) => f.close());
    state.pos = Math.min(start, Math.max(0, total() - 1));
    renderAll();
    setStatus('Removed ' + clip.source.name);
  }

  // Frame numbers are shown from 1. Seq.trim lets the end that changed win.
  function trimFromInputs() {
    editCurrent((clip) => Seq.trim(clip, Number($('trim-first').value) - 1, Number($('trim-last').value) - 1));
  }

  // ---------- frames out ----------

  function framePng() {
    const at = here();
    if (!at) return Promise.resolve(null);
    const clip = state.clips[at.clip];
    const bitmap = clip.source.frames[at.frame];
    const out = document.createElement('canvas');
    out.width = bitmap.width;
    out.height = bitmap.height;
    out.getContext('2d').drawImage(bitmap, 0, 0);
    const name = baseName(clip.source.name) + '-frame' + String(at.frame + 1).padStart(3, '0') + '.png';
    return new Promise((resolve) => out.toBlob((blob) => resolve({ blob, name }), 'image/png'));
  }

  async function saveBlob(blob, name, description, mime, ext) {
    if (window.showSaveFilePicker) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: name,
          types: [{ description, accept: { [mime]: ['.' + ext] } }],
        });
        const w = await handle.createWritable();
        await w.write(blob);
        await w.close();
        return handle.name;
      } catch (err) {
        if (err.name === 'AbortError') return null;
        // Otherwise fall back to a plain download below.
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return name;
  }

  async function saveFrame() {
    if (state.busy) return;
    stop();
    const frame = await framePng();
    if (!frame || !frame.blob) return;
    const saved = await saveBlob(frame.blob, frame.name, 'PNG image', 'image/png', 'png');
    if (saved) setStatus('Saved ' + saved);
  }

  async function copyFrame() {
    if (state.busy) return;
    stop();
    const frame = await framePng();
    if (!frame || !frame.blob) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': frame.blob })]);
      setStatus('Copied frame ' + (here().frame + 1) + ' to the clipboard');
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
    const ctx = sheet.getContext('2d');
    try {
      for (let i = 0; i < n; i++) {
        if (failure) throw failure;
        const at = Seq.locate(state.clips, i);
        paint(ctx, 0, 0, width, height, state.clips[at.clip].source.frames[at.frame]);
        const frame = new VideoFrame(sheet, { timestamp: Math.round((i * 1e6) / rate), duration: Math.round(1e6 / rate) });
        encoder.encode(frame, { keyFrame: i % KEY_FRAME_EVERY === 0 });
        frame.close();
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
      ? MP4.mux({ width, height, fps: rate, avcC, samples })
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
      paint(ctx, 0, 0, width, height, state.clips[at.clip].source.frames[at.frame]);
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
      paint(ctx, x, y, frameWidth, frameHeight, state.clips[at.clip].source.frames[at.frame]);
    }
    const blob = await sheet.convertToBlob({ type: kind.mime, quality: 1 });
    if (blob.type !== kind.mime) throw new Error('This browser cannot write ' + kind.label + ' images');
    const name = baseName(state.clips[0].source.name) + '-sheet-' + grid.cols + 'x' + grid.rows + '-' + n + 'f-' + fps() + 'fps.' + kind.ext;
    return { blob, name, grid, frameWidth, frameHeight };
  }

  // Runs one export: build() returns { blob, name, note }, then the save dialog.
  async function runExport(build, description, mime, ext) {
    if (state.busy || !total()) return;
    stop();
    setBusy(true);
    try {
      const made = await build();
      const saved = await saveBlob(made.blob, made.name, description, mime, ext);
      setStatus(saved ? 'Exported ' + saved + ' (' + made.note + ', ' + megabytes(made.blob.size) + ')' : 'Export cancelled');
    } catch (err) {
      setStatus('Export failed: ' + err.message, true);
    } finally {
      setBusy(false);
    }
  }

  const megabytes = (bytes) => (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0) + ' MB';
  const framesNote = () => {
    const { width, height } = outSize();
    return total() + ' frames of ' + width + ' × ' + height + ' at ' + fps() + ' fps';
  };

  function exportVideo(format) {
    const kind = VIDEO_FORMATS[format];
    return runExport(async () => ({
      blob: await buildVideo(format, (done, n) => setStatus('Encoding frame ' + done + ' of ' + n)),
      name: baseName(state.clips[0].source.name) + '-edit.' + format,
      note: framesNote(),
    }), kind.label + ' video', kind.mime, format);
  }

  function exportGif() {
    return runExport(async () => ({
      blob: await buildGif((what, done, n) => setStatus(what + ' ' + done + ' of ' + n)),
      name: baseName(state.clips[0].source.name) + '-edit.gif',
      note: framesNote(),
    }), 'GIF animation', 'image/gif', 'gif');
  }

  function exportSheet(format) {
    const kind = SHEET_FORMATS[format];
    return runExport(async () => {
      setStatus('Building the sprite sheet');
      const sheet = await buildSheet(format);
      return {
        blob: sheet.blob,
        name: sheet.name,
        note: sheet.grid.cols + ' columns, ' + sheet.grid.rows + ' rows, ' + total() + ' frames of ' + sheet.frameWidth + ' × ' + sheet.frameHeight,
      };
    }, kind.label + ' image', kind.mime, kind.ext);
  }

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
  $('fps').addEventListener('change', renderAll);

  $('btn-up').addEventListener('click', () => rearrange((clips, i) => Seq.move(clips, i, i - 1)));
  $('btn-down').addEventListener('click', () => rearrange((clips, i) => Seq.move(clips, i, i + 1)));
  $('btn-duplicate').addEventListener('click', () => rearrange((clips, i) => Seq.duplicate(clips, i)));
  $('btn-remove').addEventListener('click', removeCurrent);

  $('trim-first').addEventListener('change', trimFromInputs);
  $('trim-last').addEventListener('change', trimFromInputs);
  $('btn-start-here').addEventListener('click', () => editCurrent((clip, frame) => Seq.startAt(clip, frame)));
  $('btn-end-here').addEventListener('click', () => editCurrent((clip, frame) => Seq.endAt(clip, frame)));
  $('btn-trim-reset').addEventListener('click', () => editCurrent((clip) => Seq.trim(clip, 0, clip.frames - 1)));
  $('reverse').addEventListener('change', () => editCurrent((clip) => ({ ...clip, reverse: $('reverse').checked })));

  $('btn-save-frame').addEventListener('click', saveFrame);
  $('btn-copy-frame').addEventListener('click', copyFrame);
  $('btn-export-mp4').addEventListener('click', () => exportVideo('mp4'));
  $('btn-export-webm').addEventListener('click', () => exportVideo('webm'));
  $('btn-export-gif').addEventListener('click', exportGif);
  $('btn-export-sheet-png').addEventListener('click', () => exportSheet('png'));
  $('btn-export-sheet-webp').addEventListener('click', () => exportSheet('webp'));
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

  const typing = (ev) => ev.target instanceof HTMLInputElement && ev.target.type === 'number';

  window.addEventListener('keydown', (ev) => {
    if (state.busy || !total()) return;
    const ctrl = ev.ctrlKey || ev.metaKey;
    if (ctrl && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      saveFrame();
      return;
    }
    if (ctrl && ev.key.toLowerCase() === 'c' && !typing(ev) && !String(window.getSelection())) {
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

  // Space is always play/stop, whatever has focus. Swallowing both keydown and
  // keyup keeps a focused button from also being clicked.
  function onSpace(ev) {
    if (ev.code !== 'Space') return;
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
    buildVideo,
    buildGif,
    buildSheet,
    framePng,
  };

  renderAll();
})();
