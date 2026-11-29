// A list of the effects after each other in a strip: in each strip of Mix, and for the chosen track in Sound. Each can be
// turned on and off, moved, removed, and chosen to be changed. The rules are in effects.js.
/* global WaveApp, WaveEffects */
(function () {
  'use strict';

  const App = WaveApp;
  const { WAYS, state, setStatus, showItems, write, titled, cutName, make, choose, arrows, sortable, pickButton, song, at, visit, changeSong, nameOfEffect, nameOfStrip } = App;
  const { EFFECTS, TYPES, LIMITER } = WaveEffects;

  // Goes to an effect in Mix, where it is changed. With `keys` the keyboard goes to its first knob.
  function openEffect(strip, effect, keys = false) {
    visit({ strip, effect, ...(typeof strip === 'number' ? { track: strip } : {}) });
    if (state.mode !== 'mix') App.setMode('mix');
    if (keys) App.toEffect();
  }

  // `stripOf` gives the strip it is about. With `said` each row also says what its effect does now. `add` is what the list
  // that adds one is called on the page. Gives { el, show }.
  function effectChain(stripOf, { said = false, add } = {}) {
    const el = make('div', 'chain'), list = make('ul', '');
    list.setAttribute('role', 'list');
    arrows(list);

    // The effects, and on Master its limiter last. It has no number.
    const all = () => {
      const strip = stripOf(), effects = WaveEffects.effectsOf(song(), strip), { limiter } = song().master;
      return strip === 'master' ? [...effects, { id: LIMITER, type: LIMITER, on: limiter.on, settings: limiter }] : effects;
    };

    function moveTo(from, to) {
      const strip = stripOf(), effects = WaveEffects.effectsOf(song(), strip), moved = effects[from];
      if (!moved || from === to || to < 0 || to >= effects.length) return;
      const name = nameOfEffect({ strip, effect: moved.id });
      if (changeSong('Move effect', (s) => WaveEffects.move(s, strip, moved.id, to))) setStatus('Moved ' + name + ' to place ' + (to + 1) + ' on ' + nameOfStrip(strip));
    }
    sortable(list, moveTo, false);

    function remove(id) {
      const strip = stripOf(), place = all().findIndex((one) => one.id === id);
      if (id === LIMITER) {
        setStatus('The limiter is Master\'s own. It can be turned off, but not removed.');
        return;
      }
      const name = nameOfEffect({ strip, effect: id });
      if (!changeSong('Remove effect', (s) => WaveEffects.remove(s, strip, id))) return;
      setStatus('Removed ' + name + ' from ' + nameOfStrip(strip) + '. Undo brings it back (Ctrl+Z)');
      const hadFocus = list.contains(document.activeElement);
      App.showNow();
      const next = list.children[Math.min(place, list.children.length - 1)];
      if (hadFocus || document.activeElement === document.body) { if (next) next.querySelector('.pick').focus(); }
    }

    function row(id) {
      const li = make('li', '', { draggable: id !== LIMITER }), box = make('input', '', { type: 'checkbox', tabIndex: -1 }), pick = make('button', 'pick', { type: 'button' });
      const around = make('label', ''); // it is easier to click than the box itself
      around.append(box);
      pick.append(make('span', 'name'), make('small', ''));
      li.append(around, pick);
      box.addEventListener('change', () => {
        const strip = stripOf();
        changeSong(box.checked ? 'Turn on' : 'Turn off', (s) => WaveEffects.setOn(s, strip, id, box.checked));
      });
      pick.addEventListener('click', () => openEffect(stripOf(), id));
      pick.addEventListener('keydown', (ev) => {
        if (ev.ctrlKey || ev.altKey || ev.metaKey) return;
        const way = ev.shiftKey ? WAYS[ev.key] : 0, place = all().findIndex((one) => one.id === id);
        if (way) moveTo(place, place + way);
        else if (ev.key === 'Delete' && !ev.repeat) remove(id);
        else if (ev.key === 'Enter' && !ev.shiftKey) { if (!ev.repeat) openEffect(stripOf(), id, true); }
        else return;
        ev.preventDefault();
        ev.stopPropagation();
        if (!way) return;
        App.showNow();
        pick.focus();
      });
      return li;
    }

    const more = pickButton('add-effect ic-text ic-plus', { textContent: add || 'Add effect' }, {
      where: stripOf,
      items: () => TYPES.map((type) => ({ value: type, name: EFFECTS[type].name, does: EFFECTS[type].does })),
      use(type, strip) {
        let made = null;
        if (!changeSong('Add effect', (s) => (made = WaveEffects.add(s, strip, type)).song)) return;
        visit({ strip, effect: made.id, ...(typeof strip === 'number' ? { track: strip } : {}) });
        setStatus('Added ' + EFFECTS[type].name + ' to ' + nameOfStrip(strip) + (state.mode === 'mix' ? '. F6 goes to its knobs' : '. Click it to change it in Mix'));
      },
    });
    el.append(list, more);

    function show() {
      const strip = stripOf(), items = all(), here = App.stripNow() === strip, chosen = here ? at().effect : null, anyShown = items.some(({ id }) => id === chosen);
      list.setAttribute('aria-label', 'Effects on ' + nameOfStrip(strip));
      showItems(list, items, row, (li, { id, type, on, settings }, i) => {
        const [around, pick] = li.children, [box] = around.children, name = nameOfEffect({ strip, effect: id }), does = EFFECTS[type].does, now = WaveEffects.saidOf(type, settings);
        box.checked = on;
        box.disabled = state.busy;
        box.setAttribute('aria-label', name + ' is on');
        titled(around, (on ? 'Turn off ' : 'Turn on ') + name);
        cutName(pick.children[0], name);
        write(pick.children[1], said ? now : '');
        li.classList.toggle('is-off', !on);
        titled(pick, name + ': ' + now + '. ' + does + '. ' + (state.mode === 'mix' ? 'Click it to change it' : 'Click it to change it in Mix') + ' (Enter)'
          + (id === LIMITER ? '' : '. Drag it, or press Shift+Up or Shift+Down, to move it. Delete removes it'));
        pick.setAttribute('aria-label', name + (on ? '' : ', off'));
        choose(li, pick, id === chosen);
        if (!anyShown && i === 0) pick.tabIndex = 0;
        box.tabIndex = pick.tabIndex;
      });
      more.disabled = state.busy;
      titled(more, 'Add an effect last on ' + nameOfStrip(strip));
      more.setAttribute('aria-label', 'Add an effect to ' + nameOfStrip(strip));
    }

    return { el, show };
  }

  Object.assign(App, { effectChain, openEffect });
})();
