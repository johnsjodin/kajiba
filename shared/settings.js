// The Settings window, the same in all three editors (docs/settings.md; John, 2026-12-11: "Det låter som en smart lösning"): a box
// with a tab for what all of Kajiba shares (General: where the projects, ComfyUI and Forge are) and a tab for the editor's own, the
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
  const opening = []; // what the editor does when the box opens (Bloom asks ComfyUI for its lists again)

  const el = (tag, props, ...children) => {
    const node = doc.createElement(tag);
    Object.assign(node, props || {});
    for (const child of children) node.append(child);
    return node;
  };

  let box = null, general = null, status = null, tabs = null, panels = [], before = null;

  // General: the projects folder as it is (changed on the start page, where the projects are, never under an open project), and
  // ComfyUI's and Forge's, each with Choose and Default. Those two are read when Kajiba starts, so a change counts from then.
  async function showGeneral(said) {
    const [projects, folders] = await Promise.all([api.projects.root(), api.settings.folders()]);
    general.replaceChildren();
    const row = (label, value, title, ...buttons) => {
      const path = el('span', { className: 'kajiba-settings-path', textContent: value, title: value });
      general.append(el('div', { className: 'kajiba-settings-row', title }, el('span', { className: 'kajiba-settings-name', textContent: label }), path, ...buttons));
    };
    row('Projects', projects || 'None chosen yet', 'Where Kajiba keeps its projects. Change it on the start page, where the projects are listed');
    general.append(el('p', { className: 'kajiba-dialog-label', textContent: 'The projects folder is changed on the start page, where its projects are listed.' }));
    for (const [key, f] of Object.entries(folders)) {
      const now = f.chosen || f.default;
      const choose = el('button', { type: 'button', textContent: 'Choose', title: 'Pick the folder ' + f.name + ' is in' });
      const back = el('button', { type: 'button', textContent: 'Default', title: 'Go back to ' + f.default, disabled: !f.chosen });
      choose.dataset.folder = key;
      back.dataset.folder = key;
      choose.addEventListener('click', () => pick(key, () => api.settings.chooseFolder(key)));
      back.addEventListener('click', () => pick(key, () => api.settings.defaultFolder(key)));
      row(f.name, now + (f.chosen ? '' : ' (default)'), f.what + ': ' + now, choose, back);
      const later = f.inUse && f.inUse.toLowerCase() !== now.toLowerCase();
      general.append(el('p', { className: 'kajiba-dialog-label', textContent: f.what + (later ? '. Kajiba uses ' + f.inUse + ' until it starts again.' : '.') }));
    }
    status.textContent = said || '';
  }

  async function pick(key, ask) {
    try {
      const got = await ask();
      await showGeneral(got.error || '');
    } catch (err) {
      status.textContent = String(err && err.message);
    }
    const again = general.querySelector('button[data-folder="' + key + '"]');
    if (again) again.focus();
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
    named.push(['General', general, 'What all of Kajiba uses: where the projects, ComfyUI and Forge are']);
    panels = named.map(([, panel]) => panel);
    named.forEach(([name, panel, title], i) => {
      const tab = el('button', { type: 'button', textContent: name, title, id: 'settings-tab-' + i });
      tab.setAttribute('role', 'tab');
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      tab.addEventListener('click', () => show(i));
      tabs.append(tab);
    });
    // Left and Right go from tab to tab, as in any tab list.
    tabs.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      const at = [...tabs.children].findIndex((t) => t.getAttribute('aria-selected') === 'true');
      const i = (at + (ev.key === 'ArrowRight' ? 1 : panels.length - 1)) % panels.length;
      show(i);
      tabs.children[i].focus();
    });
    tabs.hidden = panels.length < 2; // Cut and Wave have nothing of their own yet: General alone, without a tab row
    const close = el('button', { type: 'button', textContent: 'Close', title: 'Close the settings (Escape). A change counts at once' });
    close.addEventListener('click', () => box.close());
    box = el('dialog', { className: 'kajiba-dialog kajiba-settings', id: 'kajiba-settings' }, el('h2', { id: 'kajiba-settings-title', textContent: 'Settings' }), tabs, ...panels, status, el('div', { className: 'kajiba-dialog-buttons' }, close));
    box.setAttribute('aria-labelledby', 'kajiba-settings-title');
    // The editor's keys do nothing while the box is open, and a list's own Escape closes only the list.
    box.addEventListener('keydown', (ev) => ev.stopPropagation());
    box.addEventListener('close', () => {
      const back = before && before.isConnected && before.offsetParent !== null ? before : doc.querySelector('#menu-file > summary');
      if (back && typeof back.focus === 'function') back.focus();
    });
    doc.body.append(box);
  }

  async function open() {
    if (!api || !api.settings || (box && box.open) || doc.querySelector('dialog[open]')) return;
    before = doc.activeElement;
    if (!box) build();
    show(0);
    box.showModal();
    if (!tabs.hidden) tabs.children[0].focus();
    for (const fn of opening) { try { fn(); } catch (err) { /* the list stays as it was */ } }
    await showGeneral();
  }

  // The window open on the tab that holds `control`, with the focus on it: an error about a setting shows the setting (the
  // Detailer's or ControlNet's model when there is none).
  async function reveal(control) {
    if (!box || !box.open) await open();
    const i = panels.findIndex((panel) => panel.contains(control));
    if (i < 0) return;
    show(i);
    control.focus();
  }

  function attach() {
    const button = doc.getElementById('btn-settings');
    if (button) button.addEventListener('click', () => { open(); });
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

  root.KajibaSettings = { open, reveal, holds, onOpen: (fn) => opening.push(fn), isOpen: () => !!(box && box.open) };
})(typeof globalThis !== 'undefined' ? globalThis : this);
