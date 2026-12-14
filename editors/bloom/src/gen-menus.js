// Generate's two pop-up windows (Kajiba's docs/bloom-generate.md, varv 5 and 8): the LoRA list a row's name opens, and the Styles
// menu. A pop-up opens by its button, one at a time; Escape, a click outside or the button again closes it, and the focus goes back
// to the button. What they list is chosen by src/gen-form.js (loraShown, styleGroups); src/generate.js fills them and acts on a pick.
(function (root) {
  'use strict';
  let openOne = null;

  // A pop-up: el, placed by place(el, anchor) when it opens; onClose() after it closes.
  function popup(el, place, onClose) {
    let anchor = null;
    const me = {
      open(by) {
        if (openOne && openOne !== me) openOne.close();
        anchor = by;
        el.hidden = false;
        place(el, by);
        openOne = me;
      },
      close(back = true) {
        if (el.hidden) return;
        el.hidden = true;
        if (openOne === me) openOne = null;
        if (back && anchor && anchor.isConnected) anchor.focus();
        if (onClose) onClose();
      },
      isOpen: () => !el.hidden,
      anchor: () => anchor,
    };
    return me;
  }

  document.addEventListener('pointerdown', (ev) => {
    if (!openOne) return;
    const el = ev.target;
    const inside = el.closest && (el.closest('.gen-pop') || (openOne.anchor() && openOne.anchor().contains(el)));
    if (!inside) openOne.close(false);
  }, true);
  // A menu of the menu bar that opens (Alt and its letter) closes the pop-up first, as a click outside does; the focus stays in the
  // menu. Both stood open, and Escape took two presses and lost the focus (uicheck 2026-12-09, L1). Seen when open changes, not at
  // toggle, which comes a task later.
  const bar = document.getElementById('menus');
  if (bar) {
    new MutationObserver(() => {
      if (openOne && bar.querySelector('details.menu[open]')) openOne.close(false);
    }).observe(bar, { subtree: true, attributes: true, attributeFilter: ['open'] });
  }
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && openOne) {
      ev.preventDefault();
      ev.stopPropagation();
      openOne.close();
    }
    // Chromium's undo and redo are the page's, not the box's: from a pop-up's search they went into the prompt behind it and took
    // its words (uicheck 2026-12-09). A pop-up is not modal, so it keeps them to itself.
    const key = ev.key.toLowerCase();
    if (openOne && (ev.ctrlKey || ev.metaKey) && !ev.altKey && (key === 'z' || key === 'y')) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  }, true);

  // Closes the pop-up opened from a button in el, which is about to be hidden; the focus goes to the button.
  function closeFrom(el) { if (openOne && el.contains(openOne.anchor())) openOne.close(); }

  // Under the anchor, as wide as the panel it is in, and above it when there is no room below.
  function underPanel(el, anchor) {
    const a = anchor.getBoundingClientRect(), panel = anchor.closest('.panel').getBoundingClientRect();
    el.style.left = panel.left + 'px';
    el.style.width = panel.width + 'px';
    const below = window.innerHeight - a.bottom - 8, above = a.top - 8;
    const room = Math.max(below, above);
    el.style.maxHeight = room + 'px';
    const h = Math.min(el.scrollHeight, room);
    el.style.top = (below >= h || below >= above ? a.bottom + 2 : a.top - 2 - h) + 'px';
  }

  // Over the anchor, as high as there is room for; never lower than LEAST, so over a section dragged tall it covers the anchor.
  const LEAST = 400, TOP = 50; // the header's 44 and some air
  function over(el, anchor) {
    const a = anchor.getBoundingClientRect();
    el.style.maxHeight = Math.max(LEAST, a.top - 4 - TOP) + 'px';
    el.style.left = a.left + 'px';
    el.style.top = Math.max(TOP, a.top - 4 - el.offsetHeight) + 'px';
  }

  // The LoRA list's items. shown: gen-form's loraShown; current: the file the row has; pick(entry).
  function renderLoras(list, shown, current, pick) {
    list.textContent = '';
    for (const { entry, other } of shown) {
      const b = document.createElement('button');
      b.className = 'gen-lora-item' + (other ? ' other' : '');
      b.setAttribute('role', 'option');
      b.setAttribute('aria-selected', String(entry.name === current));
      b.dataset.name = entry.name;
      b.title = entry.name + (entry.title ? ': ' + entry.title : '') + (entry.base ? ', ' + entry.base : '')
        + (entry.activation ? '. Trigger words: ' + entry.activation : '') + (other ? '. Made for another family: it does little or nothing here' : '');
      const name = document.createElement('span');
      name.className = 'gen-lora-item-name';
      name.textContent = entry.stem;
      const base = document.createElement('span');
      base.className = 'gen-lora-item-base';
      base.textContent = entry.label || entry.base || '';
      b.append(name, base);
      b.addEventListener('click', () => pick(entry));
      list.append(b);
    }
    if (!shown.length) {
      const p = document.createElement('p');
      p.className = 'note gen-pop-empty';
      p.textContent = 'No LoRA found';
      list.append(p);
    }
  }

  // The styles menu's list: a tick box per style, in groups. groups: gen-form's styleGroups; chosen: the names ticked;
  // toggle(style, on); hover(style) shows it below.
  function renderStyles(list, groups, chosen, toggle, hover) {
    // The columns in a box of their own: a list with a height of its own makes more of them sideways, and does not roll.
    const columns = document.createElement('div');
    columns.className = 'gen-style-columns';
    list.replaceChildren(columns);
    for (const g of groups) {
      // A group in a block of its own, so that the columns do not part its heading from its styles.
      const block = document.createElement('div');
      block.className = 'gen-style-block';
      const head = document.createElement('p');
      head.className = 'gen-style-group';
      head.textContent = g.group;
      block.append(head);
      columns.append(block);
      for (const s of g.styles) {
        const label = document.createElement('label');
        label.className = 'check gen-style-row';
        label.title = s.name + ': ' + s.prompt + (s.negative ? ' | Negative: ' + s.negative : '');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = chosen.includes(s.name);
        box.addEventListener('change', () => toggle(s, box.checked));
        const name = document.createElement('span');
        name.className = 'gen-style-label';
        name.textContent = s.name;
        label.append(box, name);
        label.addEventListener('pointerenter', () => hover(s));
        box.addEventListener('focus', () => hover(s));
        block.append(label);
      }
    }
    if (!groups.length) {
      const p = document.createElement('p');
      p.className = 'note gen-pop-empty';
      p.textContent = 'No style found';
      list.append(p);
    }
  }

  root.BloomGenMenus = { popup, underPanel, over, renderLoras, renderStyles, isOpen: () => !!openOne, closeFrom };
})(typeof globalThis !== 'undefined' ? globalThis : this);
