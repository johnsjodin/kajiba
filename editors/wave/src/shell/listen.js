// How loud Wave plays here: the sounds in Edit, the song and the notes one plays. It comes last, after
// everything a file can set, and only turns down. It is kept on this computer, and is in no file.
/* global WaveApp, WaveKnobs */
(function () {
  'use strict';

  const App = WaveApp;
  const { $ } = App;

  const KEPT = 'wave:listening-volume'; // in dB
  const START = -6; // well below as loud as it can be, since a song may come from someone else
  const PLACES = 1000; // of the slider

  const slider = $('listen-volume');
  const told = [];

  function kept() {
    try {
      const dB = localStorage.getItem(KEPT);
      return dB === null || !Number.isFinite(Number(dB)) ? START : Number(dB);
    } catch (err) {
      return START;
    }
  }

  const listening = () => WaveKnobs.gainAt('listen', Number(slider.value) / PLACES);

  function show() {
    const dB = WaveKnobs.valueAt('listen', Number(slider.value) / PLACES), text = WaveKnobs.textOf('listen', dB);
    slider.setAttribute('aria-valuetext', text);
    slider.title = 'Listening volume: ' + text + '. How loud Wave plays here. It changes no file';
    for (const fn of told) fn(listening());
    return dB;
  }

  slider.addEventListener('input', () => {
    const dB = show();
    try {
      localStorage.setItem(KEPT, String(dB));
    } catch (err) {
      // It is as it is until Wave is closed.
    }
  });

  slider.value = String(Math.round(WaveKnobs.placeOf('listen', kept()) * PLACES));
  show();

  // Calls `fn` with how much to turn down to (0 to 1), now and each time it changes.
  function onListen(fn) {
    told.push(fn);
    fn(listening());
  }

  Object.assign(App, { listening, onListen });
})();
