// The project an editor works in, and the box that picks one. The same in all
// three editors (design: "Menyn"): Save project without a project, Save
// project as and Open project all ask here. The project's name lives in the
// page's address (?project=...), so going back to the start page and in again
// keeps it. Needs window.kajiba (main/preload.js) and shared/session.js.
(function (root) {
  'use strict';

  function current() {
    return root.Session.projectFrom(root.location.search);
  }

  // Makes `name` the page's project, in the address too, without loading anything.
  function setCurrent(name) {
    const url = new URL(root.location.href);
    if (name) url.searchParams.set('project', name);
    else url.searchParams.delete('project');
    root.history.replaceState(null, '', url.pathname + url.search + url.hash);
  }

  const el = (tag, props, ...children) => {
    const node = root.document.createElement(tag);
    Object.assign(node, props || {});
    for (const child of children) node.append(child);
    return node;
  };

  // Asks for a project: one of those in the projects folder, or a new one by
  // name. `title` heads the box, `allowNew` offers a new project (not when
  // opening). Resolves to the project's name, or null when cancelled. The first
  // time, when no projects folder is chosen yet, it asks for that first.
  function choose({ title, allowNew = true } = {}) {
    const kajiba = root.kajiba;
    return new Promise((resolve) => {
      const status = el('p', { className: 'kajiba-dialog-status', role: 'status' });
      const list = el('ul', { className: 'kajiba-project-list' });
      const name = el('input', { type: 'text', maxLength: 120, placeholder: 'New project name', title: 'The name of a new project folder, for example Ada laughing', autocomplete: 'off' });
      const create = el('button', { type: 'submit', textContent: 'Create and use', title: 'Make a new project folder with this name and use it' });
      const cancel = el('button', { type: 'button', textContent: 'Cancel', title: 'Close without choosing a project (Escape)' });
      const form = el('form', { className: 'kajiba-new-project' }, name, create);
      form.hidden = !allowNew;
      const box = el('dialog', { className: 'kajiba-dialog' },
        el('h2', { textContent: title || 'Choose a project' }), list, form, status, el('div', { className: 'kajiba-dialog-buttons' }, cancel));
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        box.close();
        box.remove();
        resolve(value);
      };
      const say = (text) => { status.textContent = text; };

      async function fill() {
        list.textContent = '';
        let rootDir = await kajiba.projects.root();
        if (!rootDir) {
          const where = await kajiba.projects.defaultRoot();
          const useDefault = el('button', { type: 'button', className: 'primary', textContent: 'Use ' + where, title: 'Keep the projects in a folder called projects in your Documents folder' });
          const pick = el('button', { type: 'button', textContent: 'Choose a folder', title: 'Pick the folder for the projects yourself' });
          const set = async (useIt) => {
            try {
              rootDir = await kajiba.projects.setRoot(useIt);
              if (rootDir) fill();
            } catch (err) {
              say('Could not use that folder: ' + err.message);
            }
          };
          useDefault.addEventListener('click', () => set(true));
          pick.addEventListener('click', () => set(false));
          list.append(el('li', { className: 'kajiba-first-run' }, el('span', { textContent: 'Where should Kajiba keep its projects?' }), useDefault, pick));
          form.hidden = true;
          return;
        }
        form.hidden = !allowNew;
        const projects = await kajiba.projects.list();
        for (const project of projects) {
          const button = el('button', { type: 'button', textContent: project.name, title: 'Use the project ' + project.name });
          button.addEventListener('click', () => done(project.name));
          list.append(el('li', null, button));
        }
        if (!projects.length) say(allowNew ? 'No projects yet: type a name for a new one.' : 'No projects yet.');
        (allowNew ? name : list.querySelector('button') || cancel).focus();
      }

      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (!name.value.trim()) {
          say('Type a name for the new project first.');
          name.focus();
          return;
        }
        try {
          done(await kajiba.projects.create(name.value));
        } catch (err) {
          say(err.message + '.');
          name.focus();
        }
      });
      cancel.addEventListener('click', () => done(null));
      box.addEventListener('cancel', (ev) => { ev.preventDefault(); done(null); });
      root.document.body.append(box);
      box.showModal();
      fill().catch((err) => say('Could not read the projects: ' + err.message));
    });
  }

  // Asks whether to replace what is saved in a project: a box in the page, never
  // a system dialog (one of those waited on John's screen during the tests).
  // `title` heads it, `text` says what happens, `replaceTitle` and `cancelTitle`
  // are the buttons' hover texts. Resolves true for Replace, false for Cancel or
  // Escape. Cancel has the focus, so Enter does nothing harmful.
  function askReplace({ title, text, replaceTitle, cancelTitle }) {
    return new Promise((resolve) => {
      const replace = el('button', { type: 'button', id: 'btn-replace-yes', className: 'primary', textContent: 'Replace', title: replaceTitle || 'Replace what is saved there' });
      const cancel = el('button', { type: 'button', id: 'btn-replace-no', textContent: 'Cancel', title: cancelTitle || 'Save nothing (Escape)' });
      const box = el('dialog', { className: 'kajiba-dialog', id: 'replace-box' },
        el('h2', { textContent: title }), el('p', { textContent: text }),
        el('div', { className: 'kajiba-dialog-buttons' }, cancel, replace));
      const done = (yes) => {
        box.close();
        box.remove();
        resolve(yes);
      };
      replace.addEventListener('click', () => done(true));
      cancel.addEventListener('click', () => done(false));
      box.addEventListener('cancel', (ev) => { ev.preventDefault(); done(false); });
      root.document.body.append(box);
      box.showModal();
      cancel.focus();
    });
  }

  root.KajibaProject = { current, setCurrent, choose, askReplace };
})(typeof globalThis !== 'undefined' ? globalThis : this);
