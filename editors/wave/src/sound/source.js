// The recorded sound of a drum, or of one of a sampler's sounds: which one it is, its wave with the lines for
// where it starts, ends and loops, and for a sampler which keys play it.
/* global WaveApp, WaveSong, WaveParts, WavePoints, WaveCurves, WaveLanes, WaveKnobs, Clock */
(function () {
  'use strict';

  const App = WaveApp;
  const { state, make, write, titled, cutName, setStatus, song, at, track, visit, changeSong, tryChange, keepChange, onSlide, pad, chosen, onShow, draggable, stepOf, shape, attr, settingRow: row, slider, tick } = App;

  const OPEN = 'open'; // the choice that opens a file

  const LINES = {
    start: ['Start', 'Where it starts'],
    end: ['End', 'Where it ends'],
    loopStart: ['Loop from', 'Where the part that is played again and again starts'],
    loopEnd: ['Loop to', 'Where the part that is played again and again ends'],
  };

  // ---------- a sound in the song ----------

  // For a drum (`pad`) or a sampler's sound (`zone`): what it plays now, or null; and what it plays from now on.
  const PARTS = {
    pad: {
      clip: () => pad() && pad().clip,
      moved: () => pad().moved,
      change: (s, where, fn) => WaveSong.changePad(s, where.track, where.pad, (one) => fn(one.clip, (clip) => ({ clip }))),
      setSound: (s, where, id) => WaveParts.setPadSound(s, where.track, where.pad, id),
    },
    zone: {
      clip: () => WaveParts.zonesOf(track())[at().zone] || null,
      moved: () => WaveParts.zonesOf(track())[at().zone].moved,
      change: (s, where, fn) => WaveParts.changeZone(s, where.track, where.zone, (zone) => fn(zone, (clip) => clip)),
      setSound: (s, where, id) => (WaveParts.zonesOf(WaveSong.trackOf(s, where.track)).length ? WaveParts.setZoneSound(s, where.track, where.zone, id) : WaveParts.addZone(s, where.track, id).song),
    },
  };
  const soundById = (id) => state.work.sounds.find((one) => one.id === id) || null;
  const soundOfPart = (kind) => { const clip = PARTS[kind].clip(); return clip ? soundById(clip.sound) : null; };

  // ---------- which sound ----------

  // A list of the project's sounds. `pick` is given the one that is picked, also when it is opened from a file,
  // and what was chosen when the list was used.
  function soundList(id, label, title, first, value, pick) {
    const list = make('select', 'sounds', { id, title });
    list.setAttribute('aria-label', label);
    let listed = '';
    list.addEventListener('change', async () => {
      const where = chosen(), { value: picked } = list;
      const sound = picked === OPEN ? await App.openSound('Choose a sound') : soundById(Number(picked));
      if (sound) pick(sound, where);
      App.showCompose();
    });
    onShow(() => {
      const { sounds } = state.work, now = JSON.stringify(sounds.map((one) => [one.id, one.name]));
      if (now !== listed) {
        listed = now;
        const none = new Option(first, '');
        none.disabled = true; // it says what the list is for
        list.replaceChildren(none, ...sounds.map((one) => new Option(one.name, String(one.id))), new Option('Open a file...', OPEN));
      }
      const id = String(value());
      list.value = [...list.options].some((one) => one.value === id) ? id : '';
      list.disabled = state.busy;
    });
    return list;
  }

  const button = (id, icon, text, title, act) => {
    const el = make('button', 'ic-text ic-' + icon, { id, type: 'button', textContent: text, title });
    el.addEventListener('click', act);
    return el;
  };

  function picker(kind) {
    const list = soundList(kind + '-sound', 'Sound', 'Which of the project\'s sounds it plays. Or open a file to add one', 'Choose a sound', () => { const clip = PARTS[kind].clip(); return clip ? clip.sound : 0; },
      (sound, where) => { if (changeSong('Choose sound', (s) => PARTS[kind].setSound(s, where, sound.id))) setStatus('It plays ' + sound.name + ' now'); });
    const edit = button(kind + '-edit', 'scissors', 'Edit sound', 'Open this sound in Edit. The song can go on playing. What you change is heard wherever the sound is used', () => {
      const sound = soundOfPart(kind);
      if (!sound) return;
      App.setMode('edit');
      App.showSound(sound);
    });
    onShow(() => { edit.disabled = !soundOfPart(kind) || state.busy; });
    return row('setting', list, edit);
  }

  // ---------- its wave ----------

  // The change to one of the lines. Having moved it, one has looked at it.
  const placed = (kind, where, name, to, size) => (s) => PARTS[kind].change(s, where, (clip, withClip) => ({ ...withClip(WavePoints.setPlace(clip, name, to, size)), moved: false }));

  function wave(kind, width, height, names) {
    const box = make('div', 'wave-box'), svg = shape('svg', { class: 'picture', width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' });
    const path = shape('path', { class: 'sound' }), before = shape('rect', { class: 'left-out', x: 0, y: 0, height }), after = shape('rect', { class: 'left-out', y: 0, height });
    const none = make('p', 'none', { textContent: 'No sound yet: choose one above.' });
    svg.append(path, before, after);
    box.append(svg, none);
    box.style.width = width + 'px';
    box.style.height = height + 'px';
    const places = () => WavePoints.placesOf(PARTS[kind].clip(), soundOfPart(kind).doc.chs[0].length);
    const label = (name) => 'Move ' + LINES[name][0].toLowerCase();
    const lines = new Map(names.map((name) => {
      const [called, does] = LINES[name], line = make('div', 'line ' + name, { id: kind + '-' + name, tabIndex: 0 });
      line.append(make('span', '', { textContent: called }));
      line.setAttribute('role', 'slider');
      line.setAttribute('aria-label', called);
      draggable(line, (_, where) => {
        const sound = soundOfPart(kind);
        if (!sound || !sound.doc) return null;
        const size = sound.doc.chs[0].length;
        let x = (places()[name] / size) * width;
        return (dx) => {
          x += dx;
          tryChange(label(name), placed(kind, where, name, Math.round((Math.min(width, Math.max(0, x)) / width) * size), size));
        };
      });
      line.addEventListener('keydown', (ev) => {
        const way = { ArrowLeft: -1, ArrowRight: 1, PageDown: -20, PageUp: 20 }[ev.key], sound = soundOfPart(kind);
        if (!way || ev.ctrlKey || ev.altKey || !sound || !sound.doc) return;
        ev.preventDefault();
        ev.stopPropagation();
        const size = sound.doc.chs[0].length, step = ev.shiftKey ? 1 : Math.max(1, Math.round(size / width));
        tryChange(label(name), placed(kind, chosen(), name, places()[name] + way * step, size));
      });
      line.addEventListener('keyup', keepChange);
      line.addEventListener('blur', keepChange);
      box.append(line);
      return [name, { line, does }];
    }));
    let drawn = null;
    onShow(() => {
      const sound = soundOfPart(kind), doc = sound && sound.doc, clip = PARTS[kind].clip();
      none.hidden = !!doc;
      svg.hidden = !doc;
      svg.style.visibility = doc ? '' : 'hidden';
      write(none, !clip || !clip.sound ? 'No sound yet: choose one above.' : 'Its sound is not here. Choose another one above.');
      for (const [name, { line }] of lines) line.hidden = !doc || (name.startsWith('loop') && !clip.loop.on);
      if (!doc) return;
      if (drawn !== doc) {
        drawn = doc;
        const middle = height / 2, tall = height / 2 - 2, list = WaveCurves.outline(doc, width);
        const edge = (pick) => list.map((pair, x) => `${x} ${(middle - pair[pick] * tall).toFixed(1)}`);
        path.setAttribute('d', 'M' + [...edge(1), ...edge(0).reverse()].join('L') + 'Z');
      }
      const size = doc.chs[0].length, now = places(), xOf = (place) => Math.round((place / size) * width * 10) / 10;
      attr(before, 'width', String(xOf(now.start)));
      attr(after, 'x', String(xOf(now.end)));
      attr(after, 'width', String(Math.max(0, width - xOf(now.end))));
      for (const [name, { line, does }] of lines) {
        const text = Clock.format(now[name], doc.sr), left = xOf(now[name]);
        line.style.transform = `translateX(${Math.max(1, Math.min(width - 1, left))}px)`; // all of it is seen
        line.classList.toggle('flipped', left > width - 70);
        attr(line, 'aria-valuemin', '0');
        attr(line, 'aria-valuemax', String(size));
        attr(line, 'aria-valuenow', String(now[name]));
        attr(line, 'aria-valuetext', text);
        titled(line, `${does}: ${text}. Drag it, or use Left and Right (with Shift one sample at a time)`);
      }
    });
    return box;
  }

  // When an edit has taken away what one of its lines was at.
  function movedNote(kind) {
    const note = row('setting moved', make('span', 'ic ic-info'), make('span', '', { textContent: 'An edit moved its lines. Listen, and look at them.' }));
    note.append(button(kind + '-seen', 'check', 'Looks right', 'You have looked at the lines that an edit of the sound moved, and they are right', () => {
      const where = chosen();
      changeSong('Looks right', (s) => PARTS[kind].change(s, where, () => ({ moved: false })));
    }));
    onShow(() => { note.hidden = !PARTS[kind].clip() || !PARTS[kind].moved(); });
    return note;
  }

  // Where else the sound is used, and a copy of it for this one alone.
  function usedBy(kind) {
    const text = make('b', ''), said = make('span', 'used-by'), copy = button(kind + '-copy', 'copy', 'Duplicate', 'Make a copy of the sound for this one alone, to change on its own', () => {
      const sound = soundOfPart(kind), where = chosen();
      if (!sound || !sound.doc || state.busy) return;
      try {
        // The channels are never changed in place (dsp.js), so the copy can share them.
        const made = App.setDoc(sound.doc.chs, sound.doc.sr, sound.name, { source: sound.source, show: false });
        changeSong('Duplicate sound', (s) => PARTS[kind].change(s, where, (clip, withClip) => withClip({ ...clip, sound: made.id })));
        setStatus('It plays a copy of its own now: ' + made.name);
      } catch (err) {
        setStatus('Could not make a copy: ' + err.message, true);
      }
    });
    said.append('Used by: ', text);
    onShow(() => {
      const sound = soundOfPart(kind), used = sound ? WaveParts.usedBy(song(), sound.id) : '';
      said.hidden = !used;
      write(text, used);
      titled(said, used && 'Used by ' + used + '. What you change in Edit is heard in all of them. The lines here are only for this one');
      copy.disabled = !sound || !sound.doc || state.busy;
    });
    const all = row('setting', said, copy);
    onShow(() => { all.hidden = !!PARTS[kind].clip() && PARTS[kind].moved(); }); // the note is there instead
    return all;
  }

  // What a drum has when its source is a recorded sound.
  const soundSource = (kind, width, height) => row('', picker(kind), wave(kind, width, height, ['start', 'end']), row('setting', tick('pad', 'clip.reverse'), usedBy(kind)), movedNote(kind));

  // ---------- a sampler ----------

  const zones = () => WaveParts.zonesOf(track());
  const keysOf = ({ low, high }) => WaveLanes.nameOf(low) + ' to ' + WaveLanes.nameOf(high);

  // The sampler's sounds, each a button over its keys.
  function zoneRow() {
    const el = row('zone-row'), list = make('div', 'zones', { title: 'The sampler\'s sounds, each over its own keys. Click one to change it' });
    const add = soundList('zone-add', 'Add sound', 'Add another sound. It takes half of the keys of the one that is chosen', 'Add sound', () => '', (sound, where) => {
      let made = null;
      if (changeSong('Add sound', (s) => (made = WaveParts.addZone(s, where.track, sound.id, where.zone)).song)) {
        visit({ zone: made.place });
        setStatus('Added ' + sound.name + ', over ' + keysOf(zones()[made.place]));
      }
    });
    const remove = make('button', 'ic-only ic-trash', { id: 'zone-remove', type: 'button', textContent: 'Remove from the sampler', title: 'Take the chosen sound out of the sampler. It stays in the project' });
    remove.addEventListener('click', () => {
      const { track: id, zone } = chosen();
      if (changeSong('Remove sound', (s) => WaveParts.removeZone(s, id, zone))) setStatus('Took it out of the sampler. The sound is still in the project');
    });
    el.append(list, add, remove);
    list.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      list.scrollLeft += ev.deltaX || ev.deltaY;
    }, { passive: false });
    const make1 = (id) => {
      const one = make('button', 'zone', { type: 'button' });
      one.append(make('span', ''), make('small', ''));
      one.addEventListener('click', () => visit({ zone: id }));
      return one;
    };
    onShow(() => {
      App.showItems(list, zones().map((zone, id) => ({ id, zone })), make1, (one, { id, zone }) => {
        const sound = soundById(zone.sound), name = sound ? sound.name : 'No sound';
        cutName(one.children[0], name);
        write(one.children[1], keysOf(zone));
        one.setAttribute('aria-pressed', String(id === at().zone));
        titled(one, name + ', over ' + keysOf(zone) + (zone.moved ? '. An edit moved its lines: look at them' : ''));
        one.classList.toggle('moved', zone.moved);
      });
      remove.disabled = !zones().length || state.busy;
      add.disabled = !zones().length || state.busy;
    });
    return el;
  }

  // A list of all the keys there are.
  function keyList(id, name, title, value, set) {
    const label = make('label', '', { title }), list = make('select', 'key', { id });
    list.append(...Array.from({ length: 128 }, (_, key) => new Option(WaveLanes.nameOf(key), String(key))));
    list.addEventListener('change', () => {
      const where = chosen();
      changeSong(name, (s) => set(s, where, Number(list.value)));
      App.showCompose();
    });
    label.append(name + ' ', list);
    onShow(() => {
      list.disabled = !zones().length;
      if (zones().length) list.value = String(value(zones()[at().zone]));
    });
    return label;
  }

  // How long the end of the loop takes to turn into its start, in seconds here and in the sound's samples in the song.
  function fadeSlider() {
    const label = make('label', 'setting', { title: 'Crossfade: blends the end of the loop into what comes before its start, so that the seam is not heard' });
    const box = make('input', 'thin', { id: 'zone-fade', type: 'range', min: 0, max: 1000, step: 5 }), text = make('span', 'value');
    const rate = () => { const sound = soundOfPart('zone'); return sound && sound.doc ? sound.doc.sr : 44100; };
    label.append(make('span', 'setting-name', { textContent: 'Crossfade' }), box, text);
    function set(seconds) {
      const fade = Math.round(seconds * rate()), { track: id, zone } = chosen();
      tryChange('Crossfade', (s) => WaveParts.changeZone(s, id, zone, (one) => ({ loop: { ...one.loop, fade } })));
    }
    onSlide(box, () => set(WaveKnobs.valueAt('fade', Number(box.value) / 1000)));
    // Near 0 the slider's own steps are less than a sample.
    box.addEventListener('keydown', (ev) => {
      const way = stepOf(ev);
      if (!way) return;
      ev.preventDefault();
      set(WaveKnobs.stepped('fade', zones()[at().zone].loop.fade / rate(), way, ev.key.startsWith('Page')));
    });
    box.addEventListener('keyup', keepChange);
    onShow(() => {
      const zone = zones()[at().zone], seconds = zone ? zone.loop.fade / rate() : 0;
      box.disabled = !zone || !zone.loop.on;
      box.value = String(Math.round(WaveKnobs.placeOf('fade', seconds) * 1000));
      write(text, WaveKnobs.textOf('fade', seconds));
      attr(box, 'aria-valuetext', text.textContent);
    });
    return label;
  }

  function samplerSource() {
    const edge = (side) => (s, where, key) => WaveParts.setEdge(s, where.track, where.zone, side, key);
    const settings = row('',
      row('setting', tick('zone', 'loop.on'), tick('zone', 'reverse')),
      row('setting', keyList('zone-root', 'Root', 'The key that plays the sound as it is', (zone) => zone.root, (s, where, root) => WaveParts.changeZone(s, where.track, where.zone, () => ({ root }))),
        keyList('zone-low', 'From', 'The lowest key that plays this sound. The sound beside it follows', (zone) => zone.low, edge('low')),
        keyList('zone-high', 'to', 'The highest key that plays this sound. The sound beside it follows', (zone) => zone.high, edge('high'))),
      row('halves', fadeSlider(), slider('zone', 'level'), slider('zone', 'tune')));
    onShow(() => { settings.inert = !zones().length; settings.classList.toggle('off', !zones().length); });
    return [zoneRow(), picker('zone'), wave('zone', 416, 86, ['loopStart', 'loopEnd', 'start', 'end']), settings, usedBy('zone'), movedNote('zone')];
  }

  Object.assign(App, { soundSource, samplerSource, soundById });
})();
