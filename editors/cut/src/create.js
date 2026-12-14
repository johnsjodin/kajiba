// Cut's Create (Kajiba's docs/cut-generate.md, the mockup cut-create.html): the panel where Wan 2.2 makes clips from a picture, with
// ComfyUI as its engine. The rules are src/clip-form.js; the graph and the file are the main process's (main/wan.js). What it does to
// the sequence goes through the few things src/app.js hands it (attach), so that undo, memory and playing stay in one place. One
// run is several tries: the first goes last in the sequence, and a click on another puts that one there instead.
(function (root) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const Form = root.CutClipForm;
  const comfy = root.kajiba && root.kajiba.comfy;

  const STORE = 'cut-create'; // what the form held, and how fast this computer is
  const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'];
  const isPicture = (file) => /^image\//.test(file.type) || PICTURES.some((ext) => file.name.toLowerCase().endsWith('.' + ext));

  const stored = (() => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } })();
  const keep = () => { try { localStorage.setItem(STORE, JSON.stringify(stored)); } catch { /* full or off: not kept */ } };

  let app = null;       // what src/app.js hands over
  let engine = null;    // ComfyUI's state, as the main process sends it
  let missing = null;   // what ComfyUI lacks of Wan, in words; null until it has said
  let picture = null;   // the first frame: { bitmap, width, height, name }
  let size = Form.sizeOf('medium', '16:9');
  let area = 'medium';  // kept when a picture of another shape comes
  let job = null;       // the job running: { id, count, seen, one, started, clipFrom, width, height, frames, project, tries, cancelling }
  let waiting = false;  // Generate was pressed while ComfyUI started
  let tries = [];       // the clips of the last run that made one: { source, seed, file }
  let arriving = Promise.resolve(); // the clips are read one at a time, in the order they were made

  const creating = () => document.body.dataset.mode === 'create';
  const ready = () => !!engine && engine.state === 'ready';
  const frames = () => Form.framesOf(Number($('cg-secs').value));
  const count = () => Number($('cg-count').value) || 1;
  const pace = () => (stored.pace > 0 ? stored.pace : 1);

  // --- The mode and the engine ------------------------------------------------------------------------------------------------

  function setMode(mode) {
    const on = mode === 'create';
    document.body.dataset.mode = mode;
    $('mode-edit').setAttribute('aria-pressed', String(!on));
    $('mode-create').setAttribute('aria-pressed', String(on));
    if (on) {
      $('crop-group').open = false; // it shows the picture uncropped while it is open
      if (!engine) startEngine();
      else if (ready() && missing && missing.length) askFiles(); // they may have come since
    }
    app.render(); // the picture and the strip have another width
  }

  // ComfyUI starts the first time Create shows, not when Cut opens: most who open Cut come to edit.
  function startEngine() {
    showEngine({ state: 'starting' });
    comfy.start().then(showEngine, (err) => showEngine({ state: 'failed', message: String(err && err.message) }));
  }

  function showEngine(state) {
    const was = ready();
    engine = state;
    const said = root.KajibaEngine.describe(state, 'Cut'), chip = $('cg-engine');
    chip.hidden = !said;
    if (said) {
      chip.textContent = said.text;
      chip.title = said.title;
      chip.className = 'engine ' + said.look;
    }
    $('cg-engine-start').hidden = !(said && said.again);
    if (!ready()) missing = null;
    else if (!was) askFiles();
    if (!ready() && state.state !== 'starting') waiting = false;
    renderForm();
  }

  async function askFiles() {
    try {
      missing = (await comfy.clipFiles()).missing;
    } catch (err) {
      waiting = false;
      app.say('Could not ask ComfyUI for Wan’s files: ' + err.message, true);
    }
    const go = waiting;
    waiting = false;
    renderForm();
    if (go) generate();
  }

  // --- The picture --------------------------------------------------------------------------------------------------------------

  async function takePicture(blob, name) {
    let bitmap;
    try {
      bitmap = await createImageBitmap(blob);
    } catch {
      app.say('Could not read ' + name + ' as a picture', true);
      return;
    }
    if (picture) picture.bitmap.close();
    picture = { bitmap, width: bitmap.width, height: bitmap.height, name };
    size = Form.sizeOf(area, Form.shapeOf(bitmap.width, bitmap.height));
    renderForm();
    app.say('The clip starts from ' + name);
  }

  async function openPicture() {
    try {
      const [file] = await root.kajiba.files.open({ title: 'Open the picture the clip starts from', filters: [{ name: 'Pictures', extensions: PICTURES }] });
      if (file) await takePicture(new Blob([file.data]), file.name);
    } catch (err) {
      app.say('Could not open the picture: ' + err.message, true);
    }
  }

  // The picture Bloom sent (its Send to Cut): its file, which Bloom asked the main process to let Cut read.
  async function fromBloom() {
    const url = new URL(location.href);
    if (!url.searchParams.has('create')) return;
    url.searchParams.delete('create');
    root.history.replaceState(null, '', url);
    const file = sessionStorage.getItem('kajiba-to-cut');
    sessionStorage.removeItem('kajiba-to-cut');
    setMode('create');
    if (!file) return;
    try {
      await takePicture(new Blob([await root.kajiba.files.read(file)]), file.split(/[\\/]/).pop());
    } catch (err) {
      app.say('Could not read the picture from Bloom: ' + err.message, true);
    }
  }

  // The picture among dropped files becomes the first frame while Create shows; the files that are left come back.
  function takeDropped(files) {
    const found = creating() ? files.find(isPicture) : null;
    if (found) takePicture(found, found.name);
    return found ? files.filter((f) => !isPicture(f)) : files;
  }

  // A frame's box: the picture, or a line saying what is there instead.
  function showFrame(id, shown, empty) {
    const box = $(id);
    if (!shown) { box.textContent = empty; return; }
    const [w, h] = size, scale = Math.min(box.clientWidth / w, box.clientHeight / h), dpr = root.devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale * dpr));
    canvas.height = Math.max(1, Math.round(h * scale * dpr));
    canvas.style.width = w * scale + 'px';
    canvas.setAttribute('aria-hidden', 'true'); // its name stands over it
    draw(canvas);
    box.replaceChildren(canvas);
  }

  // The picture as the clip will have it: its middle, in the clip's shape.
  function draw(canvas) {
    const ctx = canvas.getContext('2d'), part = Form.cover(picture.width, picture.height, size[0], size[1]);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture.bitmap, part.x, part.y, part.w, part.h, 0, 0, canvas.width, canvas.height);
  }

  function firstFrame() {
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = size;
    draw(canvas);
    return canvas.toDataURL('image/png');
  }

  // --- The form -----------------------------------------------------------------------------------------------------------------

  function renderForm() {
    const loop = $('cg-loop').checked, now = Form.chosen(size[0], size[1]);
    $('cg-first-label').textContent = $('cg-first-label').title = picture ? 'First frame: ' + picture.name : 'First frame';
    $('cg-last-label').textContent = loop ? 'Last frame: the same' : 'Last frame';
    if (creating()) { // a box in a hidden panel has no size to draw in
      showFrame('cg-first', picture, 'Drop a picture here, or paste one');
      showFrame('cg-last', loop && picture, loop ? 'The first frame' : 'None: Wan decides how it ends');
    }
    $('cg-frame-shown').disabled = !app.hasClips();
    $('cg-seed-take').disabled = !app.hasClips();
    for (const b of $('cg-area').children) b.setAttribute('aria-pressed', String(!!now && b.dataset.area === now.area));
    for (const b of $('cg-shape').children) b.setAttribute('aria-pressed', String(!!now && b.dataset.shape === now.shape));
    for (const [id, v] of [['cg-w', size[0]], ['cg-h', size[1]]]) if (document.activeElement !== $(id)) $(id).value = String(v);
    $('cg-size-note').textContent = Form.tooLarge(size[0], size[1]) || Form.sizeNote(picture, size[0], size[1]);
    $('cg-fit-note').textContent = $('cg-fit-note').title = Form.fitNote(app.sequence(), size[0], size[1]);
    $('cg-secs-out').textContent = $('cg-secs').value + ' s, ' + frames() + ' frames';
    $('cg-secs').setAttribute('aria-valuetext', $('cg-secs-out').textContent);

    const why = Form.blocked({ engine: engine && engine.state, missing, picture, width: size[0], height: size[1] });
    $('cg-time').textContent = why || Form.timeNote(Form.secondsFor(size[0], size[1], frames(), pace()), count(), !!stored.pace);
    const run = $('cg-run');
    const busy = making();
    run.textContent = busy ? (job && job.cancelling ? 'Cancelling' : 'Cancel') : 'Generate';
    run.className = busy ? 'stops ic-text ic-stop' : 'primary ic-text ic-sparkle';
    run.title = busy ? 'Stop (Escape). The clips that are done stay' : 'Make the clip (Ctrl+Enter)';
    run.disabled = !busy && !!why; // never while it runs: a button that is turned off loses the keyboard's focus
    run.setAttribute('aria-disabled', String(!!job && (job.cancelling || !job.id)));
    $('cg-count').disabled = busy;
    renderProgress();
  }

  // A box that put right what was typed says so.
  const changed = (typed, took, rule) => { if (typed.trim() !== took) app.say(rule + ': it is ' + took + ' now'); };

  function store() {
    Object.assign(stored, { prompt: $('cg-prompt').value, seconds: Number($('cg-secs').value), loop: $('cg-loop').checked, area });
    keep();
  }

  // --- The job ------------------------------------------------------------------------------------------------------------------

  const making = () => !!job || waiting;

  // A number typed and not left yet counts (UX review 2026-12-13-9, M1).
  const takeBoxes = () => { for (const id of ['cg-w', 'cg-h', 'cg-seed', 'cg-count']) $(id).dispatchEvent(new Event('change')); };

  function generate() {
    if (making()) return;
    takeBoxes();
    if ($('cg-run').disabled) return;
    if (!ready() || !missing) {
      waiting = true;
      renderForm();
      return;
    }
    const [width, height] = size, n = count(), length = frames(), seed = Number($('cg-seed').value);
    store();
    const now = performance.now();
    job = { id: 0, count: n, seen: { type: 'queued' }, one: Form.secondsFor(width, height, length, pace()), started: now, clipFrom: now, width, height, frames: length, project: app.project(), tries: [], cancelling: false };
    app.render(); // the block for the clip on its way
    comfy.run({
      kind: 'video', values: { prompt: $('cg-prompt').value.trim(), seed, width, height, frames: length },
      images: { first: firstFrame() }, loop: $('cg-loop').checked, from: picture.name, count: n,
    }).then((id) => { if (job) { job.id = id; renderForm(); } }, (err) => ended(Form.failure(err.message), true));
  }

  function cancel() {
    if (waiting) {
      waiting = false;
      renderForm();
      return;
    }
    if (!job || !job.id || job.cancelling) return;
    job.cancelling = true;
    comfy.cancel(job.id);
    renderForm();
  }

  function ended(text, error) {
    job = null;
    app.render();
    app.say(text, error);
  }

  function heard(e) {
    if (!job || e.kind !== 'video') return;
    if (Form.doing(e, job.count)) job.seen = e;
    if (e.type === 'start') job.clipFrom = performance.now();
    if (e.type === 'result') {
      const now = performance.now();
      stored.pace = Form.paceOf((now - job.clipFrom) / 1000, job.width, job.height, job.frames);
      keep();
      // The clips left take as long as this one did.
      job.one = (now - job.started) / 1000 / e.run;
      job.clipFrom = now;
      const of = job;
      arriving = arriving.then(() => take(e, of));
    }
    if (e.type === 'done') arriving.then(() => ended('Made ' + job.count + (job.count === 1 ? ' clip' : ' clips') + (job.said ? '. ' + job.said : '')));
    else if (e.type === 'cancelled') arriving.then(() => ended(job.tries.length ? 'Cancelled. The clips that were done are kept' : 'Cancelled'));
    else if (e.type === 'error') arriving.then(() => ended(Form.failure(e.message), true));
    else renderForm();
  }

  // A clip that is done: read like any other file, kept as a try, and the first one of the run put last in the sequence. Not in
  // another project's, when one was opened meanwhile: there it is only a try (UX review 2026-12-13-9, M3).
  async function take(e, of) {
    const name = e.file.split(/[\\/]/).pop();
    try {
      const source = await app.read(e.file, name);
      of.tries.push({ source, seed: e.seed, file: e.file });
      if (of.tries.length === 1) {
        tries = of.tries;
        await app.free(); // an export goes on with the sequence it has
        if (app.project() === of.project) {
          of.said = Form.fitNote(app.sequence(), of.width, of.height);
          app.append(source, creating() && !app.playing());
        } else {
          of.said = 'Saved in ' + (of.project || 'the Pictures folder') + ', and not put in this project';
          app.render();
        }
      } else app.render();
      app.say('Made ' + name + (of.said ? '. ' + of.said : ''));
    } catch (err) {
      app.say('Could not read ' + e.file + ', where the clip is saved: ' + err.message, true);
    }
  }

  let ticking = null;
  function renderProgress() {
    $('cg-progress').hidden = !making();
    if (waiting) {
      $('cg-doing').textContent = 'Waits for ComfyUI to start';
      $('cg-left').textContent = '';
      $('cg-bar').style.setProperty('--done', '0%');
    }
    if (job && !ticking) ticking = setInterval(renderProgress, 1000);
    if (!job && ticking) { clearInterval(ticking); ticking = null; }
    if (!job) return;
    const elapsed = (performance.now() - job.started) / 1000, at = Form.clockOf(elapsed, job.one, job.count);
    const text = job.cancelling ? 'Cancelling' : Form.doing(job.seen, job.count);
    if ($('cg-doing').textContent !== text) $('cg-doing').textContent = text; // read out only when it is new
    $('cg-left').textContent = root.KajibaEngine.timeLine(elapsed * 1000, at.left === null ? null : at.left * 1000);
    $('cg-bar').style.setProperty('--done', at.done * 100 + '%');
    $('strip-coming').title = text + '. ' + $('cg-left').textContent; // all that Edit shows of it
  }

  // --- The tries ----------------------------------------------------------------------------------------------------------------

  const chosenTry = () => tries.findIndex((t) => app.uses(t.source));

  function choose(i) {
    if (!tries[i] || app.busy()) return;
    app.swap(tries.map((t) => t.source), tries[i].source);
    app.play();
  }

  function renderTries() {
    const row = $('cg-tries'), had = [...row.children].indexOf(document.activeElement), at = chosenTry();
    row.replaceChildren(...tries.map((t, i) => {
      const b = document.createElement('button'), shot = document.createElement('canvas'), last = t.source.frames[t.source.frames.length - 1];
      b.className = 'cg-try';
      b.dataset.number = String(i + 1);
      b.title = 'Try ' + (i + 1) + ', seed ' + t.seed + ', saved as ' + t.file + (i === at ? '. It is in the sequence; click to play it' : at < 0 ? '. Click to put it last in the sequence' : '. Click to put it in the sequence, in the place of try ' + (at + 1));
      b.setAttribute('aria-label', 'Try ' + (i + 1) + ', seed ' + t.seed);
      if (i === at) b.setAttribute('aria-current', 'true');
      // How it ends: they all begin the same. All of it, also of a standing one.
      const scale = Math.min(194 / last.width, 112 / last.height);
      shot.width = Math.round(last.width * scale);
      shot.height = Math.round(last.height * scale);
      shot.getContext('2d').drawImage(last, 0, 0, shot.width, shot.height);
      b.append(shot);
      b.addEventListener('click', () => choose(i));
      return b;
    }));
    if (had >= 0 && row.children[had]) row.children[had].focus();
    $('cg-tries-note').textContent = !tries.length ? '' : at < 0 ? 'None is in the sequence' : 'Try ' + (at + 1) + ' is in the sequence';
  }

  // --- What app.js asks for -------------------------------------------------------------------------------------------------------

  // Drawn again with the sequence (app.js renderAll).
  function render() {
    if (!app) return;
    renderForm();
    renderTries();
  }

  function attach(host) {
    app = host;
    if (!comfy) return;
    $('mode-edit').addEventListener('click', () => setMode('edit'));
    $('mode-create').addEventListener('click', () => setMode('create'));
    $('cg-engine-start').addEventListener('click', () => {
      startEngine();
      $($('cg-run').disabled ? 'cg-open' : 'cg-run').focus(); // the button itself goes
    });
    comfy.onState((state) => { if (engine) showEngine(state); });
    comfy.onJob(heard);

    if (Form.AREAS[stored.area]) area = stored.area;
    size = Form.sizeOf(area, '16:9');
    $('cg-prompt').value = typeof stored.prompt === 'string' ? stored.prompt : '';
    if (stored.seconds >= Form.MIN_SECONDS && stored.seconds <= Form.MAX_SECONDS) $('cg-secs').value = String(stored.seconds);
    $('cg-loop').checked = stored.loop === true;

    $('cg-frame-shown').addEventListener('click', async () => {
      app.stop();
      const frame = await app.frameShown();
      if (frame) await takePicture(frame.blob, frame.name);
    });
    $('cg-open').addEventListener('click', openPicture);
    $('cg-loop').addEventListener('change', () => { store(); renderForm(); });
    $('cg-prompt').addEventListener('change', store);
    $('cg-secs').addEventListener('input', () => { store(); renderForm(); });
    $('cg-count').addEventListener('input', renderForm);
    $('cg-count').addEventListener('change', () => {
      const n = Math.round(Number($('cg-count').value));
      const took = String(Math.min(Form.MAX_COUNT, Math.max(1, n || 1)));
      changed($('cg-count').value, took, 'Count is from 1 to ' + Form.MAX_COUNT);
      $('cg-count').value = took;
      renderForm();
    });
    $('cg-area').addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      const now = Form.chosen(size[0], size[1]);
      area = b.dataset.area;
      size = Form.sizeOf(area, now ? now.shape : Form.shapeOf(size[0], size[1]));
      store();
      renderForm();
    });
    $('cg-shape').addEventListener('click', (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      size = Form.sizeOf(area, b.dataset.shape);
      renderForm();
    });
    for (const [id, i] of [['cg-w', 0], ['cg-h', 1]]) {
      $(id).addEventListener('change', () => {
        const n = Form.side($(id).value);
        if (n !== null) size[i] = n;
        changed($(id).value, String(size[i]), (i ? 'Height' : 'Width') + ' is from ' + Form.MIN_SIDE + ' to ' + Form.MAX_SIDE + ' in steps of ' + Form.SIDE);
        $(id).value = String(size[i]);
        renderForm();
      });
    }
    $('cg-seed').addEventListener('change', () => {
      if (/^(-1|\d{1,15})$/.test($('cg-seed').value.trim())) return;
      changed($('cg-seed').value, '-1', 'Seed is a whole number, at most 15 digits, or -1 for a new one each time');
      $('cg-seed').value = '-1';
    });
    $('cg-seed-new').addEventListener('click', () => { $('cg-seed').value = '-1'; });
    $('cg-seed-take').addEventListener('click', () => {
      const seed = Form.seedOf(app.settings());
      if (seed === null) app.say('The current clip’s file says no seed');
      else $('cg-seed').value = String(seed);
    });
    // The second click of a double click would cancel what the first began.
    $('cg-run').addEventListener('click', (ev) => { if (ev.detail <= 1) (making() ? cancel : generate)(); });
    root.addEventListener('paste', (ev) => {
      const file = creating() && [...ev.clipboardData.files].find(isPicture);
      if (!file) return; // text goes where it is pasted
      ev.preventDefault();
      takePicture(file, file.name || 'the pasted picture');
    });
  }

  const api = {
    attach, render, fromBloom, takeDropped, creating, generate, cancel,
    making,
    // What leaving Cut would stop (shared/leave.js).
    running: () => (job ? { title: job.count - job.tries.length > 1 ? 'Stop making the clips?' : 'Stop making the clip?', text: 'A clip is being made, and leaving Cut stops it. The clips that are done are saved.' } : null),
    // The frames of the clip on its way that the sequence has no clip for yet, 0 when there is none.
    coming: () => (job && !job.tries.length ? job.frames : 0),
    // The tries stay in memory while their row shows them, also those that are not in the sequence.
    sources: () => tries.concat(job ? job.tries : []).map((t) => t.source),
  };
  root.CutCreate = api;
})(window);
