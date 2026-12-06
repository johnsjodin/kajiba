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

  // Shows the page's project in `node` (the header's #project-name): Session.projectLabel.
  function showIn(node) {
    const label = root.Session.projectLabel(current());
    node.textContent = label.text;
    node.title = label.title;
    node.classList.toggle('none', label.none);
  }

  const el = (tag, props, ...children) => {
    const node = root.document.createElement(tag);
    Object.assign(node, props || {});
    for (const child of children) node.append(child);
    return node;
  };

  let boxes = 0;
  // A box (`dialog`) named by its heading, shown as a modal, and closed by
  // `close()`, which gives the focus back to where it was before (UX review 2026-11-22).
  function modal(heading, ...children) {
    const id = 'kajiba-box-title-' + (++boxes);
    const box = el('dialog', { className: 'kajiba-dialog' }, el('h2', { id, textContent: heading }), ...children);
    box.setAttribute('aria-labelledby', id);
    const before = root.document.activeElement;
    // Space with Ctrl, Alt, Shift or Meta is an editor's shortcut (Wave's Play song), never a press of one of the box's
    // buttons: Ctrl+Space opened or made a project (UX review 2026-12-06 (2), M1). Plain Space presses, and a box one types in keeps it.
    box.addEventListener('keydown', (ev) => {
      if (ev.key === ' ' && (ev.ctrlKey || ev.altKey || ev.shiftKey || ev.metaKey) && !(ev.target instanceof root.HTMLInputElement)) ev.preventDefault();
    });
    root.document.body.append(box);
    box.showModal();
    box.closeAndReturn = () => {
      box.close();
      box.remove();
      giveBack(before);
    };
    return box;
  }

  // Focuses `el` again; a button the editor holds disabled while it works
  // (Save project while it saves) gets it once it is enabled, if nothing else took it meanwhile.
  function giveBack(target) {
    if (!target || target === root.document.body || !target.isConnected || typeof target.focus !== 'function') return;
    if (!target.disabled) {
      target.focus();
      return;
    }
    const watch = new root.MutationObserver(() => {
      if (target.disabled) return;
      watch.disconnect();
      const now = root.document.activeElement;
      if (!now || now === root.document.body) target.focus();
    });
    watch.observe(target, { attributes: true, attributeFilter: ['disabled'] });
    root.setTimeout(() => watch.disconnect(), 60000);
  }

  // Asks for a project: one of those in the projects folder, or a new one by
  // name. `title` heads the box, `allowNew` offers a new project (not when
  // opening). Resolves to the project's name, or null when cancelled. The first
  // time, when no projects folder is chosen yet, it asks for that first.
  function choose({ title, allowNew = true } = {}) {
    const kajiba = root.kajiba;
    return new Promise((resolve) => {
      const status = el('p', { className: 'kajiba-dialog-status', role: 'status' });
      const listLabel = el('p', { className: 'kajiba-dialog-label', id: 'kajiba-projects-label', textContent: 'Projects' });
      const list = el('ul', { className: 'kajiba-project-list' });
      list.setAttribute('aria-labelledby', listLabel.id);
      const name = el('input', { type: 'text', id: 'kajiba-new-project-name', maxLength: 120, placeholder: 'For example Ada laughing', title: 'The name of a new project folder, for example Ada laughing', autocomplete: 'off' });
      const create = el('button', { type: 'submit', textContent: 'Create and use', title: 'Make a new project folder with this name and use it' });
      const cancel = el('button', { type: 'button', textContent: 'Cancel', title: 'Close without choosing a project (Escape)' });
      const form = el('form', { className: 'kajiba-new-project' },
        el('label', { className: 'kajiba-dialog-label', htmlFor: name.id, textContent: 'New project' }), name, create);
      form.hidden = !allowNew;
      const box = modal(title || 'Choose a project', listLabel, list, form, status, el('div', { className: 'kajiba-dialog-buttons' }, cancel));
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        box.closeAndReturn();
        resolve(value);
      };
      const say = (text) => { status.textContent = text; };

      async function fill() {
        list.textContent = '';
        listLabel.hidden = false;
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
          listLabel.hidden = true;
          form.hidden = true;
          useDefault.focus();
          return;
        }
        form.hidden = !allowNew;
        const projects = await kajiba.projects.list();
        const open = current();
        for (const project of projects) {
          const here = project.name === open;
          // The open project is marked (aria-current, and "(open now)" from kajiba.css); its name stays the button's text,
          // in a span of its own that a long name is cut short in, so the mark stays in view (UX review 2026-11-23, M5).
          const button = el('button', { type: 'button', title: (here ? 'The project open now: ' : 'Use the project ') + project.name },
            el('span', { className: 'kajiba-project-name', textContent: project.name }));
          if (here) button.setAttribute('aria-current', 'true');
          button.addEventListener('click', () => done(project.name));
          list.append(el('li', null, button));
        }
        listLabel.hidden = !projects.length;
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
      fill().catch((err) => say('Could not read the projects: ' + err.message));
    });
  }

  // Asks whether to replace what is saved in a project: a box in the page, never
  // a system dialog (one of those waited on John's screen during the tests).
  // `title` heads it, `text` says what happens, `replaceTitle` and `cancelTitle`
  // are the buttons' hover texts. Resolves true for Replace, false for Cancel or
  // Escape. Cancel has the focus, so Enter does nothing harmful, and Replace,
  // which throws the other work away, does not stand out (UX review 2026-11-22).
  function askReplace({ title, text, replaceTitle, cancelTitle }) {
    return new Promise((resolve) => {
      const replace = el('button', { type: 'button', id: 'btn-replace-yes', textContent: 'Replace', title: replaceTitle || 'Replace what is saved there' });
      const cancel = el('button', { type: 'button', id: 'btn-replace-no', textContent: 'Cancel', title: cancelTitle || 'Save nothing (Escape)' });
      const box = modal(title, el('p', { textContent: text }), el('div', { className: 'kajiba-dialog-buttons' }, cancel, replace));
      box.id = 'replace-box';
      const done = (yes) => {
        box.closeAndReturn();
        resolve(yes);
      };
      replace.addEventListener('click', () => done(true));
      cancel.addEventListener('click', () => done(false));
      box.addEventListener('cancel', (ev) => { ev.preventDefault(); done(false); });
      cancel.focus();
    });
  }

  // What a project has of an editor's (its project.json), or null. This is the only way to read it.
  const load = async (name, editor) => root.Session.parsed(await root.kajiba.projects.load(name, editor), name);

  root.KajibaProject = { current, setCurrent, showIn, choose, askReplace, load };
})(typeof globalThis !== 'undefined' ? globalThis : this);
