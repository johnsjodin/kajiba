// The sounds of a project as rules: what a sound is, its name in the list, which one is shown when one is
// closed, what counts as unsaved, and how much undo they may hold together. No browser APIs.
//
// A work is what is open: { sounds, shown, nextId, marked, song, blank, savedSong, storedSong, songHistory,
// at, touched, home, seen, before, after }. `shown` is the sound Edit shows (one that is in no list, with
// nothing in it, when there are none). An id is never used again, not even for a sound that has been
// closed, since the song points at sounds by id. `song` is always there: until something is done in it, it
// is `blank` (null when it was opened from a project). `savedSong` is the one last opened or saved,
// `storedSong` what a project has of it: { project, song, file (fingerprint) }, and `songProblem` why the
// project's song could not be opened (or null), and `at` where one is in it (compose.js). `home` is the project it was
// opened from or last saved in, and `seen` what project.json was then: a save asks before it replaces
// anything else.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const History = need('History', '../../../shared/history.js');

  const MOST = 500; // sounds in a project
  const MOST_BYTES = 2 * 1024 * 1024 * 1024; // of sound, in all of them (undo has its own limit)
  const LAST_ID = 1e9; // far past any that will be used, and far below where numbers stop being exact

  const NO_ROOM = 'there is no room for more sound in memory. Close some sounds first.';

  // Whether the sounds there are and one more (its channels) are no more than may be open at once. A copy shares its
  // channels with the sound it is a copy of, but it counts in full: each has a file, and is opened on its own.
  const bytesOf = (chs) => chs.reduce((sum, ch) => sum + ch.byteLength, 0);
  const hasRoom = (sounds, chs, most = MOST_BYTES) => hasRoomFor(sounds, bytesOf(chs), most);
  const hasRoomFor = (sounds, bytes, most = MOST_BYTES) => sounds.reduce((sum, { doc }) => sum + (doc ? bytesOf(doc.chs) : 0), bytes) <= most;

  // A sound with no tab is open only as long as the song plays it; one with a tab until the tab is closed (John, 2026-12-06:
  // "Ja, bara fliken"; Kajiba's docs/wave-brought-tabs.md). The sounds that came with presets, or were made from the song
  // (packing.js: `made` is true), have none, and are in `brought`: an id to { sound, doc, made }. So is a sound whose tab was
  // closed while the song played it (`untabbed`). They are open as long as the song has something to do with them (`ids`), so
  // that one can listen through presets without keeping all of their sounds, and they come back under the same id when that is
  // undone (if there is room for them). One that has been changed, or given a tab (Edit sound), is one's own from then on, also
  // one that Wave made ("Ja, samma regel"): otherwise, when it is made again, the old one is of no use. Those that are not open
  // take no more than `most` bytes: the oldest go first. Gives { sounds, brought, gone (how many that cannot be made again
  // went) }.
  const MOST_AWAY = 512 * 1024 * 1024;
  function settle({ sounds, brought }, ids, most = MOST_AWAY) {
    const open = new Set(sounds), left = new Map();
    for (const [id, { sound: one, doc, made = false }] of brought) {
      if (open.has(one) && (one.doc !== doc || one.tab)) continue;
      left.set(id, { sound: one, doc, made });
      if (!ids.has(id)) open.delete(one);
    }
    for (const [id, { sound: one, doc }] of left) {
      if (ids.has(id) && !open.has(one) && open.size < MOST && hasRoomFor([...open], bytesOf(doc.chs))) open.add(one);
    }
    const away = [...left].filter(([, { sound: one }]) => !open.has(one));
    let bytes = away.reduce((sum, [, { doc }]) => sum + bytesOf(doc.chs), 0), gone = 0;
    for (const [id, { doc, made }] of away) {
      if (bytes <= most) break;
      bytes -= bytesOf(doc.chs);
      left.delete(id);
      if (!made) gone++;
    }
    return { sounds: [...open], brought: left, gone };
  }

  // The sounds that have a tab: those of the row of tabs, the list beside it, Ctrl+Tab and Export's Every sound.
  const tabbed = (sounds) => sounds.filter((one) => one.tab);

  // What Edit says when it shows no sound (`plain`: how to open one), and the name in its place: the sounds of the song that have
  // no tab are somewhere, and Edit sound opens them (UX review 2026-12-06-6, M1).
  function emptyWords(sounds, plain) {
    const away = sounds.filter((one) => !one.tab).length;
    if (!away) return { hint: plain, name: 'No sound open' };
    const which = away === 1 ? 'a sound that has' : away + ' sounds that have';
    return { hint: 'The song has ' + which + ' no tab. Edit sound in Sound (F4) opens one here. Or ' + plain[0].toLowerCase() + plain.slice(1), name: 'No sound shown' };
  }

  // `brought` with a sound whose tab is closed while the song plays it: it is open from now on as long as the song plays it,
  // as one that came with a preset. One that Wave made, and that has not been changed, stays one that Wave made.
  function untabbed(brought, sound) {
    const was = brought.get(sound.id), made = !!was && !!was.made && was.doc === sound.doc;
    return new Map(brought).set(sound.id, { sound, doc: sound.doc, made });
  }

  // The sound to show in place of `shown` when it has gone: the one with a tab at its place among those that had one
  // (`before`), or the last. Null when none has a tab.
  function shownAfter(before, after, shown) {
    const tabs = tabbed(after);
    return tabs[Math.min(Math.max(0, tabbed(before).indexOf(shown)), tabs.length - 1)] || null;
  }

  // Why so many more sounds, of so many bytes together, cannot be opened. '' when they can.
  function refusal({ sounds, nextId }, count, bytes) {
    if (sounds.length + count > MOST) return 'there are already ' + sounds.length + ' sounds here, and there can be ' + MOST + '.';
    if (nextId + count - 1 > LAST_ID) return 'this project has no numbers left for more sounds.';
    return api.hasRoomFor(sounds, bytes) ? '' : NO_ROOM;
  }

  // A sound: `doc` is { sr, chs }, or null when its files are missing (`missing` then says which).
  // `savedDoc` is the doc last opened, saved or exported, `stored` what a project has of it:
  // { project, doc, edit (fingerprint) }. `tab` is whether it has a tab in Edit (see settle); `cameDoc` the doc it came with when it
  // had none (a preset's recording, what Wave made, a copy for one zone), which the song can get again. The rest is where one is in it.
  function sound({ id = 0, name = 'audio', doc = null, source = null, savedDoc = null, stored = null, missing = null, tab = true, cameDoc = null, limit = 50 } = {}) {
    return {
      id, name, doc, source, savedDoc, stored, missing, tab, cameDoc,
      history: History.create(limit), sel: null, head: 'e', cursor: 0, view: null,
    };
  }

  // The song's undo steps: in Compose every note, drag and knob is one, so 50 was a few minutes of work (review 2026-12-06,
  // 2.5). A song is never changed in place, so a step holds only what it changed: 500 steps that each move all 5000 notes
  // of a pattern held 191 MB, and 500 that each add a note there 29 MB (measured 2026-12-06). `limit` is each sound's.
  const SONG_UNDO = 500;

  function work(limit, song = null) {
    return {
      sounds: [], brought: new Map(), shown: sound({ limit }), nextId: 1, marked: mark([]),
      song, blank: song, savedSong: song, storedSong: null, songProblem: null, songHistory: History.create(SONG_UNDO), at: null,
      touched: false, home: null, seen: null, before: null, after: null,
    };
  }

  // Whether there is a song to save: not just the empty one everything starts with.
  const hasSong = ({ song, blank }) => song !== blank;

  // `name`, with a number before its extension when the list already has it: step.wav, step_2.wav. A copy
  // of step_2.wav is step_3.wav when there is a step.wav. (step_04.wav with no step.wav is a name of its own.)
  function freeName(name, names) {
    const taken = new Set(names.map((n) => n.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    const [, stem, ext = ''] = /^(.*?)(\.[^.]*)?$/s.exec(name);
    const base = stem.replace(/_\d+$/, '');
    const from = taken.has((base + ext).toLowerCase()) ? base : stem;
    for (let n = 2; ; n++) if (!taken.has((from + '_' + n + ext).toLowerCase())) return from + '_' + n + ext;
  }

  // A name in two parts, so that one that does not fit is cut in the middle: what tells names apart is
  // often at the end (footstep_gravel_1.wav to 30).
  function nameParts(name) {
    const ext = (/\.[^.]{1,5}$/.exec(name) || [''])[0];
    const last = Math.min(ext.length + 4, Math.floor(name.length / 2));
    return [name.slice(0, name.length - last), name.slice(name.length - last)];
  }
  // The name as long as `fits(text)` allows, cut in that middle with "…", for a list that cannot do it with CSS (a <select>). Its end
  // is always kept.
  function middleCut(name, fits) {
    if (fits(name)) return name;
    const [first, last] = nameParts(name);
    let low = 0, high = first.length - 1; // the most of `first` that fits is between them
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (fits(first.slice(0, mid) + '…' + last)) low = mid;
      else high = mid - 1;
    }
    return first.slice(0, low) + '…' + last;
  }

  // The sound to show when `id` is closed: the one after it, or else the one before. Null when it is the last.
  function next(sounds, id) {
    const at = sounds.findIndex((s) => s.id === id);
    return sounds[at + 1] || sounds[at - 1] || null;
  }

  // Which sounds there are, as one text, to tell whether any have been added or closed.
  function mark(sounds) { return JSON.stringify(sounds.map((s) => [s.id, s.name])); }

  const changed = (s) => s.doc !== s.savedDoc;
  // Whether a sound has what is kept nowhere else: changed since it was opened, saved or exported, and since it came with the song.
  // Closing the tab of one that the song plays asks first only then (code review 2026-12-06-6, finding 1).
  const unkept = (s) => changed(s) && s.doc !== s.cameDoc;

  // Whether there is work that would be lost: a song that is not as it was opened or saved, a sound that was
  // changed or made and is not saved or exported, or, in a project, sounds added or closed since it was
  // opened or saved.
  function unsaved({ sounds, marked, song, savedSong }, project) {
    return song !== savedSong || sounds.some(changed) || (!!project && mark(sounds) !== marked);
  }

  // A sound exported as it is now (`doc`) counts as saved. One that was changed is then in a file and in no project (`outDoc`), so a
  // crash would still take it with its name and its place in the list.
  function exported(sound, doc) {
    if (sound.savedDoc !== doc) sound.outDoc = doc;
    sound.savedDoc = doc;
  }
  const onlyOut = ({ sounds }) => sounds.some((s) => !!s.outDoc && s.doc === s.outDoc);

  // Whether nothing has been done in a work since it was opened: no change, no sound opened or closed, no
  // save, also when it has been undone. Only then does undo go back to what was open before it: otherwise one
  // Ctrl+Z too many would swap the whole project.
  const untouched = ({ touched }) => !touched;

  // A work (a project) is opened in place of another, which can be gone back to. Only that one: what was
  // before it, or could be redone from it, is let go, or every project opened would stay in memory.
  function openOver(work, old, project) {
    old.before = old.after = null;
    if (old.sounds.length || hasSong(old)) work.before = { work: old, project };
  }

  // The work (with its project) that undo goes back to from this one, whose project is `project`, or null.
  // From there, redo comes back here.
  // Close project (docs/first-run.md): the same work goes on with no project, and undo goes back to it in `project`, as across Open
  // project: only while nothing is done after it. The link it takes the place of (Open project's, while nothing was done since) goes
  // with it as `then`, and is back once undo has crossed it (code review 2026-12-11, first-run 1).
  function closeOver(work, project) {
    work.before = { work, project, then: untouched(work) ? work.before : null };
    work.after = null;
    work.touched = false;
  }

  // Whether undo (way 'back') or redo ('forward') goes to the project before the sounds' and the song's own steps: after Close
  // project, the newest step, while nothing is done after it. Open project gives a work of its own, whose steps all come after.
  function projectFirst(work, way) {
    const link = way === 'back' ? work.before : work.after;
    return !!link && link.work === work && (way === 'forward' || untouched(work));
  }

  // The work (with its project) that undo goes back to from this one, whose project is `project`, or null. From there, redo comes
  // back here. After Close project the work is the same one, so it is not linked to itself both ways.
  function goBack(work, project) {
    const to = untouched(work) ? work.before : null;
    if (to) to.work.after = { work, project };
    if (to && to.work === work) work.before = to.then || null;
    return to;
  }

  function goForward(work, project) {
    const to = work.after;
    if (to) to.work.before = { work, project, ...(to.work === work ? { then: work.before } : {}) };
    if (to && to.work === work) work.after = null;
    return to;
  }

  // Another projects folder is chosen: the works undo and redo go to are kept, with no project (Session.forgetProjects says why).
  function forgetProjects(work, seen = new Set()) {
    if (seen.has(work)) return;
    seen.add(work);
    for (const link of [work.before, work.before && work.before.then, work.after]) {
      if (!link) continue;
      link.project = null;
      forgetProjects(link.work, seen);
    }
  }

  // Keeps what the undo steps of all the sounds hold together within `limit`: the oldest go first,
  // whichever sound they are in (a step's `turn` says when it was made). A sound where something can be
  // redone is left alone. `cost` gives the bytes a list of steps holds. Gives [{ sound, history }], the
  // ones that change.
  function fitUndo(sounds, cost, limit) {
    const undo = new Map(sounds.map((s) => [s, s.history.undo]));
    const free = sounds.filter((s) => !s.history.redo.length);
    const held = () => cost(sounds.flatMap((s) => [...undo.get(s), ...s.history.redo]));
    while (held() > limit) {
      let oldest = null;
      for (const s of free) {
        const [first] = undo.get(s);
        if (first && (!oldest || first.turn < undo.get(oldest)[0].turn)) oldest = s;
      }
      if (!oldest) break;
      undo.set(oldest, undo.get(oldest).slice(1));
    }
    return free.filter((s) => undo.get(s) !== s.history.undo).map((s) => ({ sound: s, history: { ...s.history, undo: undo.get(s) } }));
  }

  const api = { MOST, MOST_BYTES, LAST_ID, NO_ROOM, SONG_UNDO, bytesOf, hasRoom, hasRoomFor, refusal, settle, tabbed, emptyWords, untabbed, shownAfter, sound, work, freeName, nameParts, middleCut, next, mark, changed, unkept, hasSong, unsaved, exported, onlyOut, untouched, openOver, closeOver, projectFirst, goBack, goForward, forgetProjects, fitUndo };
  root.WaveSounds = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
