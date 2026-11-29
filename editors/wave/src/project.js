// Wave's files and projects as rules (design: "Projektmappen", "Fingeravtryck"):
// which way a file is opened (the browser engine or FFmpeg), the open dialog's
// filters, the name of the WAV a project owns, what project.json holds, and
// what opening a project does when a file is missing or changed. No browser
// APIs, so it runs in node tests; app.js does the asking and the writing.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { MOST } = need('WaveSounds', './sounds.js');

  const VERSION = 2; // 1 had a single sound

  // What the browser engine decodes itself.
  const BROWSER_AUDIO = ['wav', 'mp3', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'weba'];
  // Sound only FFmpeg reads.
  const FFMPEG_AUDIO = ['aif', 'aiff', 'aifc', 'wma', 'ac3', 'amr', 'mka', 'caf', 'au', 'mp2'];
  // Video: Wave takes the sound out of it.
  const VIDEO = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'ogv'];

  const ext = (name) => {
    const m = /\.([^.\\/]+)$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  };

  const isVideo = (name) => VIDEO.includes(ext(name));

  // The ways to try, in order, to get the sound out of a file: 'ffmpeg'
  // (kajiba.media.toWav) or 'browser' (decodeAudioData). A video goes to FFmpeg
  // first; anything else to the browser engine, and to FFmpeg when that fails.
  // Without FFmpeg only the browser engine is left.
  function steps(name, ffmpeg) {
    if (!ffmpeg) return ['browser'];
    return isVideo(name) ? ['ffmpeg'] : ['browser', 'ffmpeg'];
  }

  // The open dialog's filters (Electron's { name, extensions }).
  function filters(ffmpeg) {
    const all = { name: 'All files', extensions: ['*'] };
    if (!ffmpeg) return [{ name: 'Sound', extensions: BROWSER_AUDIO.slice() }, all];
    return [{ name: 'Sound and video', extensions: BROWSER_AUDIO.concat(FFMPEG_AUDIO, VIDEO) }, all];
  }

  // Why a file could not be opened, as the end of a sentence.
  function openError(message, ffmpeg) {
    const text = String(message || 'it could not be read').replace(/\.$/, '');
    // FFmpeg's words for a file without a sound stream.
    if (/matches no streams|does not contain any stream|no audio/i.test(text)) return 'there is no sound in it.';
    if (ffmpeg) return text + '.';
    return text + '. FFmpeg is not there, so Wave opens only what the browser engine plays itself: WAV, MP3, OGG, FLAC, M4A and Opus.';
  }

  // "laughing.wav" -> "laughing": what exported and saved files are named after.
  function stem(name) {
    const s = String(name || '').replace(/\.[^.]+$/, '').trim();
    return (s || 'audio').slice(0, 100);
  }

  const lower = (names) => new Set((names || []).map((n) => String(n).toLowerCase()));
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // The name of the WAV the project owns for the edited sound: <stem>-project.wav,
  // replaced at each save. `previous` is the one project.json named: it is used
  // again when it is one of this sound's names. Otherwise the first of
  // <stem>-project.wav, <stem>-project-2.wav, ... that is not in `listing` (the
  // folder) is used, so a file that is not the project's own is never replaced.
  // `keep` are names that must not be used at all (the source copied in).
  function editName(stemName, previous, listing, keep) {
    const kept = lower(keep);
    const own = new RegExp('^' + esc(stemName) + '-project(-\\d+)?\\.wav$', 'i');
    if (typeof previous === 'string' && own.test(previous) && !kept.has(previous.toLowerCase())) return previous;
    const taken = lower(listing);
    for (let n = 1; n <= 9999; n++) {
      const candidate = stemName + '-project' + (n === 1 ? '' : '-' + n) + '.wav';
      if (!taken.has(candidate.toLowerCase()) && !kept.has(candidate.toLowerCase())) return candidate;
    }
    throw new Error('Every name from ' + stemName + '-project.wav to ' + stemName + '-project-9999.wav is taken');
  }

  const print = (f) => (f ? { name: f.name, size: f.size, sha256: f.sha256 } : null);

  // The names of the WAVs for several sounds at one save: editName for each, in order, never the same one
  // twice and never one in `keep` (the sources, and the WAVs of sounds that are not written again). Each
  // sound is { stem, previous }. One without a `previous` of its own may take over one of `earlier`: WAVs
  // the project has from sounds that this save replaces.
  function editNames(sounds, listing, keep, earlier = []) {
    const used = [...keep], out = [];
    const own = new Set(sounds.map((s) => s.previous).filter(Boolean));
    for (const { stem: stemName, previous } of sounds) {
      let name = null;
      for (const old of previous ? [previous] : earlier.filter((e) => !own.has(e))) {
        const again = editName(stemName, old, listing, used);
        if (again === old) { name = old; break; }
      }
      if (!name) name = editName(stemName, null, listing, used);
      used.push(name);
      out.push(name);
    }
    return out;
  }

  // What project.json holds: the next id, which sound is shown, and for each sound its name, rate and
  // shape, the source copied in and the edited sound, with their fingerprints. Not the undo history.
  function record({ nextId, shown, sounds }) {
    return {
      app: 'wave', version: VERSION, nextId, shown,
      sounds: sounds.map(({ id, name, sampleRate, channels, samples, source, edit }) => (
        { id, name, sampleRate, channels, samples, source: print(source), edit: print(edit) })),
    };
  }

  const isPrint = (f) => !!f && typeof f === 'object' && typeof f.name === 'string' && f.name.length > 0
    && Number.isInteger(f.size) && f.size >= 0 && typeof f.sha256 === 'string' && /^[0-9a-f]{64}$/.test(f.sha256);

  const isId = (n) => Number.isSafeInteger(n) && n > 0;
  const positive = (n) => (Number.isInteger(n) && n > 0 ? n : null);

  function readSound(data, id) {
    if (!data || typeof data !== 'object' || !isPrint(data.edit)) throw new Error('project.json does not say which file holds the edited sound');
    if (data.source !== null && data.source !== undefined && !isPrint(data.source)) throw new Error('project.json names its source sound wrongly');
    return {
      id,
      name: typeof data.name === 'string' && data.name ? data.name : data.edit.name,
      sampleRate: positive(data.sampleRate),
      channels: positive(data.channels),
      samples: positive(data.samples),
      source: data.source ? print(data.source) : null,
      edit: print(data.edit),
    };
  }

  // project.json read back, checked: { nextId, shown, sounds }. Version 1 had one sound, which gets id 1.
  // Throws a sentence when it is not a Wave project, lacks what is needed, or is from a newer Wave (so
  // that a save never replaces what this one does not know about).
  function read(data) {
    if (!data || typeof data !== 'object' || data.app !== 'wave') throw new Error('project.json is not a Wave project');
    if (Number.isFinite(data.version) && data.version > VERSION) throw new Error('project.json was saved by a newer version of Wave');
    if (!Array.isArray(data.sounds)) return { nextId: 2, shown: 1, sounds: [readSound(data, 1)] };
    if (data.sounds.length > MOST) throw new Error('project.json has more than ' + MOST + ' sounds');
    const sounds = data.sounds.map((s) => readSound(s, s && s.id));
    const ids = new Set(sounds.map((s) => s.id));
    if (ids.size !== sounds.length || !sounds.every((s) => isId(s.id))) throw new Error('project.json numbers its sounds wrongly');
    return {
      nextId: Math.max(isId(data.nextId) ? data.nextId : 1, ...sounds.map((s) => s.id + 1)),
      shown: ids.has(data.shown) ? data.shown : sounds.length ? sounds[0].id : null,
      sounds,
    };
  }

  const andList = (names) => (names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]);

  // What Save project says it did. `files` are the WAVs of all the sounds, `written` the ones written now,
  // `copied` the sources copied in and `notes` sentences about what could not be done.
  function savedText(project, { files, written, copied, notes }) {
    const sounds = files.length === 1 ? files[0]
      : !files.length ? 'no sounds'
        : files.length + ' sounds, ' + (!written.length ? 'none of them changed' : written.length > 3 ? written.length + ' of them written' : andList(written) + ' written');
    return 'Saved the project ' + project + ': ' + sounds + (copied.length ? ', and ' + andList(copied) + ' copied in' : '') + '.' + notes.map((n) => ' ' + n).join('');
  }

  // A file's state: 'ok', 'changed' (there under its name, but not what was
  // saved) or 'missing'. `checks` is what kajiba.projects.check gave, `listing`
  // what is in the folder.
  function fileState(file, checks, listing) {
    const check = (checks || []).find((c) => c.name === file.name);
    if (check && check.ok) return 'ok';
    return lower(listing).has(file.name.toLowerCase()) ? 'changed' : 'missing';
  }

  // What opening a project does: { open: 'edit' | 'source' | null, problems:
  // [sentence], sourceThere }. The edited sound is opened, also when it has
  // changed (with a word about it); when it is missing, the source is opened
  // instead. `sourceThere`: the source has a file to copy at the next save.
  function plan(project, checks, listing) {
    const problems = [];
    const edit = fileState(project.edit, checks, listing);
    const source = project.source ? fileState(project.source, checks, listing) : null;
    let open = null;
    if (edit !== 'missing') {
      open = 'edit';
      if (edit === 'changed') problems.push(project.edit.name + ' has changed since the project was saved');
    } else if (source && source !== 'missing') {
      open = 'source';
      problems.push('the edited sound ' + project.edit.name + ' is missing, so the source ' + project.source.name + ' was opened instead');
    } else {
      problems.push('the edited sound ' + project.edit.name + ' is missing');
    }
    if (source === 'missing') problems.push('the source sound ' + project.source.name + ' is missing');
    if (source === 'changed') problems.push('the source sound ' + project.source.name + ' has changed since the project was saved');
    return { open, problems, sourceThere: source !== null && source !== 'missing' };
  }

  // The names among `names` that `listing` already has (Windows: any case).
  function clashes(names, listing) {
    const taken = lower(listing);
    return names.filter((n) => taken.has(n.toLowerCase()));
  }

  // Whether to ask before replacing a project's sound is the suite's rule: Session.asksBeforeReplace.
  const api = {
    VERSION, BROWSER_AUDIO, FFMPEG_AUDIO, VIDEO,
    ext, isVideo, steps, filters, openError, stem, editName, editNames, record, read, fileState, plan, savedText, clashes,
  };
  root.WaveProject = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
