// Mix: a strip for each track, for the two returns and for Master, with its effects, its sends, its place from left to
// right, its volume and how loud it is now. And when all of Mix is shown again.
/* global WaveApp, WaveCompose, WaveControls, WaveEffects, WaveKnobs, WaveSong */
(function () {
  'use strict';

  const App = WaveApp;
  const { $, state, showItems, write, titled, cutName, make, iconOf, song, at, visit, changeSong, onShow, collect, attr, draggable, knob, turnOf, turns, typesValue, settingRow, setValue,
    nameOfStrip, effectChain, dropSlide, endTurn, silence, live } = App;

  const ICON = { reverb: 'ic-cube', delay: 'ic-broadcast', master: 'ic-speaker-high' };
  const KIND = { reverb: 'Return', delay: 'Return', master: 'Everything' };
  const WHAT = {
    reverb: 'What the tracks send to it, with its effects. It is shared by all of them',
    delay: 'What the tracks send to it, with its effects. It is shared by all of them',
    master: 'Everything goes through here last',
  };

  const tracks = $('mix-tracks'), ends = $('mix-ends');
  const isTrack = (strip) => typeof strip === 'number';
  const stripNow = () => WaveCompose.stripAt(at());
  const trackOf = (strip) => WaveSong.trackOf(song(), strip);
  const mixOf = (strip) => WaveEffects.stripOf(song(), strip).mix;

  // ---------- a strip ----------

  const elementOf = (strip, id) => ['mix', strip, ...WaveControls.wayOf(id)].join('-');
  // What a control in a strip is about. A track's is the same value as in Compose and Sound.
  function specOf(strip, id) {
    const [name, which, does] = WaveControls.STRIP[id];
    const said = isTrack(strip) ? does : id === 'mix.volume' ? 'How loud it is' : does;
    const full = id.startsWith('sends') ? name + ' send' : name;
    return { where: () => ({ strip, effect: null }), name, knob: which, does: said, full, element: elementOf(strip, id) };
  }

  // The volume: a handle on a line, beside how loud each side is.
  function fader(strip) {
    const spec = turnOf('strip', 'mix.volume', specOf(strip, 'mix.volume'));
    const el = make('div', 'fader', { id: spec.id, tabIndex: 0 }), handle = make('b', '');
    el.append(make('i', ''), handle);
    el.setAttribute('role', 'slider');
    attr(el, 'aria-orientation', 'vertical');
    attr(el, 'aria-valuemin', '0');
    attr(el, 'aria-valuemax', '100');
    const { set, say } = turns(el, spec), text = make('span', 'value');
    typesValue(text, spec);
    draggable(el, () => {
      const where = spec.where(), room = el.clientHeight;
      let place = WaveKnobs.placeOf('volume', spec.now());
      return (dx, dy, ev) => {
        place = Math.min(1, Math.max(0, place - dy / (ev.shiftKey ? 5 * room : room)));
        set(WaveKnobs.valueAt('volume', place), where);
      };
    });
    onShow(() => {
      const value = spec.now();
      if (value === undefined) return;
      const place = WaveKnobs.placeOf('volume', value);
      handle.style.bottom = (100 * place).toFixed(2) + '%';
      attr(el, 'aria-valuenow', String(Math.round(100 * place)));
      write(text, say(value));
    });
    const meter = make('div', 'levels', { title: 'How loud the left and the right side are now. The top of the line is +12 dB, as for the volume, and the mark is 0 dB' });
    for (let side = 0; side < 2; side++) {
      const bar = make('span', '');
      bar.append(make('i', ''), make('b', '', { hidden: true }));
      meter.append(bar);
    }
    meters.set(strip, [...meter.children].map((bar) => ({ level: bar.children[0], held: bar.children[1], now: 0, top: 0, until: 0 })));
    return { box: settingRow('fader-box', el, meter), text };
  }

  function toggle(strip, what, letter, says) {
    const button = make('button', '', { type: 'button', textContent: letter });
    button.addEventListener('click', () => {
      const where = { strip, effect: null };
      setValue(changeSong, what === 'mute' ? 'Mute' : 'Solo', where, 'strip', 'mix.' + what, !mixOf(strip)[what]);
    });
    onShow(() => {
      const on = !!mixOf(strip)[what];
      attr(button, 'aria-pressed', String(on));
      attr(button, 'aria-label', (what === 'mute' ? 'Mute ' : 'Solo ') + nameOfStrip(strip));
      titled(button, says(on));
      button.disabled = state.busy;
    });
    return button;
  }

  const meters = new Map(); // a strip to its two sides: see fader()
  const shows = new WeakMap(); // a strip's element to what shows it again

  function makeStrip(strip) {
    const { made: el, show } = collect(() => {
      const box = make('section', 'strip'), head = make('div', 'strip-head'), icon = make('span', 'ic'), name = make('span', 'name'), kind = make('small', '');
      const names = make('button', 'strip-name', { type: 'button' });
      names.append(icon, settingRow('names', name, kind));
      head.append(names);
      names.addEventListener('click', () => visit({ strip: isTrack(strip) ? null : strip, effect: null, ...(isTrack(strip) ? { track: strip } : {}) }));
      if (isTrack(strip)) names.addEventListener('dblclick', () => App.setMode('sound'));
      const { el: effects, show: showEffects } = effectChain(() => strip, { add: 'Effect' });
      onShow(showEffects);
      const sends = isTrack(strip)
        ? settingRow('knobs small', ...['sends.reverb', 'sends.delay'].map((id) => knob('strip', id, { small: true, ...specOf(strip, id) })))
        : make('p', '', { textContent: strip === 'master' ? 'All the tracks and the returns come here.' : 'Shared by all the tracks.' });
      const { box: volume, text } = fader(strip);
      const buttons = strip === 'master' ? settingRow('strip-buttons', peakButton())
        : settingRow('strip-buttons', toggle(strip, 'mute', 'M', (on) => (on ? 'Muted. Press to hear it' : 'Mute ' + nameOfStrip(strip))),
          ...(isTrack(strip) ? [toggle(strip, 'solo', 'S', (on) => (on ? 'Only the tracks with solo are heard, with what they send to the returns. Press to end it' : 'Solo: hear only this track, with what it sends to the returns'))] : []));
      box.append(head, effects, settingRow('sends', sends), settingRow('pan', knob('strip', 'mix.pan', { small: true, ...specOf(strip, 'mix.pan') })), volume, settingRow('level-text', text), buttons);
      box.setAttribute('role', 'group');
      onShow(() => {
        const track = isTrack(strip) ? trackOf(strip) : null, called = nameOfStrip(strip);
        box.style.setProperty('--track', track ? `var(--track-${track.colour})` : 'var(--muted)');
        box.classList.toggle('chosen', stripNow() === strip);
        attr(box, 'aria-label', called);
        icon.className = track ? iconOf(track) : 'ic ' + ICON[strip];
        cutName(name, called);
        write(kind, track ? WaveSong.KINDS[track.kind] : KIND[strip]);
        titled(names, called + '. ' + (track && App.isStale(track) ? 'Out of date: Update in Compose makes it again. ' : '') + (track ? 'Click to choose it: it is the track you play. Double-click to shape its sound (F4)' : WHAT[strip]));
        if (stripNow() === strip) attr(names, 'aria-current', 'true');
        else names.removeAttribute('aria-current');
      });
      return box;
    });
    shows.set(el, show);
    return el;
  }

  // ---------- how loud it is ----------

  const FALL = 0.85, HOLD = 1500; // how much of it is left after each report, and how long the highest stays (ms)
  const KEY = 'wave-hold-peaks';
  const holds = $('hold-peaks');
  try {
    holds.checked = localStorage.getItem(KEY) !== 'no';
  } catch (err) {
    holds.checked = true;
  }
  holds.addEventListener('change', () => {
    try {
      localStorage.setItem(KEY, holds.checked ? 'yes' : 'no');
    } catch (err) {
      App.setStatus('It could not be remembered: ' + err.message, true);
    }
    for (const both of meters.values()) for (const one of both) showHeld(one);
  });

  const decibels = (level) => (level > 0 ? 20 * Math.log10(level) : -Infinity);
  const heightOf = (level) => WaveKnobs.placeOf('volume', Math.max(-60, decibels(level)));

  // The highest peak since the song was played last (or since it was clicked), after the limiter.
  let highest = 0, turn = null, peakText = null;
  function peakButton() {
    const button = make('button', 'peak', { type: 'button', title: 'The highest peak since you pressed play, after the limiter. Above 0 dB it would be cut off. Click to start over' });
    button.addEventListener('click', () => {
      highest = 0;
      showPeak();
    });
    peakText = button;
    showPeak();
    return button;
  }
  function showPeak() {
    if (!peakText) return;
    write(peakText, 'Peak ' + (highest > 0 ? (Math.round(decibels(highest) * 10) / 10).toFixed(1).replace('-0.0', '0.0') + ' dB' : 'none'));
    peakText.classList.toggle('over', highest > 1);
  }

  // What the engine says: the two sides of each strip, in the order of the song's.
  function showLevels({ sides, turn: played, down, choice }) {
    const strips = WaveEffects.stripsOf(song()), now = performance.now();
    if (sides.length !== 2 * strips.length) return; // it is about the song as it was
    if (played !== turn) {
      turn = played;
      highest = 0;
    }
    highest = Math.max(highest, sides[sides.length - 2], sides[sides.length - 1]);
    const shown = state.mode === 'mix';
    strips.forEach(({ strip }, i) => {
      const both = meters.get(strip);
      if (both) both.forEach((one, side) => showSide(one, sides[2 * i + side], now, shown));
    });
    if (!shown) return;
    showPeak();
    App.showDown(live.watched && live.watched.choice === choice ? down : 0);
  }

  function showSide(one, peak, now, shown) {
    one.now = Math.max(peak, one.now * FALL);
    if (one.now < 1e-3) one.now = 0;
    if (one.now >= one.top || now > one.until) {
      one.top = one.now;
      one.until = now + HOLD;
    }
    if (!shown) return;
    const set = (el, transform) => { if (el.style.transform !== transform) el.style.transform = transform; };
    set(one.level, `scaleY(${heightOf(one.now).toFixed(3)})`);
    one.level.parentNode.classList.toggle('over', one.top > 1);
    showHeld(one);
  }
  function showHeld({ held, top }) {
    held.hidden = !holds.checked || top === 0;
    if (!held.hidden) held.style.bottom = (100 * heightOf(top)).toFixed(1) + '%';
  }

  // ---------- showing it all ----------

  // Where nothing is turned, the wheel rolls the strips. What is typed over one of them is used, since it would not go with it.
  tracks.addEventListener('wheel', (ev) => {
    if (ev.ctrlKey || ev.shiftKey || ev.deltaX) return; // the browser rolls them itself
    ev.preventDefault();
    tracks.scrollLeft += ev.deltaY;
  }, { passive: false });
  tracks.addEventListener('scroll', () => App.endTyped(true));

  let revealed = null;
  function reveal() {
    const strip = stripNow(), el = [...tracks.children].find((one) => one.classList.contains('chosen'));
    if (strip === revealed) return;
    revealed = strip;
    if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function showMix() {
    const all = WaveEffects.stripsOf(song()).map((one) => ({ ...one, id: one.strip }));
    const there = new Set(all.map(({ id }) => id));
    for (const strip of meters.keys()) if (!there.has(strip)) meters.delete(strip);
    const show = (el) => shows.get(el)();
    showItems(tracks, all.filter(({ track }) => track), makeStrip, show);
    showItems(ends, all.filter(({ track }) => !track), makeStrip, show);
    reveal();
    App.showEffect();
    App.showRender();
  }

  // The next strip, or the one before, round the ends. A track that is chosen is the one that is played.
  function stripBy(by) {
    const all = WaveEffects.stripsOf(song()), place = all.findIndex(({ strip }) => strip === stripNow()), { strip, track } = all[(place + by + all.length) % all.length];
    visit(track ? { track: strip, strip: null, effect: null } : { strip, effect: null });
  }

  // Takes back what is being turned, or else silences everything.
  function escapeMix() {
    if (!endTurn(false) && !dropSlide()) silence();
  }

  const MIX_DOES = { ...App.SOUND_DOES, nextTrack: () => stripBy(1), previousTrack: () => stripBy(-1), toEffect: () => App.toEffect(true) };

  Object.assign(App, { stripNow, showMix, showLevels, escapeMix, MIX_DOES });
})();
