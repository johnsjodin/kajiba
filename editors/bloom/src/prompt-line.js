// Create's prompt (John, 2026-12-14: "in- och utfällbara sektioner", and of the mockup's way B: "en nivå över min idé"): a section over
// the foot of the picture with the prompt, the negative and the styles, and under it a line that is always there, with Generate at its
// end. Folded in, the line shows the prompt; a click on it, or P, folds the section out. A run that starts folds it in, so that the whole
// picture shows, unless Keep open is on: then the picture stands above the section, smaller. The edge over the section is dragged to
// make it taller, or moved with the arrow keys. What it remembers is kept for the next time. The rules are gen-form.js's; generate.js
// says when a run starts, and when the prompt or the styles are others.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const Form = window.BloomGenForm, Menus = window.BloomGenMenus;
  const stage = $('stage'), box = $('gen-prompt-box'), line = $('gen-line'), button = $('gen-prompt-fold'), pin = $('gen-prompt-pin'),
    edge = $('gen-prompt-split'), prompt = $('gen-prompt');
  if (!Form || !box || !line) return;

  const KEEP = 'bloom-prompt-box';
  const kept = { open: true, pinned: false, high: Form.PROMPT.high };
  try {
    const was = JSON.parse(localStorage.getItem(KEEP)) || {};
    for (const key of ['open', 'pinned']) if (typeof was[key] === 'boolean') kept[key] = was[key];
    if (Number.isFinite(was.high)) kept.high = was.high;
  } catch { /* nothing kept, or not readable: as the first time */ }
  const keep = () => { try { localStorage.setItem(KEEP, JSON.stringify(kept)); } catch { /* full or off: not kept */ } };

  let shown = false; // Create shows
  const opened = () => shown && kept.open;

  // What the picture has with the section folded in.
  const room = () => stage.clientHeight - line.offsetHeight - $('gen-results').offsetHeight;
  const height = () => Form.promptHeight(kept.high, room());
  function fit() {
    if (!shown) return;
    const h = height();
    stage.style.setProperty('--prompt-h', h + 'px');
    edge.setAttribute('aria-valuemin', String(Form.PROMPT.least));
    edge.setAttribute('aria-valuemax', String(Form.promptHeight(Infinity, room())));
    edge.setAttribute('aria-valuenow', String(h));
  }

  function render() {
    const out = opened(), said = Form.promptLine(prompt.value, document.querySelectorAll('#gen-styles .chip').length);
    button.setAttribute('aria-expanded', String(out));
    button.classList.toggle('ic-caret-down', out);
    button.classList.toggle('ic-caret-up', !out);
    $('gen-prompt-said').textContent = out ? 'Fold the prompt in' : said.text;
    $('gen-prompt-styles').textContent = out ? '' : said.styles;
    // Read out, the folded line says what it is the text of.
    if (out) button.removeAttribute('aria-label');
    else button.setAttribute('aria-label', 'Prompt: ' + [said.text, said.styles].filter(Boolean).join(', '));
    button.title = out ? 'Fold the prompt, the negative and the styles in, so that the whole picture shows (P)' : said.title;
    pin.setAttribute('aria-pressed', String(kept.pinned));
  }

  function draw() {
    const out = opened();
    if (!out) Menus.closeFrom(box); // the Styles menu would stay over the picture
    // The focus goes on to the line, so that the keys go on from here (Ctrl+Enter in the prompt starts a run, which folds it in).
    if (!out && shown && box.contains(document.activeElement)) button.focus();
    line.hidden = !shown;
    box.hidden = !out;
    stage.classList.toggle('prompt-over', out && !kept.pinned);
    fit();
    render();
  }

  function open(on) {
    if (kept.open === on) return;
    kept.open = on;
    keep();
    draw();
  }
  // P and the line: folded out, the cursor is in the prompt where it was.
  function toggle() {
    open(!kept.open);
    if (kept.open) prompt.focus();
  }
  button.addEventListener('click', toggle);
  // Ctrl+Enter held a moment too long, Ctrl let go first: Enter's repeats are not presses of the line that got the focus.
  button.addEventListener('keydown', (ev) => { if (ev.repeat && ev.key === 'Enter') ev.preventDefault(); });
  pin.addEventListener('click', () => {
    kept.pinned = !kept.pinned;
    keep();
    draw();
  });

  // The edge over the section: dragged up it is taller. Up and Down go 8 px, with Shift 40, Home and End to the ends.
  const STEP = 8, SHIFT_STEP = 40;
  const setHeight = (h) => {
    kept.high = Form.promptHeight(h, room());
    fit();
  };
  edge.addEventListener('pointerdown', (ev) => {
    const y0 = ev.clientY, h0 = height();
    edge.setPointerCapture(ev.pointerId);
    edge.classList.add('dragging');
    const move = (e) => setHeight(h0 + y0 - e.clientY);
    const up = () => {
      edge.classList.remove('dragging');
      edge.removeEventListener('pointermove', move);
      edge.removeEventListener('lostpointercapture', up);
      keep();
    };
    edge.addEventListener('pointermove', move);
    edge.addEventListener('lostpointercapture', up);
  });
  edge.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
    const step = ev.shiftKey ? SHIFT_STEP : STEP, h = height();
    const to = ev.key === 'ArrowUp' ? h + step : ev.key === 'ArrowDown' ? h - step
      : ev.key === 'Home' && !ev.shiftKey ? Form.PROMPT.least : ev.key === 'End' && !ev.shiftKey ? Infinity : null;
    if (to === null) return;
    ev.preventDefault();
    setHeight(to);
    keep();
  });
  // The height wanted stays when the window is lower for a while.
  new ResizeObserver(fit).observe(stage);
  prompt.addEventListener('input', render);

  // A box that is written in or chosen in has its own use for P and Escape.
  const ownsKeys = (el) => !!el.closest('textarea, select, input:not([type="checkbox"], [type="range"])');

  window.BloomPromptLine = {
    ownsKeys,
    // Create shows, or Edit (src/generate.js setMode).
    show(on) { shown = on; draw(); },
    // The prompt or the styles are others.
    render,
    toggle,
    // A run has started.
    started() { if (!kept.pinned) open(false); },
    // Escape: true when it folded the section in. Not from a box somewhere else, not one that is to stay open, and not while Enhance
    // asks, whose Escape it is.
    escape() {
      const at = document.activeElement || document.body, here = box.contains(at) || line.contains(at) || !ownsKeys(at);
      if (!opened() || kept.pinned || !here || $('gen-enhance').getAttribute('aria-pressed') === 'true') return false;
      open(false);
      return true;
    },
  };
})();
