// Which project an editor works in: the start page opens an editor with the
// project's name in the address (?project=Ada%20laughing), and the editor reads
// it from there. Pure, so it runs in node tests.
(function (root) {
  'use strict';

  const EDITORS = ['cut', 'bloom', 'wave'];
  const NAMES = { cut: 'Cut', bloom: 'Bloom', wave: 'Wave' };

  // The address of an editor's page from the start page, with the project when there is one.
  function editorUrl(editor, project) {
    if (!EDITORS.includes(editor)) throw new Error('No editor called ' + editor);
    const page = '../editors/' + editor + '/index.html';
    return project ? page + '?project=' + encodeURIComponent(project) : page;
  }

  // The project named in a page's address (location.search), or null.
  function projectFrom(search) {
    try {
      const name = new URLSearchParams(String(search || '')).get('project');
      return name && name.trim() ? name : null;
    } catch (err) {
      return null;
    }
  }

  // What the text of a project.json says (kajiba.projects.load), or null when there is none. Throws a sentence when it
  // cannot be read.
  function parsed(text, name) {
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch (err) {
      throw new Error('project.json in ' + name + ' cannot be read: ' + err.message);
    }
  }

  // Whether saving into project `chosen` (picked in the project box) must ask
  // before it replaces what `editor` already saved there: `listed` is
  // kajiba.projects.list(). Saving into the current project is a plain save and
  // does not ask; a project with nothing of this editor's has nothing to replace.
  // The same for all three editors (Cut's rule, 2026-11-22).
  function asksBeforeReplace(editor, chosen, current, listed) {
    if (!chosen || chosen === current) return false;
    const entry = (listed || []).find((project) => project.name === chosen);
    return !!entry && Array.isArray(entry.editors) && entry.editors.includes(editor);
  }

  // Which editor a file belongs to, by its extension: 'cut' (video), 'bloom'
  // (picture), 'wave' (sound), or null when it is not one of those.
  const KINDS = {
    cut: ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'ogv'],
    bloom: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'tif', 'tiff'],
    wave: ['wav', 'mp3', 'ogg', 'oga', 'flac', 'm4a', 'opus', 'aac', 'aif', 'aiff', 'aifc', 'wma', 'caf', 'au', 'mka'],
  };
  const WHAT = { cut: 'a video', bloom: 'a picture', wave: 'a sound' };
  function editorFor(name) {
    const ext = (/\.([^.\\/]+)$/.exec(String(name || '')) || [])[1];
    if (!ext) return null;
    return EDITORS.find((editor) => KINDS[editor].includes(ext.toLowerCase())) || null;
  }

  // Why `editor` does not open `name`, when another editor is the one for it
  // ("it is a sound: open it in Wave"), else null. A video is also a sound to
  // Wave, which takes the sound out of it. (UX review 2026-11-22: Cut gave
  // FFmpeg's "Error opening output files" for a WAV.)
  function elsewhere(name, editor) {
    const owner = editorFor(name);
    if (!owner || owner === editor || (editor === 'wave' && owner === 'cut')) return null;
    return 'it is ' + WHAT[owner] + ': open it in ' + NAMES[owner];
  }

  // What the header says about the project, the same in all three editors
  // (UX review 2026-11-22): its name, and a hover text that holds the whole name.
  function projectLabel(name) {
    return name
      ? { text: name, title: 'The project that Save project and Export write into: ' + name, none: false }
      : { text: 'No project', title: 'No project yet: Save project asks for one, Export asks where. Pick one on the start page or with Open project.', none: true };
  }

  // ---- Undo across Open project ----
  // Opening a project is an undo step, and undoing it must bring the earlier
  // project back with the earlier work, or the next Save project writes that
  // work into the opened project without asking (UX review 2026-11-22). The
  // same rule in all three editors, in the shapes their histories have.

  // (Wave keeps the whole work that was open instead: editors/wave/src/edit/doc.js.)

  // Cut keeps a stack of snapshots, each the state to go back to. The
  // step Open project keeps carries the project that was current before it
  // (`crosses`, `project`). Undoing or redoing to such a step brings that
  // project back, and the step kept for the way back (`now`, the snapshot taken
  // as the move is made) carries the project current now, so the move can be
  // undone in turn. `target` is the step being moved to.
  function wayBack(now, target, currentProject) {
    return target && target.crosses ? { ...now, crosses: true, project: currentProject || null } : now;
  }

  // The project that is current once snapshot `step` is shown.
  const projectAfter = (step, currentProject) => (step && step.crosses ? step.project || null : currentProject || null);

  // Bloom keeps a list of states, each the state after a change. The state Open
  // project made carries `crossing` ({ from, to }, from crossing(from, to)):
  // undoing it goes back to `from`, redoing it to `to`. Any other state leaves the project.
  const crossing = (from, to) => ({ from: from || null, to: to || null });
  const projectUndone = (undone, currentProject) => (undone && undone.crossing ? undone.crossing.from : currentProject || null);
  const projectRedone = (redone, currentProject) => (redone && redone.crossing ? redone.crossing.to : currentProject || null);

  // The status line after an undo or redo: `label`, and the project it went back to when it moved.
  const saidAfter = (label, before, after) => (after && after !== before ? label + ': back in ' + after : label);

  // With another projects folder chosen (Settings, with no project open), a name in a step would be that folder's project of the same
  // name, and Save project would replace it without asking (UX review 2026-12-11 (10), H1). So every step forgets its project: undo
  // still goes back to the work, with no project. `steps` are Cut's steps or Bloom's states, changed as they are: the histories
  // and Bloom's saved mark know them by identity. Wave's are WaveSounds.forgetProjects. The page is told by MOVED, on window.
  const MOVED = 'kajiba-projects-moved';
  function forgetProjects(steps) {
    for (const step of steps) {
      if (step.crosses) step.project = null;
      if (step.crossing) step.crossing = crossing(null, null);
    }
  }

  // ---- Close project ----
  // File > Close project (docs/first-run.md): what is open stays, with no project, so that nothing is saved in one by chance
  // (John, 2026-12-11: "om man medvetet inte väljer ska det ju inte hamna i en projektmapp"). Undo brings the project back, as
  // across Open project; the step is Open project's, from `name` to none.
  const CLOSE_LABEL = 'Close project';
  const closedSaid = (name) => 'Closed the project ' + name + '. What is open stays open; Save project asks for a project';

  const api = { EDITORS, NAMES, editorUrl, projectFrom, parsed, asksBeforeReplace, editorFor, elsewhere, projectLabel, wayBack, projectAfter, crossing, projectUndone, projectRedone, saidAfter, MOVED, forgetProjects, CLOSE_LABEL, closedSaid };
  root.Session = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
