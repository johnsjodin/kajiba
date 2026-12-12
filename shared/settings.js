// The Settings window, the same in all three editors (docs/settings.md; John, 2026-12-11: "Det låter som en smart lösning"): a box
// with a tab for what all of Kajiba shares (General: where the projects, Bloom's pictures and characters, ComfyUI and Forge are) and a tab for the editor's own, the
// choices made once that would otherwise take room in its panels. The editor's tab is its own markup, #settings-<editor> in its
// index.html, moved into the box the first time it opens, so its controls keep their ids and their code. File > Settings opens it,
// and Ctrl+, (Keys.COMMON settings) from anywhere in the editor.
//
// Needs window.kajiba.settings and .projects (main/preload.js) and Keys (shared/keys.js); runs by itself when the page loads.
(function (root) {
  'use strict';
  const doc = root.document;
  const editor = doc.documentElement.dataset.editor;
  const api = root.kajiba;
  const NAMES = { cut: 'Cut', bloom: 'Bloom', wave: 'Wave' };
  const HELD = 'Close the project first (File > Close project): its Save writes where it is';
  const opening = []; // what the editor does when the box opens (Bloom asks ComfyUI for its lists again)

  const el = (tag, props, ...children) => {
    const node = doc.createElement(tag);
    Object.assign(node, props || {});
    for (const child of children) node.append(child);
    return node;
  };

  let box = null, general = null, status = null, tabs = null, panels = [], before = null, projectsIn = null;

  // The line under the panels: an error in red, as the editors' status lines (UX review 2026-12-11 (10), L3).
  function say(text, error) {
    status.textContent = text;
    status.classList.toggle('error', !!error && !!text);
  }

  // General: the projects folder, the folder for Bloom's pictures made without a project, its characters', and ComfyUI's and Forge's, each
  // with Choose and Default, kept the moment they are chosen (docs/first-run.md). The projects, pictures and characters count at once; ComfyUI and
  // Forge are read when Kajiba starts, so a change of those counts from then. The projects folder is not changed under an open
  // project: its Save would write in the new folder (File > Close project first).
  async function showGeneral(said) {
    const { folders, home, moved } = await api.settings.folders();
    const open = root.KajibaProject && root.KajibaProject.current();
    general.replaceChildren();
    // Another projects folder than the window showed: the editor's undo steps forget their projects (Session.forgetProjects).
    const at = folders.projectsRoot.chosen || folders.projectsRoot.default;
    if (projectsIn !== null && projectsIn !== at) root.dispatchEvent(new root.Event(root.Session.MOVED));
    projectsIn = at;
    const row = (label, value, title, ...buttons) => {
      // A long path is cut at its start, where it is like the others, and keeps the folder's own name (UX review 2026-12-11-3,
      // L3): the box runs right to left, the path in it left to right.
      const text = el('bdi', { textContent: value });
      text.dir = 'ltr';
      const path = el('span', { className: 'kajiba-settings-path', title: value }, text);
      general.append(el('div', { className: 'kajiba-settings-row', title }, el('span', { className: 'kajiba-settings-name', textContent: label }), path, ...buttons));
    };
    for (const [key, f] of Object.entries(folders)) {
      const now = f.chosen || f.default;
      const held = key === 'projectsRoot' && !!open; // under an open project
      const choose = el('button', {
        type: 'button', textContent: 'Choose', disabled: held,
        title: held ? HELD : f.made ? 'Pick the folder for ' + f.name.toLowerCase() : 'Pick the folder ' + f.name + ' is in',
      });
      const back = el('button', { type: 'button', textContent: 'Default', title: held ? HELD : 'Go back to ' + f.default, disabled: !f.chosen || held });
      choose.dataset.folder = key;
      back.dataset.folder = key;
      choose.addEventListener('click', () => pick(key, () => api.settings.chooseFolder(key)));
      back.addEventListener('click', () => pick(key, () => api.settings.defaultFolder(key)));
      row(f.name, now + (f.chosen ? '' : ' (default)'), f.what + ': ' + now, choose, back);
      const later = !f.now && f.inUse && f.inUse.toLowerCase() !== now.toLowerCase();
      // Why it is greyed stands in the window too: a disabled button takes no focus, so its hover text is the mouse's only (L9).
      const more = held ? '. Close the project to change it.' : later ? '. Kajiba uses ' + f.inUse + ' until it starts again.' : '.';
      general.append(el('p', { className: 'kajiba-dialog-label', textContent: f.what + more }));
    }
    // Kajiba's own folder could not be written in (installed under Program Files): its defaults are in Documents instead.
    if (moved) general.append(el('p', { className: 'kajiba-dialog-label', textContent: 'Kajiba\'s own folder cannot be written in, so its defaults are in ' + home + '.' }));
    say(said || '', true);
  }

  async function pick(key, ask) {
    try {
      const got = await ask();
      await showGeneral(got.error || '');
      // A folder the main process asks about first (a ComfyUI on another computer): the question under the rows, Cancel focused.
      if (got.ask) {
        const answer = (keep) => pick(key, () => api.settings.confirmFolder(key, keep));
        const use = el('button', { type: 'button', textContent: 'Use it', title: 'Keep this folder: Kajiba starts ComfyUI from it' });
        const cancel = el('button', { type: 'button', textContent: 'Cancel', title: 'Keep the folder as it was' });
        use.addEventListener('click', () => answer(true));
        cancel.addEventListener('click', () => answer(false));
        const question = el('p', { textContent: got.ask });
        question.setAttribute('role', 'alert');
        general.append(el('div', { className: 'kajiba-settings-ask' }, question, el('div', { className: 'kajiba-dialog-buttons' }, use, cancel)));
        cancel.focus();
        return;
      }
    } catch (err) {
      say(String(err && err.message), true);
    }
    const again = general.querySelector('button[data-folder="' + key + '"]');
    if (again) again.focus();
  }

  // Where the focus starts in the box: the first tab, or with General alone (Cut, Wave) the heading. Never a row's button, which
  // showGeneral replaces: the focus fell out of the box with it, and the keys went to the editor behind (UX review 2026-12-11-3, H1).
  function focusStart() {
    (tabs.hidden ? box.querySelector('h2') : tabs.querySelector('[aria-selected="true"]')).focus();
  }

  // A list an error is about: marked, and said in the box's own line, until it is changed or the box closes.
  let invalid = null;
  function unmark() {
    if (invalid) invalid.removeAttribute('aria-invalid');
    invalid = null;
  }

  function show(i) {
    panels.forEach((panel, j) => { panel.hidden = j !== i; });
    [...tabs.children].forEach((tab, j) => {
      tab.setAttribute('aria-selected', String(j === i));
      tab.tabIndex = j === i ? 0 : -1;
    });
  }

  // The box, built once: the editor's tab first, since it is what is opened for most often; General after it.
  function build() {
    status = el('p', { className: 'kajiba-dialog-status' });
    status.setAttribute('role', 'status');
    tabs = el('div', { className: 'kajiba-tabs' });
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Settings');
    general = el('div', { className: 'kajiba-settings-panel' });
    const own = doc.getElementById('settings-' + editor);
    const named = [];
    if (own) {
      own.hidden = false;
      own.classList.add('kajiba-settings-panel');
      named.push([NAMES[editor], own, 'What only ' + NAMES[editor] + ' uses']);
    }
    named.push(['General', general, 'What all of Kajiba uses: where the projects, Bloom\'s pictures and characters, ComfyUI and Forge are']);
    panels = named.map(([, panel]) => panel);
    tabs.hidden = panels.length < 2; // Cut and Wave have nothing of their own yet: General alone, without a tab row
    named.forEach(([name, panel, title], i) => {
      const tab = el('button', { type: 'button', textContent: name, title, id: 'settings-tab-' + i });
      tab.setAttribute('role', 'tab');
      panel.id = panel.id || 'settings-panel-' + i;
      tab.setAttribute('aria-controls', panel.id);
      if (!tabs.hidden) {
        panel.setAttribute('role', 'tabpanel');
        panel.setAttribute('aria-labelledby', tab.id);
      }
      tab.addEventListener('click', () => show(i));
      tabs.append(tab);
    });
    // Left and Right go from tab to tab, Home and End to the first and the last, as in any tab list.
    tabs.addEventListener('keydown', (ev) => {
      const at = [...tabs.children].findIndex((t) => t.getAttribute('aria-selected') === 'true');
      const to = { ArrowRight: (at + 1) % panels.length, ArrowLeft: (at + panels.length - 1) % panels.length, Home: 0, End: panels.length - 1 }[ev.key];
      if (to === undefined) return;
      ev.preventDefault();
      show(to);
      tabs.children[to].focus();
    });
    const close = el('button', { type: 'button', textContent: 'Close', title: 'Close the settings (Escape). A change counts at once' });
    close.addEventListener('click', () => box.close());
    const heading = el('h2', { id: 'kajiba-settings-title', textContent: 'Settings', tabIndex: -1 });
    box = el('dialog', { className: 'kajiba-dialog kajiba-settings', id: 'kajiba-settings' }, heading, tabs, ...panels, status, el('div', { className: 'kajiba-dialog-buttons' }, close));
    box.setAttribute('aria-labelledby', 'kajiba-settings-title');
    // The editor's keys do nothing while the box is open, and a list's own Escape closes only the list.
    box.addEventListener('keydown', (ev) => ev.stopPropagation());
    // A changed value is no longer the one the error was about: the mark and the line go (UX review 2026-12-11-4, L1). A change
    // that is refused again says so again.
    box.addEventListener('change', (ev) => {
      if (ev.target !== invalid) return;
      unmark();
      say('');
    });
    // The focus back where it was before the box: a box or button, or nothing (the picture, the wave), so that Space plays or pans
    // again (UX review 2026-12-11-3, M1). Opened from the File menu, that is where the menu had put it back.
    box.addEventListener('close', () => {
      unmark();
      say('');
      if (before && before !== doc.body && before.isConnected && before.offsetParent !== null) before.focus();
      else if (box.contains(doc.activeElement)) doc.activeElement.blur();
    });
    doc.body.append(box);
  }

  async function open() {
    if (!api || !api.settings || (box && box.open) || doc.querySelector('dialog[open]')) return;
    before = doc.activeElement;
    if (!box) build();
    show(0);
    box.showModal();
    focusStart();
    for (const fn of opening) { try { fn(); } catch (err) { /* the list stays as it was */ } }
    await showGeneral();
    if (box.open && !box.contains(doc.activeElement)) focusStart();
  }

  // The window open on the tab that holds `control`, with the focus on it: an error about a setting shows the setting (the
  // Detailer's or ControlNet's model when there is none), marked, with `why` in the box's own line (UX review 2026-12-11-3, M2).
  async function reveal(control, why) {
    if (!box || !box.open) await open();
    const i = panels.findIndex((panel) => panel.contains(control));
    if (i < 0 || !box.open) return;
    show(i);
    if (why) {
      unmark();
      invalid = control;
      control.setAttribute('aria-invalid', 'true');
      say(why, true);
    }
    control.focus();
  }

  // The window open on General with a folder's Choose ready to be pressed (Bloom's Characters when there is no library where it looked).
  async function revealFolder(key) {
    if (!box || !box.open) await open();
    if (!box.open) return;
    show(panels.indexOf(general));
    const choose = general.querySelector('button[data-folder="' + key + '"]');
    if (choose) choose.focus();
  }

  // A key while the box is open but the focus is outside it (it should never be) goes no further than here: the editor behind the
  // box must not take Delete, Ctrl+Z or Space (UX review 2026-12-11-3, H1). Escape still closes the box. Added when the script
  // loads, so that it comes before the editors' own listeners.
  root.addEventListener('keydown', (ev) => {
    if (!box || !box.open || box.contains(ev.target)) return;
    ev.stopImmediatePropagation();
    ev.preventDefault();
    if (ev.key === 'Escape') box.close();
    else focusStart();
  }, true);

  // A list in the editor's tab with nothing in it says so, greyed, with the value '' it had (John, 2026-12-11: "None yet"): the
  // models come once ComfyUI has started. Watched, since each editor fills its lists in its own code and at its own times.
  function sayEmpty(own) {
    const mark = (select) => {
      if (select.options.length) return;
      const none = el('option', { value: '', textContent: 'None yet', disabled: true, selected: true });
      select.append(none);
    };
    own.querySelectorAll('select').forEach(mark);
    new MutationObserver((changes) => {
      for (const c of changes) if (c.target.matches && c.target.matches('select')) mark(c.target);
    }).observe(own, { childList: true, subtree: true });
  }

  function attach() {
    const own = doc.getElementById('settings-' + editor);
    if (own) sayEmpty(own);
    const button = doc.getElementById('btn-settings');
    // After the menu has closed and put the focus back (shared/menubar.js; Wave's own rule), so that the box goes back there too.
    if (button) button.addEventListener('click', () => { setTimeout(open); });
    // Ctrl+, from anywhere in the editor, also from a box (it changes nothing there).
    root.addEventListener('keydown', (ev) => {
      if (!root.Keys || root.Keys.action(root.Keys.COMMON, ev) !== 'settings') return;
      ev.preventDefault();
      open();
    });
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', attach);
  else attach();

  // Where a control is: in the editor's own tab (#settings-<editor>), whether or not the window has been opened yet.
  const holds = (control) => !!(control && control.closest('#settings-' + editor));

  // say(text, error): the window's line, for a control of an editor's own tab.
  root.KajibaSettings = { open, say, reveal, revealFolder, holds, onOpen: (fn) => opening.push(fn), isOpen: () => !!(box && box.open) };
})(typeof globalThis !== 'undefined' ? globalThis : this);
