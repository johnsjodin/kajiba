// The sounds of a project as rules: what a sound is, its name in the list, which one is shown when one is
// closed, what counts as unsaved, and how much undo they may hold together. No browser APIs.
//
// A work is what is open: { sounds, shown, nextId, marked, before, after }. `shown` is the sound Edit shows
// (one that is in no list, with nothing in it, when there are none). An id is never used again, not even
// for a sound that has been closed, since the song points at sounds by id.
(function (root) {
  'use strict';

  const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
  const History = need('History', '../../../shared/history.js');

  const MOST = 500; // sounds in a project

  // A sound: `doc` is { sr, chs }, or null when its files are missing (`missing` then says which).
  // `savedDoc` is the doc last opened, saved or exported, `stored` what a project has of it:
  // { project, doc, edit (fingerprint) }. The rest is where one is in it.
  function sound({ id = 0, name = 'audio', doc = null, source = null, savedDoc = null, stored = null, missing = null, limit = 50 } = {}) {
    return {
      id, name, doc, source, savedDoc, stored, missing,
      history: History.create(limit), sel: null, head: 'e', cursor: 0, view: null,
    };
  }

  function work(limit) {
    return { sounds: [], shown: sound({ limit }), nextId: 1, marked: mark([]), before: null, after: null };
  }

  // `name`, with a number before its extension when the list already has it: step.wav, step_2.wav.
  function freeName(name, names) {
    const taken = new Set(names.map((n) => n.toLowerCase()));
    const [, stem, ext] = /^(.*?)(\.[^.]*)?$/s.exec(name);
    let out = name;
    for (let n = 2; taken.has(out.toLowerCase()); n++) out = stem + '_' + n + (ext || '');
    return out;
  }

  // The sound to show when `id` is closed: the one after it, or else the one before. Null when it is the last.
  function next(sounds, id) {
    const at = sounds.findIndex((s) => s.id === id);
    return sounds[at + 1] || sounds[at - 1] || null;
  }

  // Which sounds there are, as one text, to tell whether any have been added or closed.
  function mark(sounds) { return JSON.stringify(sounds.map((s) => [s.id, s.name])); }

  const changed = (s) => s.doc !== s.savedDoc;

  // Whether there is work that would be lost: a sound that was changed or made and is not saved or
  // exported, or, in a project, sounds added or closed since it was opened or saved.
  function unsaved({ sounds, marked }, project) {
    return sounds.some(changed) || (!!project && mark(sounds) !== marked);
  }

  // Whether nothing has been done in a work since it was opened. Only then does undo go back to what was
  // open before it: otherwise one Ctrl+Z too many would swap the whole project.
  function untouched({ sounds, marked }) {
    return mark(sounds) === marked && sounds.every((s) => !s.history.undo.length);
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

  const api = { MOST, sound, work, freeName, next, mark, changed, unsaved, untouched, fitUndo };
  root.WaveSounds = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
