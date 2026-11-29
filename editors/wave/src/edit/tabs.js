// Edit: the sounds that are open, as a row of tabs above the wave.
/* global WaveApp, WaveSounds, KajibaProject */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, showSound, setDoc, removeSound } = App;

  const row = $('tabs');
  let drawn = ''; // what the tabs show, so that they are only made anew when that has changed

  // updateUi runs often. Making the tabs anew would take the focus from the one that has it.
  function showTabs() {
    const { sounds, shown } = state.work;
    const now = JSON.stringify([sounds.map((s) => [s.id, s.name, s.missing, WaveSounds.changed(s)]), shown.id, state.busy]);
    if (now === drawn) return;
    const hadFocus = row.contains(document.activeElement);
    drawn = now;
    row.replaceChildren(...sounds.map((sound) => tabOf(sound, sound === shown)));
    const tab = row.querySelector('[aria-selected="true"]');
    if (!tab) return;
    tab.parentElement.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (hadFocus) tab.focus();
  }

  function tabOf(sound, isShown) {
    const changed = WaveSounds.changed(sound);
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.textContent = (changed ? '• ' : '') + sound.name;
    tab.title = sound.name + (sound.missing ? ': ' + sound.missing : changed ? ': has changes that are not saved' : '') + ' (Left and Right go to the next tab)';
    tab.disabled = state.busy;
    tab.tabIndex = isShown ? 0 : -1;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(isShown));
    tab.setAttribute('aria-controls', 'wave-wrap');
    tab.addEventListener('click', () => showSound(sound));
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'close ic-only ic-x';
    close.textContent = 'Close ' + sound.name;
    close.title = 'Close ' + sound.name + '. No file is removed';
    close.disabled = state.busy;
    close.addEventListener('click', () => closeSound(sound));
    const both = document.createElement('div');
    both.className = 'sound-tab' + (isShown ? ' shown' : '') + (sound.missing ? ' missing' : '');
    both.setAttribute('role', 'presentation');
    both.append(tab, close);
    return both;
  }

  // Left, Right, Home and End go between the tabs, as in any row of tabs. The sound's own keys
  // (app.js) do not get them then.
  row.addEventListener('keydown', (ev) => {
    if (ev.target.getAttribute('role') !== 'tab' || ev.ctrlKey || ev.shiftKey || ev.altKey || state.busy) return;
    const { sounds, shown } = state.work;
    const at = sounds.indexOf(shown), last = sounds.length - 1;
    const to = { ArrowLeft: at > 0 ? at - 1 : last, ArrowRight: at < last ? at + 1 : 0, Home: 0, End: last }[ev.key];
    if (to === undefined) return;
    ev.preventDefault();
    ev.stopPropagation();
    showSound(sounds[to]);
  });

  // The wheel goes sideways over tabs that do not all fit.
  row.addEventListener('wheel', (ev) => {
    if (row.scrollWidth <= row.clientWidth) return;
    ev.preventDefault();
    row.scrollLeft += ev.deltaX || ev.deltaY;
  }, { passive: false });

  async function closeSound(sound) {
    if (state.busy) return;
    if (WaveSounds.changed(sound)) {
      const yes = await KajibaProject.ask({
        id: 'close', title: 'Close ' + sound.name + '?', yes: 'Close',
        text: 'It has changes that are not saved or exported. They will be lost.',
        yesTitle: 'Close the sound and lose its changes', cancelTitle: 'Keep the sound open (Escape)',
      });
      if (!yes || state.busy || !state.work.sounds.includes(sound)) return;
    }
    removeSound(sound);
    setStatus('Closed ' + sound.name);
  }

  $('btn-duplicate').addEventListener('click', () => {
    if (!state.doc || state.busy) return;
    const { doc, name, source } = state.work.shown;
    try {
      // The channels are never changed in place (dsp.js), so the copy can share them.
      setStatus('Made ' + setDoc(doc.chs, doc.sr, name, { source }).name);
    } catch (err) {
      setStatus('Could not make a copy: ' + err.message, true);
    }
  });

  Object.assign(App, { showTabs, closeSound });
})();
