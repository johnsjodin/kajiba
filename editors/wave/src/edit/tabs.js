// Edit: the sounds that are open, as a row of tabs above the wave, and as a list for when there are many.
/* global WaveApp, WaveSounds, WaveParts, WaveProject, KajibaLeave */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, project, setStatus, write, titled, make: el, showSound, setDoc, removeSound, closeTab } = App;

  const row = $('tabs');
  const list = $('sound-list');
  const KEYS_HERE = '. With the keyboard here: Left and Right for the sounds beside it, Delete to close ';
  const made = new WeakMap(); // each sound's parts in the row
  let scrolledTo = null; // the sound the row was last scrolled to
  let listed = '';

  // A tab and its cross. The cross is for the mouse: the keyboard closes with Delete, so the row has
  // one stop for Tab however many sounds there are.
  function make(sound) {
    const box = el('div', 'sound-tab');
    const tab = el('button', '', { type: 'button', id: 'sound-tab-' + (++count) });
    const close = el('button', 'close ic-only ic-x', { type: 'button', tabIndex: -1, textContent: 'Close', title: 'Close the sound. No file is removed (Ctrl+W)' });
    const parts = { box, tab, close, start: el('span', 'start'), end: el('span', 'end') };
    tab.append(el('span', 'dot'), parts.start, parts.end);
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', 'wave-wrap');
    box.setAttribute('role', 'presentation');
    close.setAttribute('aria-hidden', 'true');
    tab.addEventListener('click', (ev) => { if (!state.busy) showSound(sound); mouseLetsGo(ev); });
    tab.addEventListener('dblclick', () => { if (sound === state.work.shown) startRename(); });
    close.addEventListener('click', (ev) => { mouseLetsGo(ev); closeSound(sound); });
    // The middle button closes, as in other programs with tabs.
    box.addEventListener('pointerdown', (ev) => { if (ev.button === 1) ev.preventDefault(); });
    // A name half typed is taken first, as Ctrl+W does (app.js), so that the box asks about the sound by its new name.
    box.addEventListener('auxclick', (ev) => { if (ev.button === 1) { endRename(); closeSound(sound); } });
    box.append(tab, close);
    made.set(sound, parts);
    return parts;
  }
  let count = 0;

  // After a click with the mouse the keys are the sound's, as for the other controls (app.js).
  function mouseLetsGo(ev) {
    if (ev.detail > 0 && row.contains(document.activeElement)) document.activeElement.blur();
  }

  // updateUi runs often, so what is there is changed and not made anew: nothing moves, and the focus stays.
  function showTabs() {
    const { shown } = state.work, sounds = WaveSounds.tabbed(state.work.sounds); // the others follow the song (sounds.js)
    const hadFocus = row.contains(document.activeElement);
    sounds.forEach((sound, i) => {
      const { box, tab, close, start, end } = made.get(sound) || make(sound);
      const changed = WaveSounds.changed(sound), isShown = sound === shown;
      // One that the song plays only loses its tab (closeSound).
      const used = WaveParts.usedBy(state.work.song, sound.id);
      close.title = used ? 'Close the tab. ' + used + ' still plays the sound, and no file is removed (Ctrl+W)' : 'Close the sound. No file is removed (Ctrl+W)';
      const [first, last] = WaveSounds.nameParts(sound.name);
      if (start.textContent !== first) start.textContent = first;
      if (end.textContent !== last) end.textContent = last;
      const what = sound.missing ? 'missing' : changed ? 'not saved' : '';
      tab.setAttribute('aria-label', sound.name + (what && ', ' + what));
      tab.title = sound.name + (sound.missing ? ': ' + sound.missing : changed ? ': not saved or exported yet' : '') + KEYS_HERE + (used ? 'its tab' : 'it');
      tab.tabIndex = isShown ? 0 : -1;
      tab.setAttribute('aria-selected', String(isShown));
      box.classList.toggle('shown', isShown);
      box.classList.toggle('changed', changed);
      box.classList.toggle('missing', !!sound.missing);
      if (row.children[i] !== box) row.insertBefore(box, row.children[i] || null);
    });
    while (row.children.length > sounds.length) row.lastElementChild.remove();
    const parts = made.get(shown);
    const inRow = !!parts && sounds.includes(shown);
    if (inRow && scrolledTo !== shown) parts.box.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    scrolledTo = shown;
    if (inRow) $('wave-wrap').setAttribute('aria-labelledby', parts.tab.id);
    else $('wave-wrap').removeAttribute('aria-labelledby');
    // The one that had the focus is gone, or another sound is shown (Ctrl+Tab, the list): the row's keys are the shown
    // sound's, so the focus goes with it, and Delete never closes another than the one that has it (UX review 2026-12-06-4, M5).
    const focused = document.activeElement;
    if (hadFocus && (!row.contains(focused) || (focused.getAttribute('role') === 'tab' && !(inRow && focused === parts.tab)))) (inRow ? parts.tab : $('menu-file').firstElementChild).focus();
    const used = WaveParts.usedBy(state.work.song, shown.id);
    write($('used-by'), used);
    titled($('used-by-group'), used ? 'Used by ' + used + '. A change to the sound is heard there too. Make a Duplicate to change on its own' : '');
    $('used-by-group').hidden = !used;
    showList();
  }

  function showList() {
    const { shown } = state.work, sounds = WaveSounds.tabbed(state.work.sounds);
    const now = JSON.stringify(sounds.map((s) => [s.id, s.name]));
    if (now !== listed) {
      listed = now;
      list.replaceChildren(...sounds.map((sound, i) => new Option(i + 1 + '. ' + sound.name, String(sound.id))));
    }
    list.value = String(shown.id);
    list.disabled = sounds.length < 2 || state.busy;
  }

  list.addEventListener('change', () => {
    const sound = state.work.sounds.find((s) => String(s.id) === list.value);
    if (sound && !state.busy) showSound(sound);
  });

  // Shows the sound this many tabs on, round the ends.
  function stepSound(by) {
    const { shown } = state.work, sounds = WaveSounds.tabbed(state.work.sounds);
    if (sounds.length < 2 || state.busy) return;
    showSound(sounds[(sounds.indexOf(shown) + by + sounds.length) % sounds.length]);
  }

  // The keys of a row of tabs, while one has the keyboard. The sound's own keys (app.js) do not get them then.
  row.addEventListener('keydown', (ev) => {
    if (ev.target.getAttribute('role') !== 'tab' || ev.ctrlKey || ev.shiftKey || ev.altKey || state.busy) return;
    const { shown } = state.work, sounds = WaveSounds.tabbed(state.work.sounds), at = sounds.indexOf(shown);
    const act = {
      ArrowLeft: () => stepSound(-1), ArrowRight: () => stepSound(1),
      Home: () => stepSound(-at), End: () => stepSound(sounds.length - 1 - at),
      Delete: () => closeSound(shown),
    };
    if (!Object.hasOwn(act, ev.key)) return;
    ev.preventDefault();
    ev.stopPropagation();
    act[ev.key](); // the focus goes with the sound that is shown (showTabs)
  });

  // The wheel goes sideways over tabs that do not all fit.
  row.addEventListener('wheel', (ev) => {
    if (row.scrollWidth <= row.clientWidth) return;
    ev.preventDefault();
    row.scrollLeft += ev.deltaX || ev.deltaY;
  }, { passive: false });

  // Closes a sound, after the suite's box when it has something that would be lost. (Save saves the whole
  // project, with all the sounds.) One that the song plays only loses its tab, and is asked about only when it has changes: without a
  // tab it goes when the song no longer plays it, and its changes with it (code review 2026-12-06-6, finding 1).
  async function closeSound(sound) {
    if (state.busy || !state.work.sounds.includes(sound) || !sound.tab) return;
    const used = WaveParts.usedBy(state.work.song, sound.id);
    const goOn = await KajibaLeave.settle({
      unsaved: () => (used ? WaveSounds.unkept(sound) : WaveSounds.changed(sound)), save: () => App.saveProject(false),
      ...(used ? {
        title: 'Save changes to ' + sound.name + ' before closing its tab?',
        saveTitle: 'Save the project, with all its sounds, then close the tab. ' + used + ' still plays the sound',
        discardTitle: 'Close the tab without saving. ' + used + ' plays the changes as long as it plays the sound', cancelTitle: 'Keep the tab (Escape)',
      } : {
        title: 'Save changes before closing ' + sound.name + '?',
        saveTitle: 'Save the project, with all its sounds, then close this one',
        discardTitle: 'Close the sound and lose its changes', cancelTitle: 'Keep the sound open (Escape)',
      }),
    });
    if (!goOn || state.busy || !state.work.sounds.includes(sound) || !sound.tab) return;
    const playing = WaveParts.usedBy(state.work.song, sound.id);
    if (playing) {
      const into = WaveParts.madeInto(state.work.song, sound.id);
      closeTab(sound);
      setStatus(sound.name + ' is still played by ' + playing + (into ? '. Unpack ' + into + ' in Compose (F3), and Edit sound in Sound opens it again' : ', in Sound (F4). Edit sound there opens it again'));
      return;
    }
    removeSound(sound);
    setStatus('Closed ' + sound.name + (sound.stored && sound.stored.project === project() ? '. It leaves ' + project() + ' at the next save. Its files stay there.' : ''));
  }

  $('btn-duplicate').addEventListener('click', () => {
    if (!state.doc || state.busy) return;
    const { doc, name, source } = state.work.shown;
    try {
      // The channels are never changed in place (dsp.js), so the copy can share them. It has the same loop points.
      setStatus('Made ' + setDoc(doc.chs, doc.sr, name, { source, loop: doc.loop || null }).name);
    } catch (err) {
      setStatus('Could not make a copy: ' + err.message, true);
    }
  });

  // ---------- rename ----------

  // The shown sound's name, typed in a box in its tab: the name without its extension, which stays (laugh.wav becomes
  // coin.wav). Enter or leaving the box takes it, Escape keeps the old one, and a file or mode key takes it first
  // (endRename, from app.js). Exports are named after it (WaveProject.exportName), so it is a name a file can have, and
  // never another sound's. It is no undo step: no sound is changed, and in a project it is saved with the rest.
  let renaming = null;

  function startRename() {
    const sound = state.work.shown;
    if (state.busy || renaming || !made.has(sound) || !state.work.sounds.includes(sound)) return;
    const box = el('input', 'rename', { type: 'text', value: WaveProject.nameParts(sound.name)[0], spellcheck: false, autocomplete: 'off',
      title: 'The new name of ' + sound.name + '. Enter takes it, Escape keeps the old one' });
    box.setAttribute('aria-label', 'New name of ' + sound.name);
    renaming = { sound, box };
    made.get(sound).box.classList.add('renaming');
    made.get(sound).box.append(box);
    box.focus();
    box.select();
    box.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation(); // Escape would stop the sound, Enter play it
      endRename(ev.key === 'Enter');
    });
    box.addEventListener('blur', () => endRename(true));
  }

  function endRename(take = true) {
    if (!renaming) return;
    const { sound, box } = renaming;
    renaming = null; // first: taking the box away makes it lose the focus, which ends it again
    const keys = document.activeElement === box;
    made.get(sound).box.classList.remove('renaming');
    box.remove();
    if (take) rename(sound, box.value);
    if (keys && state.work.sounds.includes(sound)) made.get(sound).tab.focus();
  }

  function rename(sound, typed) {
    const others = state.work.sounds.filter((one) => one !== sound).map((one) => one.name);
    const wanted = WaveProject.renamed(sound.name, typed);
    if (!wanted) { setStatus('A sound needs a name: ' + sound.name + ' kept its own.', true); return; }
    const { name, clash } = WaveProject.unclashed(wanted, others);
    if (name === sound.name) return;
    const old = sound.name;
    sound.name = name;
    App.workChanged();
    setStatus(WaveProject.renamedText({ old, name, clash, typed, source: sound.source }));
    App.updateUi();
  }

  $('btn-rename').addEventListener('click', startRename);

  // Edit sound (in Sound's Source and Chop): the sound in Edit, with a tab. The button is gone with Sound, so from the keyboard the
  // focus goes to the tab (UX review 2026-12-06-6, L5).
  function editSound(sound) {
    App.setMode('edit');
    showSound(sound);
    const parts = made.get(sound);
    App.giveFocus(parts && parts.tab, $('wave'));
  }

  Object.assign(App, { showTabs, stepSound, closeSound, endRename, editSound });
})();
