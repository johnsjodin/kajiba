// First start (docs/first-run.md): a row at the top of the start page until ComfyUI's folder is chosen, in Bloom's colour (its
// Create needs ComfyUI). The main process looks for ComfyUI (main/comfy-find.js) and keeps only the folder it found (Use it), or
// one picked in a dialog (Choose another, the Settings window's own way, settings:chooseFolder); then it starts ComfyUI and says
// what it has.
// The sentence has two lines and its folder is cut at its start, so that the folder's own name, the reason and the question are
// read in full; the whole path is in the hover text. Nothing moves when a button is used: the row has room for two lines from the
// start, Choose stands last and keeps its width, and the buttons stay, greyed, while ComfyUI is counted (UX review 2026-12-11 (10),
// M1, M2). The row lies over the name under it: the name's letters reach above their box (120 px, line height 1) and took the
// clicks on the row's lower half (measured 2026-12-11).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const row = $('comfy-row'), said = $('comfy-said'), use = $('btn-comfy-use'), choose = $('btn-comfy-choose'), download = $('comfy-download');
  const comfy = window.kajiba.comfy, settings = window.kajiba.settings;
  let asking = false; // a folder on another computer waits for Use it or Cancel (Settings.askFirst)

  // `dir`: the folder the sentence names, in an element of its own that is cut at its start, its text left to right.
  const say = (text, { dir = '', error = false } = {}) => {
    const at = dir ? text.indexOf(dir) : -1;
    if (at < 0) said.textContent = text;
    else {
      const name = document.createElement('bdi');
      name.dir = 'ltr';
      name.textContent = dir;
      const folder = document.createElement('span');
      folder.className = 'comfy-folder';
      folder.append(name);
      said.replaceChildren(text.slice(0, at), folder, text.slice(at + dir.length));
    }
    said.title = text;
    said.classList.toggle('error', error);
  };
  // The focus stays in the row when its button goes or is greyed: on the sentence, which says what happened (L1).
  const keepFocus = (change) => {
    const had = row.contains(document.activeElement);
    change();
    const now = document.activeElement;
    if (had && (!row.contains(now) || now.disabled || now.hidden)) said.focus();
  };
  // What the row offers: `use` and `choose` are the buttons' words, or nothing for a button not shown.
  const offer = ({ use: useText, choose: chooseText, download: link } = {}) => keepFocus(() => {
    use.hidden = !useText;
    choose.hidden = !chooseText;
    download.hidden = !link;
    if (useText) use.textContent = useText;
    if (chooseText) choose.textContent = chooseText;
    use.disabled = choose.disabled = false;
  });
  const chosenIn = (got) => got.folders.comfyRoot.chosen;

  // Once chosen: ComfyUI is started and asked what it has, so that a wrong folder shows at once.
  async function counted(root) {
    asking = false;
    keepFocus(() => { use.disabled = choose.disabled = true; });
    say('ComfyUI in ' + root + ' is chosen. Starting it to see what it has...', { dir: root });
    try {
      const got = await comfy.count();
      if (got.error) {
        say('ComfyUI in ' + root + ' is chosen, but it did not start: ' + got.error, { dir: root, error: true });
        return offer({ choose: 'Choose another' });
      }
      say('ComfyUI in ' + got.root + ' has ' + got.said + '. Bloom\'s Create uses it.', { dir: got.root });
      offer();
    } catch (err) {
      say('ComfyUI in ' + root + ' is chosen, but it could not be asked what it has: ' + err.message, { dir: root, error: true });
      offer({ choose: 'Choose another' });
    }
  }

  use.addEventListener('click', async () => {
    if (asking) return counted(chosenIn(await settings.confirmFolder('comfyRoot', true)));
    try {
      await counted(await comfy.use());
    } catch (err) {
      say(err.message, { error: true });
      offer({ choose: 'Choose another', download: true });
    }
  });

  choose.addEventListener('click', async () => {
    if (asking) {
      await settings.confirmFolder('comfyRoot', false);
      asking = false;
      say('Bloom\'s Create needs ComfyUI: choose the folder it is in.');
      return offer({ choose: 'Choose folder', download: true });
    }
    const got = await settings.chooseFolder('comfyRoot');
    if (got.error) {
      say(got.error, { dir: got.dir, error: true });
      return offer({ choose: 'Choose another', download: true });
    }
    if (got.ask) {
      asking = true;
      say(got.ask, { dir: got.dir });
      return offer({ use: 'Use it', choose: 'Cancel' });
    }
    if (chosenIn(got)) await counted(chosenIn(got));
  });

  (async () => {
    const found = await comfy.find();
    row.dataset.looked = 'true'; // what was found is shown (or that nothing is asked)
    if (!found) return;
    row.hidden = false;
    if (found.found) {
      say('Bloom\'s Create needs ComfyUI: found it in ' + found.found.root + '.', { dir: found.found.root });
      offer({ use: 'Use it', choose: 'Choose another' });
    } else {
      say('Bloom\'s Create needs ComfyUI, and Kajiba found none on this computer. Choose the folder it is in, or download it.');
      offer({ choose: 'Choose folder', download: true });
    }
  })();
})();
