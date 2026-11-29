// The chosen effect in Mix: its picture, its knobs, and how much it turns down now. What there is to turn is in effects.js, and
// the pictures are in pictures.js.
/* global WaveApp, WaveEffects, WaveKnobs, WavePictures, WaveCurves, WaveSong */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, setStatus, write, titled, cutName, make, song, at, tryChange, changeSong, chosen, valueOf, setValue, ownerOf, nameOfStrip, nameOfEffect, onShow, collect, knob, settingRow, choice, tick, picture, live } = App;
  const { EFFECTS, LIMITER } = WaveEffects;

  const HEIGHT = 170, MARGIN = 8; // of the picture, and over and under its curve (controls.js)
  const panel = $('effect-panel');

  const typeNow = () => WaveEffects.typeOf(song(), App.stripNow(), at().effect);
  const settings = () => {
    const strip = App.stripNow(), { effect } = at();
    return effect === LIMITER ? song().master.limiter : WaveEffects.effectsOf(song(), strip).find(({ id }) => id === effect).settings;
  };

  // ---------- one kind of effect ----------

  const label = () => 'Drag in the picture of ' + ownerOf('effect');

  // What a handle does: each value goes as far as the pointer, across or up.
  function dragging(type, moves) {
    return (where, width) => {
      const parts = Object.entries(moves).map(([id, { x = 0, y = 0 }]) => {
        const [, which] = EFFECTS[type].controls[id];
        return { id, which, x, y, place: WaveKnobs.placeOf(which, valueOf('effect', id, where)) };
      });
      return (dx, dy) => {
        for (const part of parts) {
          part.place += (dx / width) * part.x - (dy / (HEIGHT - 2 * MARGIN)) * part.y;
          setValue(tryChange, label(), where, 'effect', part.id, WaveKnobs.valueAt(part.which, part.place));
        }
      };
    };
  }

  // The filter's handle is on its curve, so up and down is its resonance (as in Sound).
  function filterDrag(where, width) {
    const { type, cutoff, resonance } = settings();
    let place = WaveKnobs.placeOf('cutoff', cutoff), [, y] = WaveCurves.filterHandle({ type, cutoff, resonance }), turned = resonance;
    return (dx, dy) => {
      place += dx / width;
      y -= dy / (HEIGHT - 2 * MARGIN);
      turned -= dy / (HEIGHT * 0.6);
      setValue(tryChange, label(), where, 'effect', 'cutoff', WaveKnobs.valueAt('cutoff', place));
      if (dy) setValue(tryChange, label(), where, 'effect', 'resonance', WaveKnobs.valueAt('part', WaveCurves.resonanceAt(type, y, turned)));
    };
  }

  function pictureOf(type) {
    const { of, low = 0, filled = true, marks = [], above, guide, drags = {} } = WavePictures.PICTURES[type];
    const handles = type === 'filter' ? { cutoff: ['Drag sideways for the cutoff, and up or down for the resonance', filterDrag] }
      : Object.fromEntries(Object.entries(drags).map(([name, [title, moves]]) => [name, [title, dragging(type, moves)]]));
    return picture(HEIGHT, settings, () => ({ ...of(settings()), low, filled }), { drags: handles, marks, above, guide, isOff: () => !isOn() });
  }
  const isOn = () => {
    const { effect } = at();
    return effect === LIMITER ? song().master.limiter.on : WaveEffects.effectsOf(song(), App.stripNow()).some(({ id, on }) => id === effect && on);
  };

  const made = new Map(); // each kind's { el, show }, made when it is first needed
  function cardOf(type) {
    if (made.has(type)) return made.get(type);
    const { name, controls, choices = {}, switches = {}, beside = {} } = EFFECTS[type], element = (id) => ['fx', type, id].join('-');
    const { made: el, show } = collect(() => {
      const knobs = make('div', 'effect-knobs');
      for (const [id, [called, which, does]] of Object.entries(controls)) {
        const one = knob('effect', id, { name: called, knob: which, does, full: called, element: element(id) });
        knobs.append(one);
        if (beside[id]) onShow(() => { one.hidden = valueOf('effect', beside[id][0]) !== beside[id][1]; });
      }
      const ticks = Object.entries(switches).map(([id, table]) => tick('effect', id, { table, element: element(id) }));
      return settingRow('card-body',
        ...Object.entries(choices).map(([id, table]) => choice('effect', id, { table, full: table[0], element: element(id) })),
        pictureOf(type), knobs, ...(ticks.length ? [settingRow('setting', ...ticks)] : []));
    });
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', name);
    made.set(type, { el, show });
    return made.get(type);
  }

  // ---------- how much it turns down ----------

  const down = $('effect-down'), bar = down.querySelector('i'), said = down.querySelector('.value');
  const DEEPEST = 24; // dB, all of the bar
  let fallen = 0;
  function showDown(now) {
    if (down.hidden) return;
    fallen = Math.max(now, fallen * 0.85);
    if (fallen < 0.05) fallen = 0;
    const transform = `scaleX(${Math.min(1, fallen / DEEPEST).toFixed(3)})`;
    if (bar.style.transform !== transform) bar.style.transform = transform;
    write(said, (fallen ? '-' + fallen.toFixed(1) : '0') + ' dB');
  }

  // ---------- showing it ----------

  let shown = null;
  function showEffect() {
    const type = typeNow(), strip = App.stripNow(), { effect } = at(), { body, none } = parts;
    if (type !== shown) {
      App.endTurn(true); // what is dragged goes away
      shown = type;
      body.replaceChildren(...(type ? [cardOf(type).el] : []));
    }
    const track = WaveSong.trackOf(song(), strip);
    panel.style.setProperty('--track', track ? `var(--track-${track.colour})` : 'var(--accent)');
    none.hidden = !!type;
    down.hidden = type !== 'compressor' && type !== LIMITER;
    const place = WaveEffects.stripsOf(song()).findIndex((one) => one.strip === strip);
    const before = live.watched;
    live.watch(type ? place : -1, effect);
    if (live.watched !== before) {
      fallen = 0;
      showDown(0);
    }
    $('effect-icon').className = 'ic ic-' + (type ? EFFECTS[type].icon : 'sliders');
    const called = type ? nameOfEffect({ strip, effect }) : 'Effect', on = type ? 'on ' + nameOfStrip(strip) : '';
    cutName($('effect-name'), called);
    cutName($('effect-on'), on);
    titled($('effect-head'), type ? called + ' ' + on + ': ' + EFFECTS[type].does : 'The chosen effect');
    const effects = WaveEffects.effectsOf(song(), strip), at1 = effects.findIndex(({ id }) => id === effect);
    $('btn-effect-earlier').disabled = at1 < 1 || state.busy;
    $('btn-effect-later').disabled = at1 < 0 || at1 === effects.length - 1 || state.busy;
    $('btn-effect-remove').disabled = at1 < 0 || state.busy;
    if (type) cardOf(type).show();
  }

  const parts = { body: $('effect-body'), none: $('effect-none') };
  for (const [id, by] of [['btn-effect-earlier', -1], ['btn-effect-later', 1]]) {
    $(id).addEventListener('click', () => {
      const { strip, effect } = chosen(), place = WaveEffects.effectsOf(song(), strip).findIndex((one) => one.id === effect);
      changeSong('Move effect', (s) => WaveEffects.move(s, strip, effect, place + by));
    });
  }
  $('btn-effect-remove').addEventListener('click', () => {
    const { strip, effect } = chosen(), name = nameOfEffect({ strip, effect });
    if (changeSong('Remove effect', (s) => WaveEffects.remove(s, strip, effect))) setStatus('Removed ' + name + ' from ' + nameOfStrip(strip) + '. Undo brings it back (Ctrl+Z)');
  });

  // The keyboard goes to the first thing one can change in the chosen effect. With `back`, it goes from there to the effect
  // in its strip instead.
  function toEffect(back = false) {
    App.showNow();
    const inStrip = document.querySelector('.strip.chosen .chain .chosen .pick');
    if (!typeNow() || !inStrip) setStatus('No effect is chosen. Choose one in a strip first.');
    else if (back && panel.contains(document.activeElement)) inStrip.focus();
    else $('effect-body').querySelector('[tabindex="0"], input, button:not([tabindex="-1"])').focus();
  }

  Object.assign(App, { showEffect, showDown, toEffect });
})();
