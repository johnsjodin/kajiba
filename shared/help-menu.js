// The Help menu, the same in all three editors (John, 2026-12-09: "En knapp som öppnar en enkel error log från Help-menyn",
// "två tabbar ... en för comfy-fel och en för bloom-fel"): Help opens the help page in a window of its own (F1 does too), and
// Error log shows today's errors in a box, a tab for each log the editor has: Bloom's ComfyUI and Bloom, Cut's and Wave's their
// own. The logs are files in the main process (main/log.js), one a day, so the box starts empty each day and the old days stay on
// disk.
//
// It also writes the editor's own log: an error the page did not catch, and each error the editor says in its status line
// (KajibaErrorLog.report). Needs window.kajiba.log (main/preload.js); runs by itself when the page loads.
(function (root) {
  'use strict';
  const doc = root.document;
  const editor = doc.documentElement.dataset.editor;
  const api = root.kajiba && root.kajiba.log;
  const TABS = {
    comfyui: { name: 'ComfyUI', title: 'What ComfyUI said when a run failed or it could not start, in full: the node, the error and its traceback' },
    cut: { name: 'Cut', title: 'The errors Cut showed in its status line, and any it did not catch' },
    bloom: { name: 'Bloom', title: 'The errors Bloom showed in its status line, and any it did not catch' },
    wave: { name: 'Wave', title: 'The errors Wave showed in its status line, and any it did not catch' },
  };
  const kinds = editor === 'bloom' ? ['comfyui', 'bloom'] : [editor];

  // An error the editor said, or one the page did not catch, into the editor's log. The same text again within two seconds is
  // one entry: an error in a loop writes once.
  let last = '', lastAt = 0;
  function report(text) {
    const said = String(text == null ? '' : text).trim();
    if (!said || !api || !TABS[editor]) return;
    const now = Date.now();
    if (said === last && now - lastAt < 2000) return;
    last = said;
    lastAt = now;
    api.write(editor, said).catch(() => { /* a log that cannot be written stops nothing */ });
  }
  root.addEventListener('error', (ev) => report('Not caught: ' + ((ev.error && ev.error.stack) || ev.message + ' (' + ev.filename + ':' + ev.lineno + ')')));
  root.addEventListener('unhandledrejection', (ev) => report('Not caught: ' + ((ev.reason && ev.reason.stack) || String(ev.reason))));

  const el = (tag, props, ...children) => {
    const node = doc.createElement(tag);
    Object.assign(node, props || {});
    for (const child of children) node.append(child);
    return node;
  };

  // The box: a tab for each log, today's text, Copy and Close. Escape closes it; the keys go no further than the box.
  async function open() {
    if (!api || doc.querySelector('dialog.kajiba-error-log')) return;
    const before = doc.activeElement;
    const text = el('textarea', { className: 'kajiba-error-text', readOnly: true, spellcheck: false, rows: 18, placeholder: 'No errors today.' });
    text.setAttribute('aria-label', 'Today\'s errors');
    text.title = 'Today\'s errors, newest last, each with its date and time';
    const status = el('p', { className: 'kajiba-dialog-status' });
    status.setAttribute('role', 'status');
    const copy = el('button', { type: 'button', className: 'primary', textContent: 'Copy', title: 'Copy the log shown, to paste it into a message' });
    const close = el('button', { type: 'button', textContent: 'Close', title: 'Close the error log (Escape)' });
    const tabs = el('div', { className: 'kajiba-tabs' });
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Logs');
    const box = el('dialog', { className: 'kajiba-dialog kajiba-error-log' }, el('h2', { id: 'kajiba-error-log-title', textContent: 'Error log' }));
    box.setAttribute('aria-labelledby', 'kajiba-error-log-title');
    if (kinds.length > 1) box.append(tabs);
    box.append(text, status, el('div', { className: 'kajiba-dialog-buttons' }, close, copy));

    let shown = null, folder = '';
    async function show(kind) {
      shown = kind;
      for (const tab of tabs.children) {
        const on = tab.dataset.kind === kind;
        tab.setAttribute('aria-selected', String(on));
        tab.tabIndex = on ? 0 : -1;
      }
      const got = await api.read(kind);
      if (shown !== kind) return;
      folder = got.folder;
      text.value = got.text;
      text.scrollTop = text.scrollHeight;
      status.textContent = 'Today\'s ' + TABS[kind].name + ' errors, newest last. Every day has a file of its own in ' + folder + '.';
    }
    for (const kind of kinds) {
      const tab = el('button', { type: 'button', textContent: TABS[kind].name, title: TABS[kind].title });
      tab.dataset.kind = kind;
      tab.setAttribute('role', 'tab');
      tab.addEventListener('click', () => show(kind));
      tabs.append(tab);
    }
    // Left and Right go from tab to tab, as in any tab list.
    tabs.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      const i = (kinds.indexOf(shown) + (ev.key === 'ArrowRight' ? 1 : kinds.length - 1)) % kinds.length;
      show(kinds[i]);
      tabs.children[i].focus();
    });
    copy.addEventListener('click', async () => {
      try {
        await root.navigator.clipboard.writeText(text.value);
        status.textContent = text.value ? 'Copied the ' + TABS[shown].name + ' log.' : 'The ' + TABS[shown].name + ' log is empty today: nothing to copy.';
      } catch (err) {
        status.textContent = 'Could not copy: ' + String(err && err.message);
      }
    });
    close.addEventListener('click', () => box.close());
    box.addEventListener('keydown', (ev) => ev.stopPropagation());
    // The focus back where it was, or on the Help menu's heading when that was the command in the menu, now closed.
    box.addEventListener('close', () => {
      box.remove();
      const back = before && before.isConnected && before.offsetParent !== null ? before : doc.querySelector('#menu-help > summary');
      if (back && typeof back.focus === 'function') back.focus();
    });
    doc.body.append(box);
    box.showModal();
    await show(kinds[0]);
    (kinds.length > 1 ? tabs.children[0] : copy).focus();
  }

  // Help opens the page in a window of its own (main/main.js opens a help address there).
  function attach() {
    const help = doc.getElementById('btn-help'), log = doc.getElementById('btn-error-log');
    if (help) help.addEventListener('click', () => root.open('help.html', '_blank'));
    if (log) log.addEventListener('click', () => { open(); });
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', attach);
  else attach();

  root.KajibaErrorLog = { report, open, kinds };
})(typeof globalThis !== 'undefined' ? globalThis : this);
