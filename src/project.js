// A project file: the clip list with its trims, speeds and holds, the frame
// rate and the crop, as JSON. The video files are not in it: a clip names its
// file, and the files are matched by name when the project is opened. No
// browser APIs, so the same file runs in the page and in node tests.
(function (root) {
  'use strict';

  const APP = 'video-editor';
  const VERSION = 1;
  const MAX_CLIPS = 2000;
  const STEPS = [1, 2, 4];
  const MAX_FADE = 600; // Seq.MAX_FADE; tests/project.test.js keeps the two alike
  const MAX_HOLD = 600; // Seq.MAX_HOLD, likewise

  const whole = (v) => Number.isInteger(v);

  // A colour correction is three gains and three offsets, within the limits
  // colour.js keeps (0.5 to 2, and 128 either way).
  const three = (list, lo, hi) => Array.isArray(list) && list.length === 3
    && list.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi);
  const colourOk = (c) => !!c && typeof c === 'object' && three(c.gain, 0.5, 2) && three(c.offset, -128, 128);

  // The project as an object ready for JSON. `clips` are the app's clips, each
  // with a `source` that has a `name`.
  function make({ clips, fps, crop }) {
    return {
      app: APP,
      version: VERSION,
      fps,
      crop: crop ? { x: crop.x, y: crop.y, w: crop.w, h: crop.h } : null,
      clips: clips.map((clip) => ({
        file: clip.source.name,
        frames: clip.frames,
        first: clip.first,
        last: clip.last,
        reverse: !!clip.reverse,
        step: clip.step || 1,
        times: clip.times || 1,
        hold: !!clip.hold,
        fade: Math.min(MAX_FADE, clip.fade || 0),
        // only a clip that has a colour correction carries one
        ...(clip.colour ? { colour: { gain: clip.colour.gain.slice(), offset: clip.colour.offset.slice() } } : {}),
      })),
    };
  }

  // Reads a project file's text. Throws an Error that says what is wrong, in
  // words for the status line. Everything is checked: the file may be anything.
  function parse(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch (err) {
      throw new Error('This is not a project file (it is not JSON)');
    }
    if (!data || typeof data !== 'object' || data.app !== APP || !Array.isArray(data.clips)) {
      throw new Error('This is not a Video Editor project file');
    }
    if (data.version !== VERSION) throw new Error('This project was saved by another version of the app (' + String(data.version).slice(0, 20) + ')');
    if (!data.clips.length) throw new Error('The project has no clips');
    if (data.clips.length > MAX_CLIPS) throw new Error('The project has too many clips');
    const clips = data.clips.map((c, i) => {
      const where = 'Clip ' + (i + 1) + ' in the project ';
      if (!c || typeof c !== 'object' || typeof c.file !== 'string' || !c.file) throw new Error(where + 'names no file');
      if (!whole(c.frames) || c.frames < 1) throw new Error(where + 'has no frame count');
      if (!whole(c.first) || !whole(c.last) || c.first < 0 || c.last >= c.frames || c.first > c.last) {
        throw new Error(where + 'uses frames that are not in its file');
      }
      const step = c.step === undefined ? 1 : c.step;
      const times = c.times === undefined ? 1 : c.times;
      if (!STEPS.includes(step) || !whole(times) || times < 1 || times > MAX_HOLD) throw new Error(where + 'has a speed this app does not know');
      const hold = c.hold === true;
      if (hold && c.first !== c.last) throw new Error(where + 'holds more than one frame');
      const fade = c.fade === undefined ? 0 : c.fade;
      if (!whole(fade) || fade < 0 || fade > MAX_FADE) throw new Error(where + 'has a fade this app does not know');
      const clip = { file: c.file.slice(0, 500), frames: c.frames, first: c.first, last: c.last, reverse: c.reverse === true, step, times, hold, fade };
      if (c.colour !== undefined && c.colour !== null) {
        if (!colourOk(c.colour)) throw new Error(where + 'has a colour correction this app does not know');
        clip.colour = { gain: c.colour.gain.slice(), offset: c.colour.offset.slice() };
      }
      return clip;
    });
    let crop = null;
    if (data.crop !== null && data.crop !== undefined) {
      const c = data.crop;
      if (typeof c !== 'object' || ![c.x, c.y, c.w, c.h].every((v) => whole(v) && v >= 0) || c.w < 2 || c.h < 2) {
        throw new Error('The project\'s crop is not a rectangle');
      }
      crop = { x: c.x, y: c.y, w: c.w, h: c.h };
    }
    const fps = typeof data.fps === 'number' && Number.isFinite(data.fps) ? data.fps : null;
    return { fps, crop, clips };
  }

  // The file names the project needs, each once, in the order they first appear.
  function files(project) {
    return Array.from(new Set(project.clips.map((clip) => clip.file)));
  }

  // The project's clips with their sources filled in from `sources` (objects
  // with `name` and `frames`, the decoded files at hand). Returns
  // { clips, missing, wrong }: `missing` are file names with no source, `wrong`
  // are sentences about files whose frame count is not the project's. `clips`
  // is null unless every clip found its file.
  function build(project, sources) {
    const byName = new Map();
    for (const source of sources) if (!byName.has(source.name)) byName.set(source.name, source);
    const missing = files(project).filter((name) => !byName.has(name));
    const wrong = [];
    // Every clip is checked, not one per file: two clips may name the same file
    // and disagree about how long it is.
    for (const clip of project.clips) {
      const source = byName.get(clip.file);
      if (!source || source.frames.length === clip.frames) continue;
      const line = clip.file + ' has ' + source.frames.length + ' frames, the project was made with ' + clip.frames;
      if (!wrong.includes(line)) wrong.push(line);
    }
    if (missing.length || wrong.length) return { clips: null, missing, wrong };
    const clips = project.clips.map((clip) => ({
      source: byName.get(clip.file),
      frames: clip.frames,
      first: clip.first,
      last: clip.last,
      reverse: clip.reverse,
      step: clip.step,
      times: clip.times,
      hold: clip.hold,
      fade: clip.fade,
      ...(clip.colour ? { colour: clip.colour } : {}),
    }));
    return { clips, missing, wrong };
  }

  const api = { make, parse, files, build };
  root.Project = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
