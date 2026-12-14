// Create's Enhance button (Prompt Smith, docs/bloom-generate.md stage 7; John, 2026-12-11: "Enhance-knappen är den enda som behövs"):
// the keywords in the prompt go to the language model chosen in File > Settings, Bloom, with its preset, and the prompt it writes
// takes their place, as one step Ctrl+Z in the prompt takes back, and the Original button too, also after more was typed or Bloom was
// opened again (John, 2026-12-14). LoRA tags and their trigger words are kept from the model and put
// back after (src/smith.js). While it asks, the button is Stop, and Escape stops too. The request is the main process's (main/smith.js).
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const smith = window.kajiba && window.kajiba.smith;
  const Smith = window.BloomSmith, Gen = window.BloomGenerate;
  const button = $('gen-enhance'), box = $('gen-prompt'), original = $('gen-original');
  if (!smith || !Smith || !Gen || !button || !box) return;

  const NAME = button.textContent, TITLE = button.title;
  let asking = false;

  function show() {
    button.classList.toggle('ic-magic-wand', !asking);
    button.classList.toggle('ic-stop', asking);
    button.textContent = asking ? 'Stop' : NAME;
    button.title = asking ? 'Stop: Enhance lets go of the answer and the prompt stays as it is (Escape)' : TITLE;
    button.setAttribute('aria-pressed', String(asking));
    showOriginal();
  }

  // --- Original: what Enhance wrote over (the rules are BloomSmith's keepBefore and originalOf) ------------------------------------
  // Kept with the prompt, which stays from one workflow to the next and until Bloom opens again.
  const KEEP = 'bloom-enhanced';
  const ORIGINAL = original.title;
  let before = [], last = null; // the prompts written over, and the last answer
  let seen = null; // the prompt as it was last looked at; null: none is in yet
  try {
    const kept = JSON.parse(localStorage.getItem(KEEP)) || {};
    if (Array.isArray(kept.before)) before = kept.before.filter((x) => typeof x === 'string').slice(-Smith.MOST_BEFORE);
    if (typeof kept.last === 'string') last = kept.last;
  } catch (err) { /* nothing kept, or not readable: there is no original */ }

  function setBefore(list, answer = last) {
    before = list;
    last = answer;
    try { localStorage.setItem(KEEP, JSON.stringify({ before, last })); } catch { /* full or off: kept until Bloom closes */ }
  }
  function showOriginal() {
    const to = Smith.originalOf(before, box.value);
    original.hidden = to === undefined;
    original.disabled = asking;
    original.title = ORIGINAL + (to ? '. It was: ' + (to.length > 200 ? to.slice(0, 200).trim() + '...' : to) : '');
  }
  // Words typed into one's own prompt make a new one: that and what came after it are let go. Undo and redo only walk between them.
  box.addEventListener('input', (ev) => {
    const at = before.indexOf(seen);
    if (at >= 0 && box.value !== seen && !/^history/.test(ev.inputType || '')) setBefore(before.slice(0, at));
    seen = box.value;
    showOriginal();
  });
  // The same prompt without its LoRA tags (Take from prompt).
  box.addEventListener('retext', () => { seen = box.value; showOriginal(); });
  // A prompt that came from somewhere else (PNG Info) has nothing to do with what Enhance wrote over.
  Gen.onChange(() => {
    if (box.value === seen || (seen === null && !box.value)) return;
    if (seen !== null && box.value !== last && !before.includes(box.value)) setBefore([], null);
    seen = box.value;
    showOriginal();
  });
  original.addEventListener('click', () => {
    const to = Smith.originalOf(before, box.value);
    if (to === undefined) return;
    writeOver(to);
    Gen.say('Your own prompt is back. Ctrl+Z in the prompt brings the other one back');
  });

  // A LoRA tag's trigger phrases, from the LoRA of that name ComfyUI has for the workflow.
  function triggersOf(alias) {
    const a = String(alias).toLowerCase();
    return Smith.triggers(Gen.loras().find((e) => String(e.stem).toLowerCase() === a || String(e.name).toLowerCase() === a));
  }

  // The text written over the prompt as typing would, so that the prompt's own Ctrl+Z gives the keywords back. A prompt folded in
  // cannot have the focus, and typing would go into the box that has it (UX review 2026-12-14, H1): it is set then.
  function writeOver(text) {
    box.focus();
    const typed = document.activeElement === box;
    if (typed) box.select();
    if (!typed || !document.execCommand('insertText', false, text)) {
      box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    }
    box.setSelectionRange(0, 0);
    box.scrollTop = 0;
  }

  // Stop: the request is let go in the main process, and one not sent yet is never sent (`stopping`, read before it goes).
  let stopping = false;
  function stop() {
    stopping = true;
    smith.stop();
  }

  async function enhance() {
    if (asking) return stop();
    const field = box.value;
    const lifted = Smith.liftLoras(field.trim(), triggersOf);
    if (!lifted.text.trim()) {
      Gen.say('Write a few keywords in the prompt first: Enhance makes a whole prompt of them', true);
      return;
    }
    // Asking from the first click: a second click before the answer is Stop, not a second request (code review 2026-12-11).
    asking = true;
    stopping = false;
    show();
    try {
      const state = kept || await smith.state().catch(() => null); // the state Settings last showed, which every change updates
      if (stopping) throw new Error('Stopped');
      Gen.say('Enhancing with ' + (state ? Smith.serviceName(state.endpoint) + (state.model ? ', ' + state.model : '') : 'the language model') + '...');
      const out = await smith.enhance(lifted.text + Smith.loraNote(lifted.loras));
      if (box.value !== field) {
        Gen.say('The prompt was changed while Enhance asked, so the answer was not put in', true);
        return;
      }
      const list = Smith.keepBefore(before, field, last);
      writeOver(Smith.putBack(out.prompt, lifted.loras));
      setBefore(list, box.value);
      showOriginal();
      const n = lifted.loras.length;
      Gen.say('Enhanced in ' + out.seconds.toFixed(1) + ' s with ' + (out.preset || 'the free style') + (n ? ', ' + n + ' LoRA' + (n > 1 ? 's' : '') + ' put back after it' : '')
        + '. The arrow beside Enhance brings your own prompt back');
    } catch (err) {
      const message = String(err && err.message);
      if (message === 'Stopped') Gen.say('Enhance stopped: the prompt is as it was');
      else Gen.say('Enhance: ' + message, true);
    } finally {
      asking = false;
      show();
    }
  }

  button.addEventListener('click', enhance);
  // Escape stops a request, as it does in Forge, in Create and when nothing else is open to close first; in Edit it is Edit's
  // (UX review 2026-12-11-4, M2: it dropped the selection and stopped Enhance at once).
  window.addEventListener('keydown', (ev) => {
    if (!asking || ev.key !== 'Escape' || ev.defaultPrevented || document.body.dataset.mode !== 'generate' || document.querySelector('dialog[open]')) return;
    ev.preventDefault();
    stop();
  });
  show();

  // --- File > Settings, Bloom: the endpoint, the model and the key; the preset beside Enhance (John, 2026-12-14) ----------------
  // Each is kept when it is changed (Enter or leaving the box); a value that is not one is said in the window's own line and marked.
  const endpoint = $('smith-endpoint'), model = $('smith-model'), key = $('smith-key'), forget = $('smith-key-forget'), preset = $('smith-preset');
  const PRESET = preset.title;
  const Settings = window.KajibaSettings;
  let kept = null; // the state last shown: what Escape in a box puts back
  function fill(state) {
    if (!state || !endpoint) return;
    kept = state;
    if (document.activeElement !== endpoint) endpoint.value = state.endpoint;
    if (document.activeElement !== model) model.value = state.model;
    // A key goes only to the address it was given for: one kept for another is said, and not sent here.
    key.placeholder = state.hasKey ? 'Kept: type another to replace it' : state.keyHost ? 'None for this endpoint (one is kept for ' + state.keyHost + ')' : 'None';
    forget.disabled = !state.keyHost; // greyed, not hidden: the key box keeps its width
    const names = [''].concat(state.presets);
    if ([...preset.options].map((o) => o.value).join('\n') !== names.join('\n')) {
      preset.replaceChildren(...names.map((n) => Object.assign(document.createElement('option'), { value: n, textContent: n || 'Free style' })));
    }
    preset.value = names.includes(state.preset) ? state.preset : '';
    preset.title = PRESET + (preset.value ? '. Chosen: ' + preset.value : ''); // a long name is cut in the box
  }
  async function keep(control, patch) {
    try {
      fill(await smith.change(patch));
      control.removeAttribute('aria-invalid');
    } catch (err) {
      if (control === preset) Gen.say('Enhance: ' + String(err && err.message), true);
      else if (Settings) Settings.reveal(control, String(err && err.message));
      smith.state().then(fill, () => {});
    }
  }
  // The endpoint's models, for the model box's list: asked when the model box gets the focus, once for an endpoint and key (an
  // endpoint far away can take seconds, and opening Settings for another tab should not ask it; optimizer 2026-12-11).
  let listedFor = null;
  async function listModels() {
    const asked = kept && kept.endpoint + '\n' + kept.hasKey;
    if (!kept || asked === listedFor) return;
    listedFor = asked;
    const ids = await smith.models().catch(() => { listedFor = null; return []; });
    $('smith-models').replaceChildren(...ids.map((id) => Object.assign(document.createElement('option'), { value: id })));
  }
  if (endpoint) {
    endpoint.addEventListener('change', () => keep(endpoint, { endpoint: endpoint.value.trim() }));
    model.addEventListener('focus', listModels);
    model.addEventListener('change', () => keep(model, { model: model.value }));
    key.addEventListener('change', () => {
      const typed = key.value;
      key.value = '';
      if (typed.trim()) keep(key, { key: typed }).then(() => { listedFor = null; });
    });
    forget.addEventListener('click', () => keep(key, { key: '' }).then(() => { listedFor = null; key.focus(); }));
    preset.addEventListener('change', () => keep(preset, { preset: preset.value }));
    preset.addEventListener('focus', () => { smith.state().then(fill, () => {}); }); // a file put in the folder meanwhile
    // Enter keeps what is typed; Escape puts back what is kept, so that closing the window with it keeps nothing half typed (UX
    // review 2026-12-11-4, M3). The window then closes as with any Escape.
    const keptIn = (box) => (box === endpoint ? kept.endpoint : box === model ? kept.model : '');
    for (const box of [endpoint, model, key]) {
      box.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') box.dispatchEvent(new Event('change', { bubbles: true }));
        else if (ev.key === 'Escape' && kept) box.value = keptIn(box);
      });
    }
    smith.state().then(fill, () => {});
    if (Settings) Settings.onOpen(() => { smith.state().then(fill, () => {}); });
  }

  window.BloomEnhance = { asking: () => asking };
})();
