// The rules of Cut's Create (Kajiba's docs/cut-generate.md), where Wan 2.2 makes clips from a picture: the sizes and shapes, the
// length, how long it takes, what the progress says, and which clip of the sequence a try takes the place of. No browser APIs, so it
// runs in the page (src/create.js) and in node tests (tests/clip-form.test.js).
(function (root) {
  'use strict';

  const FPS = 16, STEPS = 4;
  const SIDE = 16, MIN_SIDE = 128, MAX_SIDE = 1664, MAX_AREA = 1280 * 720 * 1.1; // main/wan.js checks the same
  const MIN_SECONDS = 1, MAX_SECONDS = 5, MAX_COUNT = 9;

  // The sizes Wan was tried at (2026-12-13), and what 81 frames took on the graphics card they were tried on (an RTX 3080 Ti for
  // laptops, 16 GB). A shape that is not here has as many pixels as the area's 16:9.
  const AREAS = {
    small: { name: 'Small', seconds: 106, '16:9': [512, 288], '1:1': [384, 384] },
    medium: { name: 'Medium', seconds: 150, '16:9': [640, 368], '1:1': [480, 480] },
    large: { name: 'Large', seconds: 260, '16:9': [832, 480], '1:1': [624, 624] },
    hd: { name: '720p', seconds: 851, '16:9': [1280, 720], '1:1': [960, 960] },
  };
  const SHAPES = ['16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16'];
  const LOADING = 44; // seconds of each clip that go to the models, whatever its size and length

  const ratio = (shape) => { const [w, h] = shape.split(':'); return w / h; };
  const toSide = (n) => Math.min(MAX_SIDE, Math.max(MIN_SIDE, Math.round(n / SIDE) * SIDE));

  // The width and height of a shape in an area: [640, 368].
  function sizeOf(area, shape) {
    const a = AREAS[area];
    if (a[shape]) return a[shape].slice();
    const turned = shape.split(':').reverse().join(':');
    if (a[turned]) return a[turned].slice().reverse();
    const pixels = a['16:9'][0] * a['16:9'][1];
    return [toSide(Math.sqrt(pixels * ratio(shape))), toSide(Math.sqrt(pixels / ratio(shape)))];
  }

  // The area and the shape that give this size, or null for one typed by hand.
  function chosen(width, height) {
    for (const area of Object.keys(AREAS)) {
      for (const shape of SHAPES) {
        const [w, h] = sizeOf(area, shape);
        if (w === width && h === height) return { area, shape };
      }
    }
    return null;
  }

  // The shape nearest a picture's own.
  const shapeOf = (width, height) => SHAPES.reduce((best, s) => {
    const off = (x) => Math.abs(Math.log(ratio(x) / (width / height)));
    return off(s) < off(best) ? s : best;
  });

  // A side that was typed, as Wan takes it: a multiple of 16. Null: not a number.
  function side(text) {
    const n = Number(text);
    return String(text).trim() === '' || !Number.isFinite(n) ? null : toSide(n);
  }

  // Too large for Wan, in words, or ''.
  const tooLarge = (width, height) => (width * height > MAX_AREA ? width + ' × ' + height + ' is larger than Wan makes: at most about 1280 × 720 in all.' : '');

  const framesOf = (seconds) => Math.round(seconds * FPS / 4) * 4 + 1; // a multiple of four and one more, as Wan takes it

  // The part of a picture the clip shows, in its pixels: the middle, as large as the clip's shape allows.
  function cover(width, height, toWidth, toHeight) {
    const scale = Math.max(toWidth / width, toHeight / height), w = toWidth / scale, h = toHeight / scale;
    return { x: (width - w) / 2, y: (height - h) / 2, w, h };
  }

  // What the size does to the picture: nothing worth a word below one part in twenty-five (a 720p picture loses 2 % in 640 × 368).
  function sizeNote(picture, width, height) {
    if (!picture) return 'The shape follows the picture you choose.';
    const part = cover(picture.width, picture.height, width, height), gone = 1 - Math.min(part.w / picture.width, part.h / picture.height);
    if (gone < 0.04) return 'The picture’s own shape.';
    return 'The picture’s ' + (part.w / picture.width < part.h / picture.height ? 'left and right edges are' : 'top and bottom edges are') + ' cut off to fit.';
  }

  // What the sequence does to a clip that comes into it: its size (the crop's, when there is one) and its rate are the first clip's.
  // sequence: { width, height, fps, cropped }, or null when it is empty. '' when the clip plays as it was made.
  function fitNote(sequence, width, height) {
    if (!sequence) return '';
    const size = sequence.width + ' × ' + sequence.height, said = [];
    if (sequence.cropped) said.push('cropped to ' + size);
    else if (sequence.width !== width || sequence.height !== height) said.push('fitted to ' + size);
    if (sequence.fps !== FPS) said.push(sequence.fps + ' fps');
    return said.length ? 'In the sequence: ' + said.join(', ') : '';
  }

  // How long a clip takes, in seconds: between the sizes that were tried the time follows the pixels, and the part that is not loading
  // follows the length. `pace` is how this computer does against that, 1 until it has made a clip.
  function secondsFor(width, height, frames, pace = 1) {
    const points = Object.values(AREAS).map((a) => [a['16:9'][0] * a['16:9'][1], a.seconds]), pixels = width * height;
    const at = Math.max(1, Math.min(points.length - 1, points.findIndex(([p]) => p >= pixels) < 0 ? points.length - 1 : points.findIndex(([p]) => p >= pixels)));
    const [[p0, s0], [p1, s1]] = [points[at - 1], points[at]];
    const whole = Math.max(LOADING + 5, s0 + ((s1 - s0) * (pixels - p0)) / (p1 - p0));
    return (LOADING + ((whole - LOADING) * frames) / framesOf(MAX_SECONDS)) * pace;
  }

  // The pace after a clip that took `took` seconds. Within bounds, so that a computer that slept does not say hours for ever.
  const paceOf = (took, width, height, frames) => Math.min(20, Math.max(0.05, took / secondsFor(width, height, frames)));

  // "2 min 30 s", to the nearest ten seconds.
  function about(seconds) {
    const tens = Math.max(1, Math.round(seconds / 10));
    if (tens < 9) return tens * 10 + ' s';
    const minutes = Math.floor(tens / 6);
    return minutes >= 60 ? Math.round(minutes / 6) / 10 + ' h' : minutes + ' min' + (tens % 6 ? ' ' + (tens % 6) * 10 + ' s' : '');
  }

  // The line under Generate.
  function timeNote(one, count, measured) {
    const each = Math.max(1, Math.round(one / 10)) * 10; // the sum is of what is said for each
    return 'About ' + about(each) + (count > 1 ? ' each, ' + about(each * count) + ' for ' + count : '') + (measured ? ', as the last one went.' : ' on the graphics card it was tried on.');
  }

  // What the progress says from the runner's events (main/runner.js), or null for one that says nothing new.
  function doing(e, count) {
    const which = count > 1 ? 'Making clip ' + (e.run || 1) + ' of ' + count : 'Making the clip';
    if (e.type === 'queued') return e.position > 1 ? 'Waiting, ' + (e.position - 1) + ' before it' : 'Starting';
    if (e.type === 'start') return which + ': loading Wan';
    if (e.type === 'progress') return which + ': step ' + e.value + ' of ' + e.max + (e.value === e.max ? ', then its frames' : '');
    if (e.type === 'saving') return which + ': saving it';
    if (e.type === 'result' && e.run < count) return 'Making clip ' + (e.run + 1) + ' of ' + count + ': loading Wan';
    return null;
  }

  // How much is done and how long is left, from the time: { done (0 to 1), left (seconds, or null when it takes longer than reckoned) }.
  function clockOf(elapsed, one, count) {
    const all = one * count;
    return { done: Math.min(0.97, elapsed / all), left: elapsed < all ? all - elapsed : null };
  }

  // Why a clip could not be made, in words one can do something about.
  const failure = (message) => (/out of memory|allocation on device/i.test(message)
    ? 'The graphics card ran out of memory. Try a smaller size or a shorter clip' : 'Could not make the clip: ' + message);

  // Why Generate cannot be pressed, in words, or ''. missing: what ComfyUI lacks of Wan (null: not asked yet). While ComfyUI starts it
  // can be: the clip waits for it.
  function blocked({ engine, missing, picture, width, height }) {
    if (engine === 'missing' || engine === 'failed') return 'ComfyUI is not running: see the header.';
    if (missing && missing.length) return 'ComfyUI has not got ' + missing.join(', ') + '. Help says where they come from.';
    if (!picture) return 'Choose the picture it starts from.';
    return tooLarge(width, height) ? 'Make the size smaller.' : ''; // the line under Size says why
  }

  // The clips with `source` in the place of the one of `tries` that is there, with what was done to it kept: the tries of one run are
  // as long as each other. What was measured on the old one's colours goes. Null: none of the tries is in the sequence.
  function swap(clips, tries, source) {
    if (!clips.some((clip) => tries.includes(clip.source))) return null;
    return clips.map((clip) => {
      if (!tries.includes(clip.source) || clip.source === source) return clip;
      const next = { ...clip, source };
      delete next.colour;
      return next;
    });
  }

  // The seed a clip's own settings say (src/settings.js), or null.
  function seedOf(settings) {
    const found = ((settings && settings.params) || []).find((p) => p.key === 'Seed');
    return found && /^\d+$/.test(found.value) ? Number(found.value) : null;
  }

  const api = { FPS, STEPS, SIDE, MIN_SIDE, MAX_SIDE, MIN_SECONDS, MAX_SECONDS, MAX_COUNT, AREAS, SHAPES, sizeOf, chosen, shapeOf, side, tooLarge, framesOf, cover, sizeNote, fitNote, secondsFor, paceOf, about, timeNote, doing, clockOf, failure, blocked, swap, seedOf };
  root.CutClipForm = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
