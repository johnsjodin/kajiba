// Bloom's Generate mode, with ComfyUI as its engine (Kajiba's docs/bloom-generate.md). So far: Bloom asks for ComfyUI when it
// opens, and the header says how it stands (src/engine.js says what).
(function () {
  'use strict';
  const chip = document.getElementById('gen-engine');
  const comfy = window.kajiba && window.kajiba.comfy;
  if (!chip || !comfy) return;

  const show = (state) => {
    const said = BloomEngine.describe(state);
    chip.hidden = !said;
    if (!said) return;
    chip.textContent = said.text;
    chip.title = said.title;
    chip.className = 'engine ' + said.look;
  };
  comfy.onState(show);
  comfy.start().then(show, (err) => show({ state: 'failed', message: String(err && err.message) }));
})();
