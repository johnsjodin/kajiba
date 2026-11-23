// The start page's projects: where they are kept (chosen the first time), the
// five newest with a way into each editor, all of them in a dialog with a
// search (John, 2026-11-23), and a new project.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const kajiba = window.kajiba;
  const RECENT = 5;

  const note = (text, isError) => {
    $('projects-note').textContent = text || '';
    $('projects-note').classList.toggle('error', !!isError);
  };

  const when = (ms) => new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  // Each editor's icon, as on its card.
  const ICONS = { cut: 'film-slate', bloom: 'flower', wave: 'waveform' };

  function row(project) {
    const li = document.createElement('li');
    li.className = 'project';
    const name = document.createElement('span');
    name.className = 'project-name';
    name.textContent = project.name;
    name.title = project.name;
    const date = document.createElement('span');
    date.className = 'project-date';
    date.textContent = when(project.modified);
    date.title = 'Last changed';
    const open = document.createElement('span');
    open.className = 'project-open';
    for (const editor of Session.EDITORS) {
      const a = document.createElement('a');
      a.className = 'chip' + (project.editors.includes(editor) ? ' has' : '');
      a.dataset.editor = editor; // the chip takes the editor's colours from shared/theme.css
      a.href = Session.editorUrl(editor, project.name);
      const icon = document.createElement('span');
      icon.className = 'ic ic-' + ICONS[editor];
      icon.setAttribute('aria-hidden', 'true');
      a.append(icon, Session.NAMES[editor]);
      a.title = project.editors.includes(editor)
        ? 'Open ' + project.name + ' in ' + Session.NAMES[editor] + ', where you left it'
        : 'Start ' + project.name + "'s " + Session.NAMES[editor] + ' part';
      open.append(a);
    }
    li.append(name, date, open);
    return li;
  }

  let projects = [];

  async function render() {
    const root = await kajiba.projects.root();
    $('first-run').hidden = !!root;
    $('new-project').hidden = !root;
    $('btn-change-root').hidden = !root;
    $('projects-root').textContent = root || '';
    $('projects-root').title = root ? 'The projects are kept in ' + root : '';
    const list = $('project-list');
    list.textContent = '';
    list.hidden = true; // an empty list would still draw its top line
    $('btn-all-projects').hidden = true;
    if (!root) {
      $('default-root').textContent = await kajiba.projects.defaultRoot();
      return;
    }
    projects = await kajiba.projects.list();
    for (const project of projects.slice(0, RECENT)) list.append(row(project));
    list.hidden = !projects.length;
    // The dialog is for more than the page shows.
    $('btn-all-projects').hidden = projects.length <= RECENT;
    $('btn-all-projects').textContent = 'All projects (' + projects.length + ')';
    if (!projects.length) note('No projects yet. Type a name above and click Create.');
  }

  // The dialog with every project, newest first; the box keeps the ones whose name has its letters.
  function showAll() {
    const list = $('all-project-list');
    list.textContent = '';
    for (const project of projects) list.append(row(project));
    $('all-projects-count').textContent = projects.length + ' projects, newest first';
    $('find-project').value = '';
    $('all-projects').showModal();
    $('find-project').focus();
  }
  $('btn-all-projects').addEventListener('click', showAll);
  $('btn-close-projects').addEventListener('click', () => $('all-projects').close());
  // A click outside the dialog, on its backdrop, closes it.
  $('all-projects').addEventListener('click', (ev) => { if (ev.target === $('all-projects')) $('all-projects').close(); });
  $('find-project').addEventListener('input', () => {
    const q = $('find-project').value.trim().toLowerCase();
    for (const li of $('all-project-list').children) li.hidden = !li.querySelector('.project-name').textContent.toLowerCase().includes(q);
  });

  async function setRoot(useDefault) {
    try {
      const firstTime = !(await kajiba.projects.root());
      await kajiba.projects.setRoot(useDefault);
      note('');
      await render();
      // The first-run buttons are gone: the focus goes on to the next thing to do, naming a project.
      if (firstTime && !$('new-project').hidden) $('project-name').focus();
    } catch (err) {
      note('Could not use that folder: ' + err.message, true);
    }
  }

  $('btn-default-root').addEventListener('click', () => setRoot(true));
  $('btn-pick-root').addEventListener('click', () => setRoot(false));
  $('btn-change-root').addEventListener('click', () => setRoot(false));

  $('new-project').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = $('project-name').value;
    if (!name.trim()) {
      note('Type a name for the project first.', true);
      $('project-name').focus();
      return;
    }
    try {
      const made = await kajiba.projects.create(name);
      $('project-name').value = '';
      await render();
      note('Made ' + made + '. Open it in Cut, Bloom or Wave from the list.');
    } catch (err) {
      note(err.message + '.', true);
      $('project-name').focus();
    }
  });

  render().catch((err) => note('Could not read the projects: ' + err.message, true));
})();
