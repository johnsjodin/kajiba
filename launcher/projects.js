// The start page's projects: where they are kept (chosen the first time), the
// list, newest first, with a way into each editor, and a new project.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const kajiba = window.kajiba;

  const note = (text, isError) => {
    $('projects-note').textContent = text || '';
    $('projects-note').classList.toggle('error', !!isError);
  };

  const when = (ms) => new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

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
      a.href = Session.editorUrl(editor, project.name);
      a.textContent = Session.NAMES[editor];
      a.title = project.editors.includes(editor)
        ? 'Open ' + project.name + ' in ' + Session.NAMES[editor] + ', where you left it'
        : 'Start ' + project.name + "'s " + Session.NAMES[editor] + ' part';
      open.append(a);
    }
    li.append(name, date, open);
    return li;
  }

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
    if (!root) {
      $('default-root').textContent = await kajiba.projects.defaultRoot();
      return;
    }
    const projects = await kajiba.projects.list();
    for (const project of projects) list.append(row(project));
    list.hidden = !projects.length;
    if (!projects.length) note('No projects yet. Type a name above and click Create.');
  }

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
