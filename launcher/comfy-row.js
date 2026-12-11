// First start (docs/first-run.md): a row at the top of the start page until ComfyUI's folder is chosen, in Bloom's colour (its
// Create needs ComfyUI), one line with the whole sentence as its hover text (launcher.css, .comfy-row). It lies over the name
// under it: the name's letters reach above their box (120 px, line height 1) and took the clicks on the row's lower half
// (measured 2026-12-11). The main process looks
// for ComfyUI (main/comfy-find.js) and keeps only the folder it found (Use it), or one picked in a dialog (Choose another, the
// Settings window's own way, settings:chooseFolder); then it starts ComfyUI and says what it has.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const row = $('comfy-row'), said = $('comfy-said'), use = $('btn-comfy-use'), choose = $('btn-comfy-choose'), download = $('comfy-download');
  const comfy = window.kajiba.comfy, settings = window.kajiba.settings;
  let asking = false; // a folder on another computer waits for Use it or Cancel (Settings.askFirst)

  const say = (text, error) => {
    said.textContent = text;
    said.title = text;
    said.classList.toggle('error', !!error);
  };
  // What the row offers: `use` and `choose` are the buttons' words, or nothing for a button not shown.
  const offer = ({ use: useText, choose: chooseText, download: link } = {}, busy = false) => {
    use.hidden = !useText;
    choose.hidden = !chooseText;
    download.hidden = !link;
    if (useText) use.textContent = useText;
    if (chooseText) choose.textContent = chooseText;
    use.disabled = choose.disabled = busy;
  };
  const chosenIn = (got) => got.folders.comfyRoot.chosen;
  const plain = (err) => String(err.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

  // Once chosen: ComfyUI is started and asked what it has, so that a wrong folder shows at once.
  async function counted(root) {
    asking = false;
    offer({}, true);
    say('ComfyUI in ' + root + ' is chosen. Starting it to see what it has...');
    try {
      const got = await comfy.count();
      if (got.error) {
        say('ComfyUI in ' + root + ' is chosen, but it did not start: ' + got.error, true);
        return offer({ choose: 'Choose another' });
      }
      say('ComfyUI in ' + got.root + ' has ' + got.said + '. Bloom\'s Create uses it.');
    } catch (err) {
      say('ComfyUI in ' + root + ' is chosen, but it could not be asked what it has: ' + plain(err), true);
      offer({ choose: 'Choose another' });
    }
  }

  use.addEventListener('click', async () => {
    if (asking) return counted(chosenIn(await settings.confirmFolder('comfyRoot', true)));
    try {
      await counted(await comfy.use());
    } catch (err) {
      say(plain(err), true);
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
      say(got.error, true);
      return offer({ choose: 'Choose another', download: true });
    }
    if (got.ask) {
      asking = true;
      say(got.ask);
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
      say('Bloom\'s Create needs ComfyUI: found it in ' + found.found.root + '.');
      offer({ use: 'Use it', choose: 'Choose another' });
    } else {
      say('Bloom\'s Create needs ComfyUI, and Kajiba found none on this computer. Choose the folder it is in, or download it.');
      offer({ choose: 'Choose folder', download: true });
    }
  })();
})();
