// Wave's files and projects as rules (design: "Projektmappen", "Fingeravtryck"):
// which way a file is opened (the browser engine or FFmpeg), the open dialog's
// filters, the name of the WAV a project owns, what project.json holds, and
// what opening a project does when a file is missing or changed. No browser
// APIs, so it runs in node tests; app.js does the asking and the writing.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const { MOST, LAST_ID } = need('WaveSounds', './sounds.js');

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

  // Names Windows keeps for itself, up to the first dot.
  const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/i;

  // "laughing.wav" -> "laughing": what exported and saved files are named after. It is always a name that
  // the main process takes (main/projects.js, fileIn), whatever the sound is called: one that was not
  // would stop every save. Cut by whole characters: half an emoji is another name on the disk.
  const stem = (name) => fileName(String(name || '').toWellFormed().replace(/\.[^.]+$/, ''), 100) || 'audio';

  // The same for a whole name, of a file or a folder, with at most so many characters. '' when nothing is left of it.
  function fileName(name, most) {
    const clean = String(name || '').toWellFormed().replace(/[<>:"/\\|?*\u0000-\u001f\ufffd]/g, '-').replace(/~(?=\d)/g, '-').replace(/^[. ]+/, '').trim();
    let out = '';
    for (const character of RESERVED.test(clean) ? '_' + clean : clean) {
      if (out.length + character.length > most) break;
      out += character;
    }
    return out.replace(/^[.\s]+|[.\s]+$/gu, '');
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

  // The name an export of a sound gets: its own name with the kind's extension (coin.wav, coin.ogg), so that the
  // file a game's code names is the sound's name. Only when that is the name of the file the sound came from
  // (`source`: { path, entry }, or null) is it <stem>-edit.<kind>, so that an export never takes the source's name:
  // without a project the save dialog would offer to replace it, and in one the export would be numbered after it.
  function exportName(name, kind, source) {
    const own = stem(name) + '.' + kind;
    const from = source && (source.path ? String(source.path).split(/[\\/]/).pop() : source.entry && source.entry.name);
    return from && String(from).toLowerCase() === own.toLowerCase() ? stem(name) + '-edit.' + kind : own;
  }

  // A sound's name as Rename shows it: [what is typed, the extension that stays]. Only an extension of a few letters
  // or digits is one (laugh.wav), so that "Vol. 2" is all name.
  const nameParts = (name) => { const [ext = ''] = /\.[a-z0-9]{1,5}$/i.exec(String(name)) || []; return [String(name).slice(0, String(name).length - ext.length), ext]; };

  // The ending typed at the end of a new name that a sound called `old` does not take: its own, or another that Wave
  // opens (a game's code names coin.ogg, and coin.ogg.wav would export as coin.ogg.ogg; UX review 2026-12-06-4, L5).
  // '' when there is none, or when the sound has no ending of its own to keep.
  function typedEnding(old, typed) {
    const [, own] = nameParts(old);
    const name = String(typed || '').trim();
    if (!own) return '';
    if (name.toLowerCase().endsWith(own.toLowerCase())) return name.slice(name.length - own.length);
    const other = ext(name);
    return BROWSER_AUDIO.concat(FFMPEG_AUDIO, VIDEO).includes(other) ? name.slice(name.length - other.length - 1) : '';
  }

  // The name a sound called `old` gets when `typed` is given to it: one a file can have, since exports are named after
  // it, with the old extension kept (laugh.wav and "coin" give coin.wav; "coin.wav" and "coin.ogg" are the same). ''
  // when nothing is left of it.
  function renamed(old, typed) {
    const [, own] = nameParts(old);
    const name = String(typed || '').trim();
    const kept = fileName(name.slice(0, name.length - typedEnding(old, typed).length), 100);
    return kept ? kept + own : '';
  }

  // What the status line says after Rename: the old name and the new (Rename is no undo step), why it got a number, an
  // ending that was left out, and what the exports are called only when it is not what one would guess (-edit).
  function renamedText({ old, name, clash, typed, source }) {
    const left = typedEnding(old, typed), [, own] = nameParts(name), exported = exportName(name, 'wav', source);
    return 'Renamed ' + old + ' to ' + name + (clash ? ', since another sound is called ' + clash : '') + '.'
      + (left && left.toLowerCase() !== own.toLowerCase() ? ' The ending stays ' + own + '.' : '')
      + (exported === stem(name) + '.wav' ? '' : ' Its exports are called ' + exported + ' and so on, so as not to take the name of the file it came from.');
  }

  // The name Rename gives: `wanted`, or with a number when another sound's exports would have its name, also with
  // another extension (coin.wav and coin.mp3 would both be coin.ogg): coin_2.wav, numbered as a copy is (sounds.js
  // freeName). The number goes where the stem ends, so that each number is another export name. { name, clash }: clash
  // is the other sound's name, or ''.
  function unclashed(wanted, others) {
    const key = (name) => stem(name).toLowerCase();
    const taken = new Map(others.map((one) => [key(one), one]));
    const clash = taken.get(key(wanted));
    if (clash === undefined) return { name: wanted, clash: '' };
    const [, base, ext = ''] = /^(.*?)(\.[^.]+)?$/s.exec(wanted);
    const bare = base.replace(/_\d+$/, '');
    const from = taken.has(key(bare + ext)) ? bare : base;
    for (let n = 2; ; n++) {
      const name = fileName(from, 99 - String(n).length) + '_' + n + ext;
      if (!taken.has(key(name))) return { name, clash };
    }
  }

  // What an export says about loop points (docs/wave-loop.md). A WAV carries them in its smpl chunk: nothing. An Ogg Vorbis
  // cannot carry them to Godot, so the offset to type into its import is said (`offsets`: "0.600 s", or a few names with
  // theirs; '' when no sound has any). An MP3 cannot loop without a gap in Godot: the encoder's silence before and after the
  // sound is played too, 1105 and 875 samples, and no frame says so (measured in Redot 26.3, 2026-12-07).
  const offsetOf = (loop, sr) => (loop.start / sr).toFixed(3) + ' s';
  const loopNote = (kind, offsets) => (!offsets || kind === 'wav' ? '' : kind === 'mp3' ? 'An MP3 loops with a gap in Godot: export OGG or WAV for a loop' : 'Loop offset for Godot: ' + offsets);

  // What exporting every sound says: how many, where, how many names were taken (and got a number), how many
  // sounds were left out because their files are missing, and the loop points (`loops`, as loopNote's `offsets`).
  function exportedText({ count, kind, where, numbered = 0, left = 0, loops = '' }) {
    const many = (n, one, more) => n + ' ' + (n === 1 ? one : more);
    return ['Exported ' + many(count, 'sound', 'sounds') + ' as ' + kind.toUpperCase() + ' in ' + where,
      numbered ? many(numbered, 'name was', 'names were') + ' taken, so ' + (numbered === 1 ? 'it' : 'they') + ' got a number' : '',
      left ? many(left, 'sound has', 'sounds have') + ' no files and ' + (left === 1 ? 'was' : 'were') + ' left out' : '',
      loopNote(kind, loops),
    ].filter(Boolean).join('. ') + '.';
  }

  const print = (f) => (f ? { name: f.name, size: f.size, sha256: f.sha256 } : null);

  // The names of the WAVs for several sounds at one save: editName for each, in order, never the same one
  // twice and never one in `keep` (the sources, and the WAVs of sounds that are not written again). Each
  // sound is { stem, previous }: its own WAV in this project, if it has one. A WAV that is not a sound's
  // own is never replaced, not even one of a sound that has been closed or replaced: closing it
  // promises that its file stays.
  function editNames(sounds, listing, keep) {
    const used = [...keep];
    const own = new Map(sounds.map((sound) => [sound, sound.previous && editName(sound.stem, sound.previous, listing, used) === sound.previous ? sound.previous : null]));
    used.push(...[...own.values()].filter(Boolean));
    return sounds.map((sound) => {
      const name = own.get(sound) || editName(sound.stem, null, listing, used);
      if (!own.get(sound)) used.push(name);
      return name;
    });
  }

  // Whether a save puts a song in place of one the project has that could not be opened. That is asked first.
  const replacesSong = (song, stored) => !!song && !!stored && !stored.song;

  // What a save does with the song: { does: 'none', 'keep' (what the project has) or 'write', and `over` (the
  // name of the file that may be written over, or null) }. `song` is null when there is none to save,
  // `stored` what this project has of one: { song (null when it could not be opened), file } or null, and
  // `found` what that file is now ({ ok, missing }, null with no file). One that could not be opened stays
  // what the project has, until there is another one.
  function songFate(song, stored, found) {
    if (!song) return { does: stored && !stored.song ? 'keep' : 'none' };
    if (stored && stored.song === song && found.ok) return { does: 'keep' };
    return { does: 'write', over: stored && stored.song && (found.ok || found.missing) ? stored.file.name : null };
  }

  // The name of the project's song: song.json, or song-2.json and on when that is not the one the project
  // has, as it was saved (`previous`; null when there is none, or something else has changed it since).
  function songName(previous, listing) {
    if (typeof previous === 'string' && /^song(-\d+)?\.json$/i.test(previous)) return previous;
    const taken = lower(listing);
    for (let n = 1; n <= 9999; n++) {
      const name = 'song' + (n === 1 ? '' : '-' + n) + '.json';
      if (!taken.has(name)) return name;
    }
    throw new Error('Every name from song.json to song-9999.json is taken');
  }

  // What project.json holds: the next id, which sound is shown, the song's file (or null), and for each
  // sound its name, rate and shape, the source copied in and the edited sound, and `tab: false` for one that has no tab in Edit
  // (sounds.js: it follows the song). Files with their fingerprints. Not the undo history. An older Wave reads no `tab`, and
  // shows every sound in a tab, as it did: nothing is lost, so the version stays.
  function record({ nextId, shown, song = null, sounds }) {
    return {
      app: 'wave', version: VERSION, nextId, shown, song: print(song),
      sounds: sounds.map(({ id, name, sampleRate, channels, samples, source, edit, tab = true, loop = null }) => (
        { id, name, sampleRate, channels, samples, source: print(source), edit: print(edit), ...(tab ? {} : { tab: false }), ...(loop ? { loop: { start: loop.start } } : {}) })),
    };
  }

  // A sound's loop points (docs/wave-loop.md) as project.json has them: { start }, or null. An older Wave leaves them out when it
  // saves, and so does one whose sound is not as long as they need (`loopIn`, when it is opened).
  const isLoop = (loop) => !!loop && typeof loop === 'object' && Number.isInteger(loop.start) && loop.start >= 0;
  const loopIn = (loop, length) => (loop && loop.start < length ? loop : null);

  const isPrint = (f) => !!f && typeof f === 'object' && typeof f.name === 'string' && f.name.length > 0 && f.name.length <= 255 && !/[/\\]/.test(f.name)
    && Number.isInteger(f.size) && f.size >= 0 && typeof f.sha256 === 'string' && /^[0-9a-f]{64}$/.test(f.sha256);

  const isId = (n) => Number.isInteger(n) && n > 0 && n <= LAST_ID;
  const positive = (n) => (Number.isInteger(n) && n > 0 ? n : null);

  function readSound(data, id) {
    if (!data || typeof data !== 'object' || !isPrint(data.edit)) throw new Error('project.json does not say which file holds the edited sound');
    if (data.source !== null && data.source !== undefined && !isPrint(data.source)) throw new Error('project.json names its source sound wrongly');
    return {
      id,
      name: typeof data.name === 'string' && data.name ? data.name.slice(0, 255).toWellFormed() : data.edit.name,
      sampleRate: positive(data.sampleRate),
      channels: positive(data.channels),
      samples: positive(data.samples),
      source: data.source ? print(data.source) : null,
      edit: print(data.edit),
      tab: data.tab !== false,
      loop: isLoop(data.loop) ? { start: data.loop.start } : null,
    };
  }

  // project.json read back, checked: { nextId, shown, song, sounds }. Version 1 had one sound, which gets id 1. The sound
  // shown has a tab: when the one it names has none, the first that has one (or null).
  // Throws a sentence when it is not a Wave project, lacks what is needed, or is from a newer Wave (so
  // that a save never replaces what this one does not know about).
  function read(data) {
    if (!data || typeof data !== 'object' || data.app !== 'wave') throw new Error('project.json is not a Wave project');
    if (Number.isFinite(data.version) && data.version > VERSION) throw new Error('project.json was saved by a newer version of Wave');
    if (!Array.isArray(data.sounds)) return { nextId: 2, shown: 1, song: null, sounds: [readSound(data, 1)] };
    const song = data.song === undefined ? null : data.song;
    if (song !== null && !isPrint(song)) throw new Error('project.json names its song wrongly');
    if (data.sounds.length > MOST) throw new Error('project.json has more than ' + MOST + ' sounds');
    const sounds = data.sounds.map((s) => readSound(s, s && s.id));
    const ids = new Set(sounds.map((s) => s.id));
    if (ids.size !== sounds.length || !sounds.every((s) => isId(s.id))) throw new Error('project.json numbers its sounds wrongly');
    if (lower(sounds.map((s) => s.edit.name)).size !== sounds.length) throw new Error('project.json has the same file for two sounds');
    const tabs = sounds.filter((s) => s.tab).map((s) => s.id);
    return {
      nextId: Math.min(LAST_ID + 1, Math.max(isId(data.nextId) ? data.nextId : 1, ...sounds.map((s) => s.id + 1))),
      shown: tabs.includes(data.shown) ? data.shown : tabs.length ? tabs[0] : null,
      song: print(song),
      sounds,
    };
  }

  // What a save does with a sound: 'write' its WAV, 'keep' the one the project has, or 'leave out' the sound.
  // `doc` is the sound (null when its files are missing), `stored` what this project has of it (or null), and
  // `asItWas` whether that file is still what was saved. A missing sound keeps what its own project says
  // about it, so that the next open says so too. Another project has nothing to keep.
  function fate(doc, stored, asItWas) {
    if (!doc) return stored ? 'keep' : 'leave out';
    return stored && stored.doc === doc && asItWas ? 'keep' : 'write';
  }

  const andList = (names) => (names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]);

  // At most three of them, or how many: "a.wav, b.wav and c.wav", "30 sounds".
  const few = (names, what) => (names.length > 3 ? names.length + ' ' + what : andList(names));

  // Sentences one after another: the first two, and how many more there are.
  const fewSentences = (list) => list.slice(0, 2).join(' ') + (list.length > 2 ? ' And ' + (list.length - 2) + ' more like this.' : '');

  // What Save project says it did. `files` are the WAVs of all the sounds, `written` the ones written now,
  // `copied` the sources copied in, `removed` how many sounds the project had that are not in it any more,
  // `song` the song's file, if there is one, and `notes` sentences about what could not be done.
  function savedText(project, { files, written, copied, removed = 0, song = null, notes }) {
    const sounds = files.length === 1 ? files[0]
      : !files.length ? (song ? '' : 'no sounds')
        : files.length + ' sounds, ' + (written.length ? few(written, 'of them') + ' written' : 'none of them changed');
    return 'Saved the project ' + project + ': ' + [song ? 'the song (' + song + ')' : '', sounds].filter(Boolean).join(', and ') + (copied.length ? ', and ' + few(copied, 'source sounds') + ' copied in' : '')
      + (removed ? ', and ' + removed + (removed === 1 ? ' sound' : ' sounds') + ' taken out' : '') + '.' + (notes.length ? ' ' + fewSentences(notes) : '');
  }

  // What Open project says about its files: the first two problems, and how many more there are.
  function openedText(project, problems) {
    const more = problems.length - 2;
    return 'Opened the project ' + project + (problems.length ? ': ' + problems.slice(0, 2).join('; ') : '')
      + (more > 0 ? '; and ' + more + ' more (a name that is struck through is missing)' : '') + '.';
  }

  // The fingerprints to check for these files, each once: many sounds may come from the same source.
  function toCheck(entries) {
    const seen = new Map();
    for (const entry of entries) if (entry) seen.set([entry.name, entry.size, entry.sha256].join('|'), print(entry));
    return [...seen.values()];
  }

  // Those with what was found, in the same order.
  const checked = (prints, results) => prints.map((one, i) => ({ ...one, ok: !!results[i] && results[i].ok === true, missing: !results[i] || results[i].missing === true }));

  // What to ask before a save in a project, from its project.json now (`raw`, null when there is none),
  // whether the work belongs there (`home`) and what project.json was when it was opened or saved
  // (`seen`): 'go', 'replace' (it is other work) or 'changed' (something else has saved it since). One
  // from a newer Wave is never replaced.
  function beforeSave(raw, home, seen) {
    if (raw === null || raw === undefined) return 'go';
    if (Number.isFinite(raw.version) && raw.version > VERSION) throw new Error('project.json was saved by a newer version of Wave');
    if (!home) return 'replace';
    return JSON.stringify(raw) === seen ? 'go' : 'changed';
  }

  // A file's state: 'ok', 'changed' (there under its name, but not what was
  // saved) or 'missing'. `checks` are the fingerprints that were checked with what
  // kajiba.projects.check gave for each (checked()), `listing` what is in the folder.
  function fileState(file, checks, listing) {
    const check = (checks || []).find((c) => c.name === file.name && c.size === file.size && c.sha256 === file.sha256);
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
    ext, isVideo, steps, filters, openError, stem, fileName, exportName, offsetOf, loopNote, exportedText, nameParts, typedEnding, renamed, renamedText, unclashed, editName, editNames, replacesSong, songFate, songName, record, loopIn, read, toCheck, checked, beforeSave, fileState, plan, fate, savedText, openedText, fewSentences, clashes,
  };
  root.WaveProject = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
