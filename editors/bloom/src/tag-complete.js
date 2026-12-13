// Tag Autocomplete in Create's prompts (docs/bloom-generate.md stage 7): while one is written, a list under the caret with the tags
// that match the word there (src/tags.js), the wildcards after __ and the LoRAs after <lora:. Up and Down move in it, Enter or Tab
// takes one (Tab the first when none is chosen), Escape closes it; a click takes one too. What it writes is one step that Ctrl+Z takes
// back. On or off in File > Settings, Bloom (John, 2026-12-11: "Tag autocomplete vill jag kunna stänga av i nån inställning"); kept in
// localStorage. The lists come from the main process (main/smith.js), read the first time a prompt is written in.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const smith = window.kajiba && window.kajiba.smith;
  const T = window.BloomTags, Gen = window.BloomGenerate;
  const pop = $('gen-tags'), toggle = $('tags-on');
  if (!smith || !T || !Gen || !pop) return;

  const KEY = 'bloom-tags';
  const PAGE = 10;
  const on = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
  let lists = null, loading = null;
  let open = null; // { box, at, items, index }

  function load() {
    loading = loading || smith.tags().then((r) => {
      lists = { tags: T.parse(r.tags), extra: T.parse(r.extra, true), wildcards: Array.isArray(r.wildcards) ? r.wildcards : [] };
    }, () => { loading = null; });
    return loading;
  }

  const boxes = () => [...document.querySelectorAll('textarea[data-tags]')];
  const count = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : n ? String(n) : '');

  // The choices for the word at the caret of `box`: { label, note, choice }.
  function choices(box, at) {
    if (at.kind === 'lora') {
      const entries = Gen.loras();
      return T.names(entries.map((e) => e.stem), at.word).map((stem) => {
        const e = entries.find((x) => x.stem === stem);
        return { label: stem, note: e.title || '', choice: { name: stem, weight: e.weight } };
      });
    }
    if (at.kind === 'wildcard') return T.names(lists.wildcards, at.word).map((name) => ({ label: '__' + name + '__', note: 'wildcard', choice: name }));
    return T.search(lists.tags, lists.extra, at.word).map((t) => {
      const alias = T.aliasFor(t, at.word);
      return { label: (alias ? alias + ' → ' : '') + T.written(t), note: t.extra ? t.note : count(t.count), choice: t, category: t.category };
    });
  }

  function hide() {
    if (open) open.box.removeAttribute('aria-activedescendant');
    open = null;
    pop.hidden = true;
    pop.replaceChildren();
  }

  // Where the caret of `box` is on the screen: a copy of the box's text up to it, in a hidden div with the box's own look.
  function caretPoint(box) {
    const look = getComputedStyle(box), copy = document.createElement('div');
    for (const p of ['font', 'letterSpacing', 'lineHeight', 'padding', 'border', 'boxSizing', 'whiteSpace', 'wordWrap', 'overflowWrap', 'tabSize']) copy.style[p] = look[p];
    Object.assign(copy.style, { position: 'fixed', visibility: 'hidden', left: '0', top: '0', width: box.clientWidth + 'px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
    copy.textContent = box.value.slice(0, box.selectionStart);
    const mark = document.createElement('span');
    mark.textContent = '​';
    copy.append(mark);
    document.body.append(copy);
    const r = box.getBoundingClientRect();
    const point = { x: r.left + mark.offsetLeft - box.scrollLeft, y: r.top + mark.offsetTop - box.scrollTop, line: mark.offsetHeight };
    copy.remove();
    return point;
  }

  function place() {
    const p = caretPoint(open.box), r = open.box.getBoundingClientRect();
    const width = Math.min(360, window.innerWidth - 8);
    pop.style.width = width + 'px';
    pop.style.left = Math.max(4, Math.min(p.x, window.innerWidth - width - 4, r.right - 40)) + 'px';
    const below = Math.min(p.y + p.line + 2, r.bottom), height = pop.offsetHeight;
    pop.style.top = (below + height > window.innerHeight - 4 ? Math.max(4, p.y - height - 2) : below) + 'px';
  }

  function render() {
    pop.replaceChildren(...open.items.map((item, i) => {
      const row = document.createElement('div');
      row.className = 'gen-tag' + (item.category !== undefined ? ' gen-tag-' + item.category : '');
      row.id = 'gen-tag-' + i;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(i === open.index));
      const name = document.createElement('span'), note = document.createElement('span');
      name.className = 'gen-tag-name';
      name.textContent = item.label;
      note.className = 'gen-tag-note';
      note.textContent = item.note;
      row.title = item.label + (item.note ? ' (' + item.note + ')' : '');
      row.append(name, note);
      return row;
    }));
    (open.box.closest('dialog') || document.body).append(pop); // over a box that lies over the page (From pictures)
    pop.hidden = false;
    if (open.index >= 0) open.box.setAttribute('aria-activedescendant', 'gen-tag-' + open.index);
    else open.box.removeAttribute('aria-activedescendant');
    place();
    const chosen = $('gen-tag-' + open.index);
    if (chosen) chosen.scrollIntoView({ block: 'nearest' });
  }

  function suggest(box) {
    if (!on()) return hide();
    if (!lists) {
      load().then(() => { if (document.activeElement === box) suggest(box); });
      return hide();
    }
    const at = box.selectionStart === box.selectionEnd ? T.wordAt(box.value, box.selectionStart) : null;
    const items = at ? choices(box, at) : [];
    if (!items.length) return hide();
    open = { box, at, items, index: -1 };
    render();
  }

  // The list's word is still the one at the caret: the list is never written somewhere else than it was for (UX review 2026-12-11-4,
  // H1: the caret moved with Home, then Tab put the tag at the start).
  const still = (box, at) => {
    const now = box.selectionStart === box.selectionEnd ? T.wordAt(box.value, box.selectionStart) : null;
    return !!now && now.kind === at.kind && now.start === at.start && now.word === at.word;
  };

  function take(i) {
    const { box, at, items } = open, item = items[i];
    hide();
    if (!still(box, at)) return;
    const out = T.insert(box.value, box.selectionStart, at, item.choice);
    box.focus();
    box.setSelectionRange(out.start, out.end);
    if (!document.execCommand('insertText', false, out.put)) {
      box.value = out.text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
    }
    box.setSelectionRange(out.caret, out.caret);
  }

  // Typed text: the list for the word at the caret. Only what typing puts in (not a paste or a style), and not the text the list wrote.
  // A key puts in one character; more at once is code writing over the box (Enhance's answer), which must not open a list.
  let writing = false;
  document.addEventListener('input', (ev) => {
    const box = ev.target;
    if (writing || !box.matches || !box.matches('textarea[data-tags]')) return;
    if (ev.inputType && !/^(insertText|deleteContentBackward|insertCompositionText)$/.test(ev.inputType)) return hide();
    if (ev.inputType === 'insertText' && ev.data && [...ev.data].length > 1) return hide();
    suggest(box);
  });
  // The keys of an open list, before the prompt and Create hear them (capture on the window). A key that moves the caret, or one
  // with Ctrl or Alt (Ctrl+Enter generates, Ctrl+Z undoes), closes the list and does what it does.
  const MOVES = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
  window.addEventListener('keydown', (ev) => {
    if (!open || ev.target !== open.box) return;
    if (ev.ctrlKey || ev.altKey || ev.metaKey || MOVES.includes(ev.key)) {
      if (!['Control', 'Alt', 'Meta', 'Shift'].includes(ev.key)) hide();
      return;
    }
    const n = open.items.length;
    const move = { ArrowDown: 1, ArrowUp: -1, PageDown: PAGE, PageUp: -PAGE }[ev.key];
    if (move) open.index = Math.max(0, Math.min(n - 1, (open.index < 0 && move < 0 ? n : open.index) + move));
    else if ((ev.key === 'Enter' && open.index >= 0) || (ev.key === 'Tab' && !ev.shiftKey)) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      writing = true;
      try { take(Math.max(0, open.index)); } finally { writing = false; }
      return;
    } else if (ev.key === 'Escape') hide();
    else return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (open) render();
  }, true);
  // The lists are read when a prompt box first gets the focus, not at the first key: reading Danbooru's list takes a tenth of a
  // second, which the first typed letter would wait for (optimizer 2026-12-11).
  document.addEventListener('focusin', (ev) => {
    if (!lists && on() && ev.target.matches && ev.target.matches('textarea[data-tags]')) load();
  });
  // The caret moved by a click, or the box was left: the list goes.
  document.addEventListener('click', (ev) => { if (open && !pop.contains(ev.target)) hide(); });
  document.addEventListener('focusout', (ev) => { if (open && ev.target === open.box) hide(); });
  pop.addEventListener('mousedown', (ev) => ev.preventDefault()); // the prompt keeps the focus
  pop.addEventListener('click', (ev) => {
    const row = ev.target.closest('.gen-tag');
    if (!row || !open) return;
    writing = true;
    try { take(Number(row.id.slice('gen-tag-'.length))); } finally { writing = false; }
  });
  window.addEventListener('resize', hide);
  for (const box of boxes()) {
    box.setAttribute('aria-autocomplete', 'list');
    box.setAttribute('aria-controls', 'gen-tags');
    box.addEventListener('scroll', () => { if (open && open.box === box) place(); });
  }

  if (toggle) {
    toggle.checked = on();
    toggle.addEventListener('change', () => {
      try { localStorage.setItem(KEY, toggle.checked ? 'on' : 'off'); } catch { /* not kept */ }
      if (!toggle.checked) hide();
    });
  }
  window.BloomTagComplete = { open: () => !!open, ready: () => !!lists, load };
})();
