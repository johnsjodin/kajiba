// A project file: the clip list with its trims, speeds and holds, the frame
// rate and the crop, as JSON. The video files are not in it. Cut's own project
// (version 2, `app: 'cut'`) lives in a project's video/ folder as project.json,
// and each clip names its file there with the file's fingerprint (name, size,
// SHA-256), so a file that was swapped under the same name is noticed. A file
// from the Video Editor (version 1) names its files only, and they are matched
// by name and frame count. No browser APIs, so the same file runs in the page
// and in node tests.
(function (root) {
  'use strict';

  // The limits are the editor's own: speeds, holds and fades from seq.js, colour
  // corrections from colour.js (in the page they are loaded before this file).
  const Seq = root.Seq || require('./seq.js');
  const Colour = root.Colour || require('./colour.js');

  const APP = 'cut';
  const VERSION = 2;
  const OLD_APP = 'video-editor'; // Video Editor's project files, before Kajiba
  const OLD_VERSION = 1;
  const MAX_CLIPS = 2000;
  const MAX_NAME = 120; // what a file name in a project folder may be (main/files.js)

  const whole = (v) => Number.isInteger(v);

  // A file's fingerprint as the project keeps it.
  const printOf = (p) => ({ name: p.name, size: p.size, sha256: p.sha256 });
  const isPrint = (p) => !!p && typeof p === 'object' && typeof p.name === 'string' && p.name.length > 0
    && p.name.length <= MAX_NAME && !/[\\/]/.test(p.name) && whole(p.size) && p.size >= 0
    && typeof p.sha256 === 'string' && /^[0-9a-f]{64}$/.test(p.sha256);

  // The project as an object ready for JSON. `clips` are the app's clips, each
  // with a `source`; `printFor(source)` is that source's file in the project
  // folder, as projects.copyIn gave it ({ name, size, sha256 }).
  function make({ clips, fps, crop, printFor }) {
    return {
      app: APP,
      version: VERSION,
      fps,
      crop: crop ? { x: crop.x, y: crop.y, w: crop.w, h: crop.h } : null,
      clips: clips.map((clip) => {
        const print = printFor(clip.source);
        if (!isPrint(print)) throw new Error(clip.source.name + ' has no file in the project');
        return {
          file: printOf(print),
          frames: clip.frames,
          first: clip.first,
          last: clip.last,
          reverse: !!clip.reverse,
          step: clip.step || 1,
          times: clip.times || 1,
          hold: !!clip.hold,
          fade: Math.min(Seq.MAX_FADE, clip.fade || 0),
          // only a clip that has a colour correction carries one
          ...(clip.colour ? { colour: { gain: clip.colour.gain.slice(), offset: clip.colour.offset.slice() } } : {}),
        };
      }),
    };
  }

  // What a copy of the sequence holds in case of a crash (shared/recover.js): `saved`, the project as it would be saved but with the
  // videos where they are, and `files`, [{ name, path }] in the order of their first clip. A file's name in `saved` is its place in
  // `files`: two videos from different folders can have the same name, and one longer than a project takes. `without` is how many
  // clips have no file on the disk and so cannot be in it. `saved` is null when none is left.
  function copyOf({ clips, fps, crop }) {
    const there = clips.filter(({ source }) => source.path && source.sha256);
    const sources = Array.from(new Set(there.map((clip) => clip.source)));
    const printFor = (source) => ({ name: String(sources.indexOf(source) + 1), size: source.size, sha256: source.sha256 });
    return {
      saved: there.length ? make({ clips: there, fps, crop, printFor }) : null,
      files: sources.map(({ name, path }) => ({ name, path })), without: clips.length - there.length,
    };
  }

  // Reads a project: its JSON text (a file opened with Open file) or the object
  // projects.load gave. Throws an Error that says what is wrong, in words for
  // the status line: the file may be anything. Gives { version, fps, crop,
  // clips }, where every clip's `file` is a file name, and a version 2 clip has
  // its fingerprint in `print`.
  function parse(input) {
    let data = input;
    if (typeof input === 'string') {
      try {
        data = JSON.parse(input);
      } catch (err) {
        throw new Error('This is not a project file (it is not JSON)');
      }
    }
    const ours = !!data && typeof data === 'object' && (data.app === APP || data.app === OLD_APP);
    if (!ours || !Array.isArray(data.clips)) throw new Error('This is not a Cut project file');
    const version = data.app === APP ? VERSION : OLD_VERSION;
    if (data.version !== version) throw new Error('This project was saved by another version of the app (' + String(data.version).slice(0, 20) + ')');
    if (!data.clips.length) throw new Error('The project has no clips');
    if (data.clips.length > MAX_CLIPS) throw new Error('The project has too many clips');
    const prints = new Map(); // one fingerprint per file name
    const clips = data.clips.map((c, i) => {
      const where = 'Clip ' + (i + 1) + ' in the project ';
      if (!c || typeof c !== 'object') throw new Error(where + 'names no file');
      let file;
      let print = null;
      if (version === OLD_VERSION) {
        if (typeof c.file !== 'string' || !c.file) throw new Error(where + 'names no file');
        file = c.file.slice(0, 500);
      } else {
        if (!isPrint(c.file)) throw new Error(where + 'names no file in the project');
        print = printOf(c.file);
        file = print.name;
        const seen = prints.get(file);
        if (seen && (seen.size !== print.size || seen.sha256 !== print.sha256)) throw new Error('The project names two different files ' + file);
        prints.set(file, print);
      }
      if (!whole(c.frames) || c.frames < 1) throw new Error(where + 'has no frame count');
      if (!whole(c.first) || !whole(c.last) || c.first < 0 || c.last >= c.frames || c.first > c.last) {
        throw new Error(where + 'uses frames that are not in its file');
      }
      const step = c.step === undefined ? 1 : c.step;
      const times = c.times === undefined ? 1 : c.times;
      if (!Seq.STEPS.includes(step) || !whole(times) || times < 1 || times > Seq.MAX_HOLD) throw new Error(where + 'has a speed this app does not know');
      const hold = c.hold === true;
      if (hold && c.first !== c.last) throw new Error(where + 'holds more than one frame');
      const fade = c.fade === undefined ? 0 : c.fade;
      if (!whole(fade) || fade < 0 || fade > Seq.MAX_FADE) throw new Error(where + 'has a fade this app does not know');
      const clip = { file, frames: c.frames, first: c.first, last: c.last, reverse: c.reverse === true, step, times, hold, fade };
      if (print) clip.print = print;
      if (c.colour !== undefined && c.colour !== null) {
        if (!Colour.valid(c.colour)) throw new Error(where + 'has a colour correction this app does not know');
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
    return { version, fps, crop, clips };
  }

  // The file names the project needs, each once, in the order they first appear.
  function files(project) {
    return Array.from(new Set(project.clips.map((clip) => clip.file)));
  }

  // The fingerprints of a version 2 project's files, each once (for projects.check).
  function prints(project) {
    const out = new Map();
    for (const clip of project.clips) if (clip.print && !out.has(clip.file)) out.set(clip.file, clip.print);
    return Array.from(out.values());
  }

  // Which of the project's files can be opened from its folder: `checks` is
  // what projects.check said ([{ name, ok }]), `listed` the names in the folder.
  // Gives { ok, missing, changed }, each a list of file names in project order.
  function sortFiles(project, checks, listed) {
    const fine = new Set(checks.filter((c) => c.ok).map((c) => c.name));
    const there = new Set(listed.map((name) => name.toLowerCase())); // Windows: one file, any case
    const out = { ok: [], missing: [], changed: [] };
    for (const name of files(project)) {
      if (fine.has(name)) out.ok.push(name);
      else if (there.has(name.toLowerCase())) out.changed.push(name);
      else out.missing.push(name);
    }
    return out;
  }

  // The sentence about the files a project opened without: '' when there are none.
  function leftOut({ missing, changed }, wrong) {
    const parts = [];
    if (missing.length) parts.push(missing.join(', ') + (missing.length === 1 ? ' is' : ' are') + ' missing from the project folder');
    if (changed.length) parts.push(changed.join(', ') + (changed.length === 1 ? ' has' : ' have') + ' changed since the project was saved');
    const all = parts.concat(wrong || []);
    if (!all.length) return '';
    return all.join('; ') + '. Clips of ' + (missing.length + changed.length + (wrong || []).length === 1 ? 'that file were' : 'those files were') + ' left out';
  }

  // Sentences about the files whose frame count is not the project's.
  function wrongCounts(project, byName) {
    const wrong = [];
    // Every clip is checked, not one per file: two clips may name the same file
    // and disagree about how long it is.
    for (const clip of project.clips) {
      const source = byName.get(clip.file);
      if (!source || source.frames.length === clip.frames) continue;
      const line = clip.file + ' has ' + source.frames.length + ' frames, the project was made with ' + clip.frames;
      if (!wrong.includes(line)) wrong.push(line);
    }
    return wrong;
  }

  const sourcesByName = (sources) => {
    const byName = new Map();
    for (const source of sources) if (!byName.has(source.name)) byName.set(source.name, source);
    return byName;
  };

  // A project clip as the app's clip, on `source`.
  const toClip = (clip, source) => ({
    source,
    frames: clip.frames,
    first: clip.first,
    last: clip.last,
    reverse: clip.reverse,
    step: clip.step,
    times: clip.times,
    hold: clip.hold,
    fade: clip.fade,
    ...(clip.colour ? { colour: clip.colour } : {}),
  });

  // The project's clips with their sources filled in from `sources` (objects
  // with `name` and `frames`, the decoded files at hand). Returns
  // { clips, missing, wrong }: `missing` are file names with no source, `wrong`
  // are sentences about files whose frame count is not the project's. `clips`
  // is null unless every clip found its file. For a version 1 file, which waits
  // for all its files.
  function build(project, sources) {
    const byName = sourcesByName(sources);
    const missing = files(project).filter((name) => !byName.has(name));
    const wrong = wrongCounts(project, byName);
    if (missing.length || wrong.length) return { clips: null, missing, wrong };
    return { clips: project.clips.map((clip) => toClip(clip, byName.get(clip.file))), missing, wrong };
  }

  // The project's clips whose files are at hand with the right frame count, and
  // the rest left out: { clips, wrong }. For a version 2 project, which opens
  // what it can.
  function buildSome(project, sources) {
    const byName = sourcesByName(sources);
    const wrong = wrongCounts(project, byName);
    const bad = new Set(wrong.map((line) => line.slice(0, line.indexOf(' has '))));
    const clips = project.clips.filter((clip) => byName.has(clip.file) && !bad.has(clip.file)).map((clip) => toClip(clip, byName.get(clip.file)));
    return { clips, wrong };
  }

  // Whether the sequence differs from the one last opened, saved or exported
  // (`mark`, null when there is none): a sequence with clips counts as changed
  // until it has been. Clip lists are never changed in place, so the same list
  // is the same sequence, also after undoing back to it.
  function changed(mark, now) {
    if (!now.clips.length) return false;
    if (!mark) return true;
    return mark.clips !== now.clips || mark.fps !== now.fps || JSON.stringify(mark.crop || null) !== JSON.stringify(now.crop || null);
  }

  // What Open project left out: { project, count }, the clips of `project`
  // (the parsed project.json) that `clips` (what was built) does not have, or
  // null when every clip opened.
  function leftOutOf(name, project, clips) {
    const count = project.clips.length - clips.length;
    return count > 0 ? { project: name, count } : null;
  }

  // Whether saving into project `name` would write the sequence without the
  // clips left out when it was opened (`leftOut`, from leftOutOf): then Save
  // asks first (code review 2026-11-22: they were dropped from project.json without a word).
  const dropsClips = (leftOut, name) => !!leftOut && leftOut.project === name && leftOut.count > 0;

  // Undo across Open project is the suite's rule: Session.wayBack and projectAfter (shared/session.js).

  const api = { APP, VERSION, make, copyOf, parse, files, prints, sortFiles, leftOut, build, buildSome, changed, leftOutOf, dropsClips };
  root.Project = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
