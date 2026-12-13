// Leaving an editor with work that is not saved (John, 2026-11-23): Kajiba's own box, in the
// editor's colours and with no sound, worded as programs word it: "Save changes before leaving?"
// with Save, Don't save and Cancel. It took over from Windows' own box (Electron's), which had a
// sound and a wording of its own.
//
// It catches the two ways out of an editor: a link in the page (Kajiba in the header) and closing
// the window (the main process hands the close to the page, kajiba.window). Anything else that
// unloads the page (a test's page.goto) still meets beforeunload and the main process's quiet box.
//
//   KajibaLeave.attach({ unsaved, save, copies, running })
//     unsaved()  true while there is work to lose
//     save()     the editor's Save project; awaited, then unsaved() says whether it worked
//     copies     the copy kept in case of a crash (shared/recover.js): it goes when the page is left this way
//     running()  what leaving would stop, in words ({ title, text }), or null: asked about first (Cut's Create, a clip of minutes)
//   KajibaLeave.settle({ unsaved, save, title, saveTitle, discardTitle, cancelTitle })
//     asks in the same box before something else that loses unsaved work (Wave's Open project). Resolves
//     to whether to go on: there is nothing to lose, Don't save, or a Save that worked.
//   KajibaLeave.ask(words)  the box alone: 'save', 'discard' or 'cancel' (for tests and the console)
(function (root) {
  'use strict';

  const doc = root.document;
  const el = (tag, props, ...children) => {
    const node = doc.createElement(tag);
    Object.assign(node, props || {});
    for (const child of children) node.append(child);
    return node;
  };

  let open = null; // the answer the open box will give, so a second request waits for the same one

  // The box: Save is the default (Enter), Escape is Cancel. Buttons and look are the project box's
  // (shared/kajiba.css, .kajiba-dialog).
  const LEAVING = {
    title: 'Save changes before leaving?',
    saveTitle: 'Save the project, then leave',
    discardTitle: 'Leave, and lose the changes',
    cancelTitle: 'Stay here (Escape)',
  };

  const ask = (words = LEAVING) => askIn({ title: words.title, text: "Your changes will be lost if you don't save them." }, [
    ['save', 'Save', words.saveTitle], ['discard', "Don't save", words.discardTitle], ['cancel', 'Cancel', words.cancelTitle],
  ]);
  const askStop = (words) => askIn(words, [['cancel', 'Stay', 'Stay here, and let it go on (Escape)'], ['discard', 'Leave', 'Stop it, and leave']]);

  // `words`: { title, text }. `buttons`: [answer, name, hover text], the first the default.
  function askIn(words, buttons) {
    if (open) return open;
    const before = doc.activeElement;
    const box = el('dialog', { className: 'kajiba-dialog', id: 'leave-box' });
    const title = el('h2', { id: 'leave-box-title', textContent: words.title });
    box.setAttribute('aria-labelledby', title.id);
    const row = buttons.map(([answer, name, hover], i) => el('button', { type: 'button', id: 'btn-leave-' + answer, className: i ? '' : 'primary', textContent: name, title: hover }));
    box.append(title, el('p', { textContent: words.text }), el('div', { className: 'kajiba-dialog-buttons' }, ...row));
    doc.body.append(box);
    open = new Promise((resolve) => {
      const done = (answer) => {
        box.close();
        box.remove();
        open = null;
        if (answer === 'cancel' && before && before.isConnected) before.focus();
        resolve(answer);
      };
      row.forEach((button, i) => button.addEventListener('click', () => done(buttons[i][0])));
      box.addEventListener('cancel', (ev) => { ev.preventDefault(); done('cancel'); });
    });
    box.showModal();
    row[0].focus();
    return open;
  }

  // Whether to go on: no work to lose, Don't save, or a Save that worked.
  async function settle({ unsaved, save, ...words }) {
    if (!unsaved()) return true;
    const answer = await ask({ ...LEAVING, ...words });
    if (answer === 'discard') return true;
    if (answer === 'cancel') return false;
    await save();
    return !unsaved();
  }

  function attach({ unsaved, save, copies, running = () => null }) {
    let leaving = false;
    async function mayLeave() {
      const stops = running();
      if (stops && (await askStop(stops)) !== 'discard') return false;
      if (!(await settle({ unsaved, save }))) return false;
      await copies.end();
      return true;
    }

    // The safety net for anything that unloads the page some other way.
    root.addEventListener('beforeunload', (ev) => {
      if (leaving) return;
      if (!unsaved()) {
        copies.gone();
        return;
      }
      ev.preventDefault();
      ev.returnValue = '';
    });

    // A link that leaves this page in this window.
    doc.addEventListener('click', async (ev) => {
      const link = ev.target instanceof root.Element ? ev.target.closest('a[href]') : null;
      if (!link || ev.defaultPrevented || ev.button !== 0 || ev.ctrlKey || ev.shiftKey || ev.metaKey || ev.altKey) return;
      if ((link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      const to = new URL(link.href, root.location.href);
      if (to.origin !== root.location.origin || (to.pathname === root.location.pathname && to.hash)) return;
      if (!unsaved() && !running()) return;
      ev.preventDefault();
      if (await mayLeave()) {
        leaving = true;
        root.location.href = to.href;
      }
    }, true);

    // Closing the window: the main process asks the page, and the page closes it.
    const win = root.kajiba && root.kajiba.window;
    if (win) {
      win.onCloseRequest(async () => {
        if (await mayLeave()) {
          leaving = true;
          win.close();
        }
      });
    }
  }

  const api = { attach, settle, ask };
  root.KajibaLeave = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
