// The editors' number boxes: text boxes (inputmode="decimal") that take a
// number written with a point, whatever Windows' own decimal sign. Chromium
// writes a type="number" box in Windows' format ("0,5" on a Swedish Windows,
// beside "0.5 s" in the same view), and no lang changes that (measured
// 2026-11-22). John: a point, "så länge inputen valideras korrekt, det ska inte
// gå att skriva bokstäver i boxen".
//
// A box takes digits, one point, and a minus first when its min is below zero
// (or it has none); a comma typed or pasted becomes a point; anything else is
// refused. Up and down step it by its step (Shift: ten steps) within its min
// and max, as a number box did, and so do arrow buttons beside it (data-step,
// data-box; John, 2026-12-05). The rules are pure (tested in node); attach()
// puts them on a page, and runs by itself when this file loads in one.
//
// What a box refuses is said: it blinks, and the page gets the event
// 'numberrefused' with the sentence for its status line ("-1" became 1 without
// a word, UX review 2026-12-09-2, L7). Inside an element with data-bounds a box
// left empty (unless it has data-empty: empty means something there), or with a
// number its min, max or data-whole does not allow, is marked, and the same
// event says what it takes; once it is right the event is empty. A
// page hears them with hear(), which takes away only what it said itself.
(function (root) {
  'use strict';

  const is = (el) => !!el && el.tagName === 'INPUT' && String(el.inputMode || (el.getAttribute && el.getAttribute('inputmode')) || '') === 'decimal';

  const num = (text) => (text === null || text === undefined || String(text).trim() === '' ? null : Number(text));

  // Whether `text` is a number on its way: '', '-', '1.', '.5', '-0.25'. A minus
  // only when `min` lets a number be below zero.
  function accepts(text, min) {
    const negative = num(min) === null || num(min) < 0;
    return (negative ? /^-?\d*\.?\d*$/ : /^\d*\.?\d*$/).test(String(text));
  }

  // What is typed or pasted, as the box takes it: commas become points, and
  // the spaces round a pasted number go.
  const clean = (data) => String(data || '').trim().replace(/,/g, '.');

  // The box's text once `data` is put in place of `start`..`end` of `text`, or
  // null when the box would not be a number on its way.
  function typed(text, start, end, data, min) {
    const before = String(text || '');
    const next = before.slice(0, start) + clean(data) + before.slice(end);
    return accepts(next, min) ? next : null;
  }

  // The numbers a box takes, in words: "from 0 to 1", "from 0", "any number".
  function range(min, max) {
    const lo = num(min), hi = num(max);
    if (lo === null) return hi === null ? 'any number' : 'up to ' + hi;
    return 'from ' + lo + (hi === null || hi >= 2 ** 31 ? '' : ' to ' + hi);
  }
  // What a box takes, as a sentence. box: { name, min, max, whole }.
  const takes = ({ name = 'This box', min = null, max = null, whole = false } = {}) => name + ' takes a ' + (whole ? 'whole ' : '') + 'number ' + range(min, max).replace(/^any number$/, 'of any size');
  // The sentence for something a box refused (typed or pasted): a second point and a minus in the middle are no strangers to it.
  function refusal(data, box = {}) {
    const said = String(data).trim(), short = said.length > 12 ? said.slice(0, 12) + '...' : said, low = num(box.min);
    const why = clean(data) === '.' ? (box.name || 'This box') + ' has a point already'
      : clean(data) === '-' && (low === null || low < 0) ? 'A minus goes first in ' + (box.name || 'this box') : takes(box);
    return why + ', so "' + short + '" was left out';
  }

  // A box as its label names it ("Steps"): the words before the box, where it stands in its label.
  function nameOf(el) {
    const tidy = (text) => String(text || '').replace(/\s+/g, ' ').trim().replace(/:$/, '');
    if (el.getAttribute('aria-label')) return tidy(el.getAttribute('aria-label'));
    for (const label of el.labels || []) {
      const before = [];
      for (const node of label.childNodes) {
        if (node.contains(el)) break;
        before.push(node.textContent);
      }
      if (tidy(before.join(' '))) return tidy(before.join(' '));
    }
    return 'This box';
  }
  const boundsOf = (el) => ({ name: nameOf(el), min: el.getAttribute('min'), max: el.getAttribute('max'), whole: el.hasAttribute('data-whole'), needed: !el.hasAttribute('data-empty') });

  // Whether a box's text is a number it may not hold: outside min and max, or (whole) not a whole one. Empty is wrong
  // only where a number is needed.
  function wrong(text, { min, max, whole, needed } = {}) {
    if (num(text) === null) return !!needed;
    const v = Number(text), lo = num(min), hi = num(max);
    return !Number.isFinite(v) || (lo !== null && v < lo) || (hi !== null && v > hi) || (!!whole && !Number.isInteger(v));
  }

  // The decimals a step has (0.05 -> 2), so a stepped value is written without float noise.
  function decimals(step) {
    const m = /\.(\d+)$/.exec(String(step));
    return m ? m[1].length : 0;
  }

  // The box's text after Up (`dir` 1) or Down (-1), `times` steps of `step`
  // ('any' or none: 1), kept within `min` and `max`. An empty or broken box
  // starts from the min, or from 0.
  function stepped(text, dir, { min, max, step, times = 1 } = {}) {
    const size = num(step) > 0 ? Number(step) : 1;
    const lo = num(min);
    const hi = num(max);
    const now = num(text);
    let v = Number.isFinite(now) ? now + dir * size * times : (lo !== null ? lo : 0);
    if (lo !== null) v = Math.max(lo, v);
    if (hi !== null) v = Math.min(hi, v);
    const places = Math.max(decimals(size), Number.isFinite(now) ? decimals(text) : 0);
    return String(Number(v.toFixed(places)));
  }

  // Marks a box inside [data-bounds] whose number is wrong, and takes the mark away when it no longer is; a mark the page set itself
  // (an error about the box) is left to the page. A page that writes a box by code calls it for that box. True when it was marked now.
  const marked = new WeakSet();
  function check(el) {
    // Not while it is typed in: when it is left, and nor when only the window is (the box keeps the focus then).
    if (!is(el) || !el.closest('[data-bounds]') || el.ownerDocument.activeElement === el) return false;
    if (el.disabled || !wrong(el.value, boundsOf(el))) { // one that cannot be written in is nothing to mend
      clear(el);
      return false;
    }
    const now = !marked.has(el);
    marked.add(el);
    el.setAttribute('aria-invalid', 'true');
    return now;
  }
  function clear(el) {
    if (!marked.delete(el)) return;
    el.removeAttribute('aria-invalid');
    tell(el, '');
  }
  const tell = (el, text) => el.dispatchEvent(new (el.ownerDocument.defaultView || root).CustomEvent('numberrefused', { bubbles: true, detail: text }));

  // What the number boxes inside `target` refuse, in a page's status line: say(text) writes it, shown() reads it. The line is emptied
  // when the box is right again, unless something else has been said since.
  function hear(target, say, shown) {
    let last = '';
    target.addEventListener('numberrefused', (ev) => {
      if (!ev.detail && (!last || shown() !== last)) return;
      last = ev.detail;
      say(last);
    });
  }

  // Puts the rules on the number boxes of `doc` (all of them, also ones added later).
  function attach(doc) {
    const fire = (el, type = 'input') => el.dispatchEvent(new (doc.defaultView || root).Event(type, { bubbles: true }));
    // Steps a box as Up (`dir` 1) and Down (-1) do, and says so: `input`, as typing does, `step`, for a page that uses a
    // box's number as soon as it is stepped (Wave's Compose), and `change`, as a number box gave for each step: Chromium
    // gives none for a value set by code, also not when the box is left, so a page that takes its boxes on `change` (Cut's
    // Frame rate, Bloom's remembered settings) never got a stepped number (measured 2026-12-10).
    const stepChanged = new WeakMap(); // a box's text when its last step said `change`
    const step = (el, dir, times) => {
      el.value = stepped(el.value, dir, { min: el.getAttribute('min'), max: el.getAttribute('max'), step: el.getAttribute('step'), times });
      el.setSelectionRange(el.value.length, el.value.length); // the caret at the end, as in a number box
      fire(el);
      fire(el, 'step');
      stepChanged.set(el, el.value);
      fire(el, 'change');
      check(el); // an arrow beside a box that has not got the focus: 100.5 stepped to 116.5 is still no whole number
    };
    // Chromium's own `change` as a box that was typed in and then stepped is left comes with the number the step already
    // gave: one `change` for it, as in a number box, so that a page does not take it twice (an undo step each).
    doc.addEventListener('change', (ev) => {
      const el = ev.target;
      if (!ev.isTrusted || !is(el)) return;
      if (stepChanged.get(el) === el.value) ev.stopImmediatePropagation();
      stepChanged.delete(el);
    }, true);
    // Arrows beside a box: a button with data-step="1" (or "-1") and data-box="<the box's id>", or in the box's .spin (arrows()).
    // A click steps the box as Up and Down do (with Shift ten steps), and the button takes no focus, so the keys stay where they were.
    const arrowOf = (target) => (target && target.closest ? target.closest('button[data-step]') : null);
    const boxOf = (arrow) => (arrow.dataset.box ? doc.getElementById(arrow.dataset.box) : arrow.closest('.spin') && arrow.closest('.spin').querySelector('input'));
    doc.addEventListener('pointerdown', (ev) => { if (arrowOf(ev.target)) ev.preventDefault(); }, true);
    doc.addEventListener('click', (ev) => {
      const arrow = arrowOf(ev.target), box = arrow && boxOf(arrow);
      if (!is(box)) return;
      step(box, Number(arrow.dataset.step) < 0 ? -1 : 1, ev.shiftKey ? 10 : 1);
    });
    doc.addEventListener('beforeinput', (ev) => {
      const el = ev.target;
      if (!is(el) || !String(ev.inputType || '').startsWith('insert')) return;
      const data = ev.data !== null && ev.data !== undefined ? ev.data : (ev.dataTransfer ? ev.dataTransfer.getData('text/plain') : '');
      // A space is nothing to speak of, but it must not take the number marked under it away.
      if (data && !String(data).trim()) {
        ev.preventDefault();
        return;
      }
      const start = el.selectionStart === null ? el.value.length : el.selectionStart;
      const end = el.selectionEnd === null ? start : el.selectionEnd;
      if (typed(el.value, start, end, data, el.getAttribute('min')) === null) {
        ev.preventDefault();
        if (el.animate) el.animate([{ backgroundColor: '#7a2e2e' }, {}], { duration: 500 });
        tell(el, refusal(data, boundsOf(el)));
        return;
      }
      // A comma or a padded paste goes in as the box takes it.
      if (clean(data) !== data) {
        ev.preventDefault();
        el.setRangeText(clean(data), start, end, 'end');
        fire(el);
      }
    }, true);
    // A wrong number is marked when the box is left, not while it is typed ("1344" passes 1 and 13), and no longer once it is changed.
    doc.addEventListener('focusout', (ev) => { if (check(ev.target)) tell(ev.target, takes(boundsOf(ev.target))); }, true);
    doc.addEventListener('input', (ev) => { if (is(ev.target)) clear(ev.target); }, true);
    doc.addEventListener('keydown', (ev) => {
      const el = ev.target;
      if (!is(el) || ev.defaultPrevented || ev.ctrlKey || ev.altKey || ev.metaKey) return;
      if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
      ev.preventDefault();
      step(el, ev.key === 'ArrowUp' ? 1 : -1, ev.shiftKey ? 10 : 1);
    }, true);
  }

  // Whether a box has a slider: a range whose data-box names it, or one beside it (a LoRA row's weight). John, 2026-12-10: "varje
  // input-fält för siffror [ska] ha pilar för upp och ner om den inte redan har en slider".
  const slid = (doc, box) => !!((box.id && doc.querySelector('input[type="range"][data-box="' + box.id + '"]'))
    || (box.parentElement && box.parentElement.querySelector('input[type="range"]')));
  // A box that already has arrow buttons of its own beside it (Length in Wave's Compose, John 2026-12-05) keeps them.
  const armed = (doc, box) => !!(box.id && doc.querySelector('button[data-step][data-box="' + box.id + '"]'));

  // Up and down arrows in the right edge of each number box of `part` (a document, or an element made later) without a slider: the box goes into a .spin with two
  // buttons that step it (the click above). The buttons take no focus and are no tab stops: Up and Down in the box do the same.
  function arrows(part) {
    const doc = part.ownerDocument || part;
    for (const box of part.querySelectorAll('input[inputmode="decimal"]')) {
      if (slid(doc, box) || armed(doc, box) || (box.parentElement && box.parentElement.classList.contains('spin'))) continue;
      const spin = doc.createElement('span');
      spin.className = 'spin';
      box.parentElement.insertBefore(spin, box);
      spin.append(box);
      const by = box.getAttribute('step') || '1';
      for (const [dir, name, says] of [[1, 'spin-up', 'Up by '], [-1, 'spin-down', 'Down by ']]) {
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = name;
        b.tabIndex = -1;
        b.dataset.step = String(dir);
        b.setAttribute('aria-label', says.trim());
        b.title = says + by + '. Shift: ten steps. Up and Down in the box do the same';
        spin.append(b);
      }
    }
  }

  const api = { is, accepts, clean, typed, stepped, range, takes, refusal, wrong, check, hear, attach, arrows };
  root.NumberBox = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root.document && root.document.addEventListener) {
    attach(root.document);
    // A page asks for the arrows with data-arrows on <html> (Bloom).
    if (root.document.documentElement.hasAttribute('data-arrows')) arrows(root.document);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
