// The recorded sound of a drum, or of one of a sampler's sounds: which one it is, its wave with the lines for
// where it starts, ends and loops, and for a sampler which keys play it.
/* global WaveApp, WaveSong, WaveParts, WavePoints, WaveCurves, WaveLanes, EngineSampler, Clock */
(function () {
  'use strict';

  const App = WaveApp;
  const { state, make, write, titled, cutName, setStatus, arrows, reveal, song, at, track, visit, changeSong, tryChange, keepChange, pad, chosen, onShow, draggable, shape, attr, settingRow: row, press, slider, sliderOf, tick } = App;

  const OPEN = 'open'; // the choice that opens a file
  const NONE = { id: 0, name: 'no sound' };
  const NEAR = 12; // how near one of the lines is taken, and does not go to the pointer (px)

  const LINES = {
    start: ['Start', 'Where it starts'],
    end: ['End', 'Where it ends'],
    loopStart: ['Loop from', 'Where the part that is played again and again starts'],
    loopEnd: ['Loop to', 'Where the part that is played again and again ends'],
  };

  // ---------- a sound in the song ----------

  // For a drum (`pad`), in its chosen layer, or a sampler's sound (`zone`): the part, with its takes (null when there is none); what it
  // plays now in its chosen take (engine/sampler.js: its own sound, places and loop, and the part's other settings), or null; and what it
  // plays from now on. `change` gives `fn` the take, and how to put it back in the part (parts.js).
  const padLayer = () => (pad() ? WaveParts.padLayerAt(track(), chosen()) : null);
  const inTake = (part) => (part ? EngineSampler.takeOf(part, at().take) : null);
  const PARTS = {
    pad: {
      part: () => { const one = padLayer(); return one ? one.clip : null; },
      clip: () => inTake(PARTS.pad.part()),
      change: (s, where, fn) => WaveParts.changePadLayer(s, where, (one) => {
        const view = EngineSampler.takeOf(one.clip, where.take);
        return view ? fn(view, (clip) => ({ clip: WaveParts.withTake(one.clip, where.take, clip) })) : {};
      }),
      setSound: (s, where, id) => (where.take ? WaveParts.setTakeSound(s, where, id) : WaveParts.setPadSound(s, where.track, where.pad, id, where.layer)),
    },
    zone: {
      part: () => zones()[at().zone] || null,
      clip: () => inTake(PARTS.zone.part()),
      change: (s, where, fn) => WaveParts.changeZone(s, where, (zone) => {
        const view = EngineSampler.takeOf(zone, where.take);
        return view ? fn(view, (clip) => WaveParts.withTake(zone, where.take, clip)) : {};
      }),
      setSound: (s, where, id) => {
        if (where.take) return WaveParts.setTakeSound(s, where, id);
        return WaveParts.zonesIn(WaveSong.trackOf(s, where.track), where.layer).length ? WaveParts.setZoneSound(s, where, id) : WaveParts.addZone(s, where, id).song;
      },
    },
  };
  // The takes of the chosen part whose lines an edit moved (parts.js, movedTakes), and whether the shown one is among them.
  const marked = () => WaveParts.movedAt(track(), chosen());
  const shownMarked = () => marked().includes(at().take);
  const soundById = (id) => state.work.sounds.find((one) => one.id === id) || null;
  // With Play to the end a sampler does not use its loops.
  const isWhole = () => track().kind === 'sampler' && track().instrument.sampler.whole;
  const soundOfPart = (kind) => { const clip = PARTS[kind].clip(); return clip ? soundById(clip.sound) : null; };

  // ---------- which sound ----------

  // A list of the project's sounds. `first` is what it says when none of them is picked. With `canBeNone` one can pick
  // that too. `pick` is given the one that is picked (or NONE), also when it is opened from a file, and what was
  // chosen when the list was used.
  // A <select> cuts a name that is longer than it at the end, where recordings of the same thing differ ("..._rr1.wav", "..._rr2.wav").
  // The chosen one is cut in its middle instead, to the room beside the arrow (UX review 2026-12-08, L8). The list has the whole names
  // when it is open, and the hover text has the chosen one's.
  const ARROW = 14, ruler = document.createElement('canvas').getContext('2d');
  const whole = (list) => { for (const one of list.options) if (one.hasAttribute('label')) one.removeAttribute('label'); };
  // (A list that has been opened keeps the whole names until it is left, also when the page is drawn again meanwhile: code review 2026-12-08-2.)
  const opened = new WeakSet();
  const opening = (list) => { opened.add(list); whole(list); };
  // (A label is written only when it changes: the page is drawn again often, optimizer 2026-12-08-2.)
  function cutChosen(list) {
    const [chosen] = list.selectedOptions;
    let cut = null;
    if (chosen && list.clientWidth && !opened.has(list)) {
      const style = getComputedStyle(list), room = list.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - ARROW;
      ruler.font = style.font;
      cut = WaveSounds.middleCut(chosen.text, (text) => ruler.measureText(text).width <= room);
    }
    for (const one of list.options) {
      const label = one === chosen && cut !== one.text ? cut : null;
      if (one.getAttribute('label') !== label) (label === null ? one.removeAttribute('label') : one.setAttribute('label', label));
    }
  }

  // `offersNone` says when No sound is offered now (parts.js, offersNoSound).
  function soundList({ id, label, title, first, canBeNone = false, offersNone = () => true }, value, pick) {
    const list = make('select', 'sounds', { id });
    list.setAttribute('aria-label', label);
    // Before it opens, with the mouse or the keys that open it on Windows; and cut again when it is left.
    list.addEventListener('pointerdown', () => opening(list));
    list.addEventListener('keydown', (ev) => { if (ev.key === 'F4' || ev.key === ' ' || (ev.altKey && /^Arrow(Up|Down)$/.test(ev.key))) opening(list); });
    list.addEventListener('blur', () => { opened.delete(list); cutChosen(list); });
    let listed = '';
    list.addEventListener('change', async () => {
      const where = chosen(), { value: picked } = list;
      const sound = picked === OPEN ? await App.openSound('Choose a sound') : Number(picked) === NONE.id ? NONE : soundById(Number(picked));
      if (sound) pick(sound, where);
      App.showCompose();
    });
    onShow(() => {
      const { sounds } = state.work, now = JSON.stringify(sounds.map((one) => [one.id, one.name]));
      if (now !== listed) {
        listed = now;
        const none = new Option(first, '');
        none.disabled = true; // it says what the list is for, or that its sound is not here
        none.hidden = canBeNone;
        list.replaceChildren(none, ...(canBeNone ? [new Option('No sound', String(NONE.id))] : []), ...sounds.map((one) => new Option(one.name, String(one.id))), new Option('Open a file...', OPEN));
      }
      const silent = list.querySelector(`option[value="${NONE.id}"]`), offered = offersNone();
      if (silent) silent.hidden = silent.disabled = !offered; // (still shown as the chosen one, when it is)
      const now1 = String(value());
      list.value = [...list.options].some((one) => one.value === now1) ? now1 : '';
      titled(list, (list.value ? list.selectedOptions[0].text + '. ' : '') + title + (silent && !offered ? '. No sound is for a drum with one take: Delete take takes this one away' : ''));
      list.disabled = state.busy;
      cutChosen(list);
    });
    return list;
  }

  const button = (id, icon, text, title, act) => {
    const el = make('button', 'ic-text ic-' + icon, { id, type: 'button', textContent: text, title });
    el.addEventListener('click', act);
    return el;
  };

  // The chosen take first, then which sound it plays and Edit sound. A sampler's card is narrower than a drum's, so its Edit sound is
  // an icon (John chose the row in docs/mockups/wave-takes-sampler.html, 2026-12-08).
  function picker(kind) {
    const ofPad = kind === 'pad', title = 'Which of the project\'s sounds it plays. Or open a file to add one';
    const list = soundList({ id: kind + '-sound', label: 'Sound', title, first: ofPad ? 'Its sound is not here' : 'Choose a sound', canBeNone: ofPad, offersNone: () => WaveParts.offersNoSound(PARTS[kind].part()) }, () => { const clip = PARTS[kind].clip(); return clip ? clip.sound : 0; },
      (sound, where) => { if (changeSong('Choose sound', (s) => PARTS[kind].setSound(s, where, sound.id))) setStatus((where.take ? 'Take ' + (where.take + 1) + ' plays ' : 'It plays ') + sound.name + ' now'); });
    const edit = button(kind + '-edit', 'scissors', 'Edit sound', 'Open this sound in Edit. The song can go on playing. What you change is heard wherever the sound is used', () => {
      const sound = soundOfPart(kind);
      if (sound) App.editSound(sound);
    });
    if (!ofPad) edit.className = 'ic-only ic-scissors';
    onShow(() => { edit.disabled = !soundOfPart(kind) || state.busy; });
    return row('setting', takeParts(kind), list, edit);
  }

  // ---------- its takes ----------

  // Which of the takes of the chosen sound Sound shows and changes (round robin: each note plays one of them at random, never the one
  // before it; Kajiba's docs/wave-takes.md), the arrows to the one before and after it, and what adds and deletes one.
  function takeParts(kind) {
    const { note } = WORDS[kind], count =() => { const part = PARTS[kind].part(); return part ? EngineSampler.takesIn(part) : 1; };
    const group = make('span', 'takes', {});
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Takes');
    const said = make('span', 'take-n', { id: kind + '-take' });
    const step = (way) => () => visit({ take: (at().take + way + count()) % count() });
    const back = make('button', 'ic-only ic-caret-left', { id: kind + '-take-back', type: 'button', textContent: 'Previous take' });
    const next = make('button', 'ic-only ic-caret-right', { id: kind + '-take-next', type: 'button', textContent: 'Next take' });
    back.addEventListener('click', step(-1));
    next.addEventListener('click', step(1));
    const add = App.pickButton('ic-only ic-plus', { id: kind + '-take-add', textContent: 'Add take' }, { // (its hover text: below)
      where: chosen,
      items: () => [...state.work.sounds.map(({ id, name }) => ({ value: String(id), name })), { value: OPEN, name: 'Open a file...', does: 'Open a sound file, which is added to the project\'s sounds too' }],
      async use(value, where) {
        const sound = value === OPEN ? await App.openSound('Choose a sound') : soundById(Number(value)), change = {};
        if (sound && changeSong('Add take', (s) => {
          const made = WaveParts.addTake(s, where, sound.id);
          change.take = made.take;
          return made.song;
        }, change)) setStatus(`Added take ${change.take + 1}: ${sound.name}. Each ${note} plays one of the ${count()} takes at random, never the one before`);
      },
    });
    const remove = make('button', 'ic-only ic-trash', { id: kind + '-take-remove', type: 'button', textContent: 'Delete take' });
    remove.addEventListener('click', () => {
      const where = chosen(), sound = soundOfPart(kind), name = sound ? sound.name : 'no sound';
      const gone = goneWith(() => changeSong('Delete take', (s) => WaveParts.removeTake(s, where)));
      if (gone === null) return;
      const left = count() < 2 ? `It plays ${soundOfPart(kind) ? soundOfPart(kind).name : 'no sound'} in every ${note} now` : `The other ${count()} takes stay`;
      setStatus(`Deleted take ${where.take + 1} (${name}). ${gone ? `It was the only one to play that recording, so it is gone from the project too. ${backSaid(gone)}` : left}`);
      // The keyboard goes to the sound list when the button has turned itself off.
      if (App.usedMouse()) return;
      App.showNow();
      if (remove.disabled) App.giveFocus(document.getElementById(kind + '-sound'));
    });
    group.append(back, said, next, add, remove);
    onShow(() => {
      const all = count(), now = at().take, part = PARTS[kind].part(), none = all < 2;
      write(said, none ? '1 take' : `Take ${now + 1} of ${all}`);
      said.classList.toggle('one', none);
      titled(said, none ? `It has one take: its own sound. Add take adds another recording of it, and then each ${note} plays one of them`
        : `The take that is shown. Each ${note} plays one of the ${all} takes at random, never the one before it. ${kind === 'pad' ? 'Sound and the lines below are' : 'Sound, the lines, Loop, Crossfade, Level and Tune below are'} this take's`);
      titled(back, none ? 'The take before: there is only one' : `The take before (Take ${((now + all - 1) % all) + 1})`);
      titled(next, none ? 'The take after: there is only one' : `The take after (Take ${((now + 1) % all) + 1})`);
      const sound = soundOfPart(kind);
      titled(remove, none ? 'Delete take: there is only one' : `Delete take ${now + 1} (${sound ? sound.name : 'no sound'}). The others stay`);
      back.disabled = next.disabled = none || state.busy;
      remove.disabled = none || state.busy;
      const full = all >= WaveParts.MOST_TAKES; // (off with the reason, not a no after the choice: UX review 2026-12-08, L6)
      titled(add, full ? `Add take: a sound can have ${WaveParts.MOST_TAKES} takes, and this one has them all` : `Add take: another recording of the same sound. Each ${note} plays one of them, so two in a row are never the same`);
      add.disabled = !part || full || state.busy;
    });
    return group;
  }

  // ---------- its wave ----------

  // The change to one of the lines. Having moved it, one has looked at that take's lines.
  const placed = (kind, where, name, to, size) => (s) => WaveParts.looked(PARTS[kind].change(s, where, (clip, withClip) => withClip(WavePoints.setPlace(clip, name, to, size))), where);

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
    const seen = (name) => !name.startsWith('loop') || (PARTS[kind].clip().loop.on && !isWhole());

    // A press takes the nearest line: in the lower half the nearest of the loop's, when there are any. One that is
    // further away goes to the pointer.
    draggable(box, (ev, where) => {
      const sound = soundOfPart(kind);
      if (!sound || !sound.doc) return null;
      const size = sound.doc.chs[0].length, { left, top } = box.getBoundingClientRect(), now = places();
      const shown = names.filter(seen), loops = shown.filter((name) => name.startsWith('loop'));
      const here = ev.clientY - top > height / 2 && loops.length ? loops : shown.filter((name) => !loops.includes(name));
      const pressed = ev.clientX - left, line = WavePoints.taken(here.map((name) => [name, (now[name] / size) * width]), pressed, width, NEAR);
      const go = () => tryChange(label(line.name), placed(kind, where, line.name, Math.round((Math.min(width, Math.max(0, line.x)) / width) * size), size));
      if (line.x === pressed) go();
      return (dx) => {
        line.x += dx;
        go();
      };
    });
    svg.append(shape('title'));
    svg.lastChild.textContent = 'Click to move the nearest line here' + (names.includes('loopStart') ? ': Start and End in the upper half, and those of the loop in the lower' : '');

    const lines = new Map(names.map((name) => {
      const [called, does] = LINES[name], line = make('div', 'line ' + name, { id: kind + '-' + name, tabIndex: 0 });
      line.append(make('span', '', { textContent: called }));
      line.setAttribute('role', 'slider');
      line.addEventListener('keydown', (ev) => {
        const way = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -20, PageUp: 20, Home: -Infinity, End: Infinity }[ev.key], sound = soundOfPart(kind);
        if (!way || ev.ctrlKey || ev.altKey || !sound || !sound.doc) return;
        ev.preventDefault();
        ev.stopPropagation();
        const size = sound.doc.chs[0].length, step = ev.shiftKey ? 1 : Math.max(1, Math.round(size / width));
        tryChange(label(name), placed(kind, chosen(), name, Math.max(0, Math.min(size, places()[name] + way * step)), size));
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
      for (const [name, { line }] of lines) line.hidden = !doc || !seen(name);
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
        attr(line, 'aria-label', LINES[name][0] + ' of ' + (kind === 'pad' ? pad().name : sound.name));
        attr(line, 'aria-valuemin', '0');
        attr(line, 'aria-valuemax', String(size));
        attr(line, 'aria-valuenow', String(now[name]));
        attr(line, 'aria-valuetext', text);
        titled(line, `${does}: ${text}. Drag it, click near it, or use the arrows (with Shift one sample at a time)`);
      }
    });
    return box;
  }

  // When an edit has taken away what one of its lines was at.
  function movedNote(kind) {
    // It is there for the take that is shown, and says which takes (UX review 2026-12-08, L2: "its lines" was every take's). Looks
    // right is for that take; another one that is marked is shown then.
    // Looks right is an icon, so that the note stays in a sampler's card (UX review 2026-12-08, L7; John chose it, 2026-12-08).
    const said = make('span', '');
    const note = row('setting moved', make('span', 'ic ic-info'), said);
    const seen = button(kind + '-seen', 'check', 'Looks right', 'Looks right: you have looked at the lines that an edit of the sound moved in this take, and they are right', () => {
      const where = chosen();
      if (!changeSong('Looks right', (s) => WaveParts.looked(s, where))) return;
      const [next] = marked();
      if (next === undefined) return;
      visit({ take: next });
      setStatus(`An edit moved the lines of take ${next + 1} too: listen, and look at them`);
    });
    seen.className = 'ic-only ic-check';
    note.append(seen);
    onShow(() => {
      note.hidden = !PARTS[kind].clip() || !shownMarked();
      if (note.hidden) return;
      // One line, what to do in its hover text: two lines went below a sampler's card (L7), and with many takes it is cut (styles.css).
      const words = 'An edit moved ' + WaveParts.movedWords(PARTS[kind].part(), marked()) + '.';
      write(said, words);
      titled(said, words + ' Listen, and look at them. Looks right when they are right');
    });
    return note;
  }

  // Where else the sound is used, and a copy of it for this one alone.
  function usedBy(kind) {
    const text = make('b', ''), said = make('span', 'used-by'), copy = button(kind + '-copy', 'copy', 'Duplicate', 'Make a copy of the sound for this one alone, to change on its own', () => {
      const sound = soundOfPart(kind), where = chosen();
      if (!sound || !sound.doc || state.busy) return;
      try {
        // The channels are never changed in place (dsp.js), so the copy can share them. It is the song's, as the sound it is a copy
        // of: no tab until Edit sound, and gone when nothing plays it (sounds.js; code review 2026-12-06-6, finding 4).
        const made = App.setDoc(sound.doc.chs, sound.doc.sr, sound.name, { source: sound.source, show: false, tab: false });
        state.work.brought.set(made.id, { sound: made, doc: made.doc });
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
    onShow(() => { all.hidden = !!PARTS[kind].clip() && shownMarked(); }); // the note is there instead
    return all;
  }

  // What a drum has when its source is a recorded sound: one in each of its layers.
  const soundSource = (kind, width, height) => row('', layerParts('pad'), picker(kind), wave(kind, width, height, ['start', 'end']), row('setting', tick('clip', 'clip.reverse'), usedBy(kind)), movedNote(kind));

  // ---------- a sampler ----------

  // The chosen layer's sounds (parts.js): those that Sound shows and changes.
  const zones = () => WaveParts.zonesIn(track(), at().layer);
  const keysOf = ({ low, high }) => WaveLanes.nameOf(low) + ' to ' + WaveLanes.nameOf(high);

  // The layers by strength of a sampler, or of the chosen drum (parts.js): a note plays the first one that goes up to its strength.
  const layers = () => WaveParts.layersAt(track(), chosen().pad);
  const { strengthsOf } = WaveParts;
  // What they are called: a sampler's have sounds that notes play, and a drum's one sound each, that hits play.
  const WORDS = {
    zone: { owner: 'sampler', note: 'note', notes: 'notes', sounds: 'sounds', are: 'are', them: 'its sounds' },
    pad: { owner: 'drum', note: 'hit', notes: 'hits', sounds: 'sound', are: 'is', them: 'its sound' },
  };
  // A list that rolls sideways with the wheel too.
  const rolled = (list) => list.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    list.scrollLeft += ev.deltaX || ev.deltaY;
  }, { passive: false });
  // Which ends of a list that rolls have more beyond them, for the faded edge that shows it (styles.css, .layers).
  function edges(list) {
    const { scrollLeft, scrollWidth, clientWidth } = list;
    list.classList.toggle('more-left', scrollLeft > 1);
    list.classList.toggle('more-right', scrollLeft + clientWidth < scrollWidth - 1);
  }

  // The sounds of the song that a change took away with it: those that came with an instrument or a preset, and that nothing else
  // plays (Wave's sounds.js). Gives how many, after `change()` has made the change and given whether it did.
  function goneWith(change) {
    const had = state.work.sounds.map(({ id }) => id);
    if (!change()) return null;
    return had.filter((id) => !soundById(id)).length;
  }
  const backSaid = (gone) => (gone === 1 ? 'Undo brings it back (Ctrl+Z)' : 'Undo brings them back (Ctrl+Z)');

  // A button for each layer, the strongest a note in the chosen one can be, and what adds and deletes one: of a sampler, or of a drum
  // (`kind` as in PARTS). Only one of them is on the page at a time (cards.js), so they have the same ids.
  function layerParts(kind = 'zone') {
    const { owner, note, notes, sounds, are, them } = WORDS[kind], Notes = notes[0].toUpperCase() + notes.slice(1);
    const list = make('div', 'layers', { title: `The ${owner}'s layers: a soft ${note} and a hard one can play different sounds. Click one to show ${them}` });
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', `The ${owner}'s layers`);
    arrows(list, '.layer');
    rolled(list);
    list.addEventListener('scroll', () => edges(list), { passive: true });
    new ResizeObserver(() => edges(list)).observe(list); // also when it is shown, after a calculated drum or another track (M1)
    // A layer's name, and after it an icon when it cannot be heard (all or some of it), and one when an edit moved its lines: the
    // info icon of the note on the card (UX review 2026-12-07-4, L1 and L2; John chose icons in docs/mockups/wave-layer-marks.html).
    const mark = (icon) => {
      const one = make('span', 'ic ic-' + icon + ' mark', {});
      one.setAttribute('role', 'img');
      return one;
    };
    const make1 = (id) => {
      const one = make('button', 'layer', { type: 'button' });
      // The name, which can be cut with "..." where there is no room for it and the marks (UX review 2026-12-08, M4: a mark was cut).
      one.append(make('span', 'name'), mark('speaker-slash'), mark('info'));
      one.addEventListener('click', () => visit({ layer: id }));
      return one;
    };
    const pressed = () => list.querySelector('.layer[aria-pressed="true"]');
    // Up to lists only what the layer can go up to (UX review 2026-12-07-3, L3), and its arrows are one undo step (L1).
    const top = make('select', 'strength', { id: 'layer-to' });
    top.append(...Array.from({ length: 100 }, (_, i) => new Option(i + 1 + ' %', String(i + 1))));
    const label = make('label', '', {});
    label.append('Up to ', top);
    top.addEventListener('change', () => {
      const where = chosen();
      tryChange('Layer strength', (s) => WaveParts.setLayerEdge(s, where, 'high', Number(top.value) / 100));
      App.keepSoon();
      setStatus(WaveParts.edgeSaid(layers(), where.layer, notes));
      App.showCompose();
    });
    // Their icons are a stack with a plus and a minus, so that they are not read as the sounds' plus and bin below them (UX review
    // 2026-12-07-3, L6; John: "Hämta dem").
    const add = make('button', 'ic-only ic-stack-plus', { id: 'layer-add', type: 'button', textContent: 'Add layer', title: `Split the chosen layer in two by strength. The new one is for the stronger ${notes}, and starts with the same ${sounds}` });
    add.addEventListener('click', () => {
      const where = chosen(), change = {};
      if (changeSong('Add layer', (s) => {
        const made = WaveParts.addLayer(s, where);
        change.layer = made.layer;
        return made.song;
      }, change)) setStatus(`Added a layer for ${notes} from ${strengthsOf(layers(), change.layer)} strength. Choose ${them}`);
    });
    const remove = make('button', 'ic-only ic-stack-minus', { id: 'layer-remove', type: 'button', textContent: 'Delete layer' });
    remove.addEventListener('click', () => {
      const where = chosen(), all = layers(), change = {};
      const name = WaveParts.isNamed(all) ? WaveParts.layerName(all, where.layer) : 'the layer from ' + strengthsOf(all, where.layer);
      const gone = goneWith(() => changeSong('Delete layer', (s) => {
        const made = WaveParts.removeLayer(s, where);
        change.layer = made.layer;
        return made.song;
      }, change));
      if (gone === null) return;
      // The recordings that came with an instrument go with it, when nothing else plays them (M2: it said they stayed).
      setStatus(gone ? `Deleted ${name}, and the ${gone === 1 ? 'recording' : gone + ' recordings'} in it that nothing else played. ${backSaid(gone)}`
        : `Deleted ${name}. The layer ${where.layer ? 'below' : 'above'} plays its strengths now, and ${them} ${are} still in the project`);
      // The keyboard goes to the chosen layer when the button has turned itself off (L4).
      if (App.usedMouse()) return;
      App.showNow();
      if (remove.disabled) App.giveFocus(pressed());
    });
    onShow(() => {
      const all = layers(), now = at().layer;
      if (!all[now]) return; // not a sampler, or no drum
      const hadKeys = list.contains(document.activeElement); // (before a button that had them is taken away)
      const marks = WaveParts.layerMarks(track(), chosen().pad, state.work.sounds); // (of the same layers as layers())
      App.showItems(list, all.map((layer, id) => ({ id, layer })), make1, (one, { id }) => {
        const name = WaveParts.layerName(all, id), [called, silent, moved] = one.childNodes, { off, of, moved: edited } = marks[id];
        if (called.textContent !== name) called.textContent = name;
        press(one, id === now);
        one.classList.toggle('chosen', id === now);
        const who = all.length < 2 ? `Every ${note}` : (WaveParts.isNamed(all) ? name + ': ' + notes : Notes) + ' from ' + strengthsOf(all, id) + ' strength';
        const plays = all.length < 2 ? `plays ${kind === 'pad' ? 'this sound' : 'these sounds'}, as soft or as hard as it is` : 'play ' + them;
        silent.hidden = !off && of > 0;
        attr(silent, 'aria-label', off === of ? 'No sound' : 'Missing sounds');
        moved.hidden = !edited;
        attr(moved, 'aria-label', 'Lines moved');
        titled(one, who + ' ' + (off === of ? (all.length < 2 ? 'plays' : 'play') + ' nothing, because the layer has no sound' : plays)
          + (off && off < of ? (kind === 'pad' ? `. ${off} of its ${of} takes ${off === 1 ? 'has' : 'have'} no sound, so it is silent now and then` : `. ${off} of ${them} ${off === 1 ? 'is' : 'are'} missing`) : '')
          + (edited ? (kind === 'pad' ? '. An edit moved ' + WaveParts.movedWords(all[id].clip, WaveParts.movedTakes(all[id], all[id].clip)) : '. An edit moved the lines of a sound in it') + ': look at them' : ''));
      });
      // After an undo that changed the row, the keyboard is on the chosen layer again, not on the one it was on (L4).
      const one = pressed();
      if (hadKeys && document.activeElement !== one) one.focus({ preventScroll: true });
      list.classList.toggle('many', !WaveParts.isNamed(all)); // three at a time (styles.css)
      reveal(list, [at().track, chosen().pad, now, all.length].join());
      edges(list);
      const tops = WaveParts.topsFor(all, now);
      for (const option of top.options) option.disabled = !tops || Number(option.value) < tops[0] || Number(option.value) > tops[1];
      top.value = String(WaveParts.percent(all[now].to));
      top.disabled = !tops || state.busy;
      // What they do here, and why one is off (L5).
      titled(label, !tops ? (all.length < 2 ? 'The one layer goes up to 100 %. Add layer splits it by strength' : 'The hardest layer always goes up to 100 %. Choose the layer below to change where this one starts')
        : `The strongest a ${note} can be and still play this layer. A stronger ${note} plays the layer above`);
      titled(remove, all.length < 2 ? `A ${owner} has at least one layer` : 'Delete the chosen layer. The layer ' + (now ? 'below' : 'above') + ' takes its strengths');
      add.disabled = state.busy;
      remove.disabled = all.length < 2 || state.busy;
    });
    return row('setting layer-row', list, label, add, remove);
  }

  // The sampler's sounds, each a button that says its keys, and what adds and removes one.
  function zoneParts() {
    const list = make('div', 'zones', { title: 'The sampler\'s sounds, each over its own keys. Click one to change it' });
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'The sampler\'s sounds');
    arrows(list, '.zone');
    const add = App.pickButton('ic-text ic-plus', { id: 'zone-add', textContent: 'Add sound', title: 'Add another sound, which plays higher keys than the chosen one. Then choose its root' }, {
      where: chosen,
      items: () => [...state.work.sounds.map(({ id, name }) => ({ value: String(id), name })), { value: OPEN, name: 'Open a file...', does: 'Open a sound file, which is added to the project\'s sounds too' }],
      async use(value, where) {
        const sound = value === OPEN ? await App.openSound('Choose a sound') : soundById(Number(value));
        let made = null;
        if (sound && changeSong('Add sound', (s) => (made = WaveParts.addZone(s, where, sound.id)).song)) {
          visit({ zone: made.place });
          setStatus('Added ' + sound.name + ', over ' + keysOf(zones()[made.place]));
        }
      },
    });
    const remove = make('button', 'ic-only ic-trash', { id: 'zone-remove', type: 'button', textContent: 'Remove from the sampler', title: 'Take the chosen sound out of the sampler' });
    remove.addEventListener('click', () => {
      const where = chosen(), sound = soundOfPart('zone'), name = sound ? sound.name : 'it';
      const gone = goneWith(() => changeSong('Remove sound', (s) => WaveParts.removeZone(s, where)));
      if (gone === null) return;
      // A recording that came with an instrument goes with it, when nothing else plays it (UX review 2026-12-07-3, M2).
      setStatus(gone ? `Took ${name} out of the sampler, and out of the project, as nothing else played it. ${backSaid(gone)}` : `Took ${name} out of the sampler. The sound is still in the project`);
      // The keyboard goes to the sound list when the last one is gone and the button has turned itself off (L4).
      if (App.usedMouse()) return;
      App.showNow();
      if (remove.disabled) App.giveFocus(list.querySelector('.zone[aria-pressed="true"]'), document.getElementById('zone-sound'));
    });
    rolled(list);
    const make1 = (id) => {
      const one = make('button', 'zone', { type: 'button' });
      one.append(make('span', ''), make('small', ''));
      one.addEventListener('click', () => visit({ zone: id }));
      return one;
    };
    onShow(() => {
      App.showItems(list, zones().map((zone, id) => ({ id, zone })), make1, (one, { id, zone }) => {
        const sound = soundById(zone.sound), name = sound ? sound.name : 'No sound', takes = EngineSampler.takesIn(zone), more = takes > 1 ? ', ' + takes + ' takes' : '';
        cutName(one.children[0], name);
        write(one.children[1], keysOf(zone) + more);
        press(one, id === at().zone);
        one.classList.toggle('chosen', id === at().zone);
        const edited = WaveParts.movedTakes(zone, zone);
        titled(one, name + ', over ' + keysOf(zone) + more + (edited.length ? '. An edit moved ' + WaveParts.movedWords(zone, edited) + ': look at them' : ''));
        one.classList.toggle('moved', edited.length > 0);
      });
      reveal(list, [at().track, at().layer, at().zone, zones().length].join());
      remove.disabled = !zones().length || state.busy;
      add.disabled = !zones().length || state.busy;
    });
    return { list, add, remove };
  }

  // A list of all the keys there are. `set` gives { song, place }: where the sound is then.
  function keyList(id, name, title, value, set) {
    const label = make('label', '', { title }), list = make('select', 'key', { id });
    list.append(...Array.from({ length: 128 }, (_, key) => new Option(WaveLanes.nameOf(key), String(key))));
    list.addEventListener('change', () => {
      const where = chosen(), key = Number(list.value);
      let place = where.zone;
      if (changeSong(name, (s) => {
        const made = set(s, where, key);
        place = made.place;
        return made.song;
      })) visit({ zone: place });
      const now = value(zones()[place]);
      if (now !== key) setStatus(`${name} cannot be ${WaveLanes.nameOf(key)}: every sound keeps at least one key, so it is ${WaveLanes.nameOf(now)}`);
      App.showCompose();
    });
    label.append(name + ' ', list);
    onShow(() => {
      list.disabled = !zones().length;
      list.value = zones().length ? String(value(zones()[at().zone])) : ''; // with no sound it names no key (UX review 2026-12-06, L9: it said C-1)
    });
    return label;
  }

  // How long the end of the loop takes to turn into its start: in seconds here, and in the sound's samples in the song. Of the chosen
  // take, as its loop is.
  const rateOf = (zone) => { const sound = soundById(zone.sound); return sound && sound.doc ? sound.doc.sr : 44100; };
  const FADE = {
    id: 'zone-fade', name: 'Crossfade', knob: 'fade', where: chosen, does: 'Blends the end of the loop into what comes before its start, so that the seam is not heard',
    called: () => 'Crossfade, Source of ' + track().name,
    now: () => { const take = PARTS.zone.clip(); return take ? take.loop.fade / rateOf(take) : undefined; }, // (undefined: none to show)
    usual: () => 0,
    isOff: () => !PARTS.zone.clip().loop.on || isWhole(),
    put: (change, where, seconds) => change('Crossfade', (s) => {
      const zone = WaveParts.zonesIn(WaveSong.trackOf(s, where.track), where.layer)[where.zone], take = zone && EngineSampler.takeOf(zone, where.take);
      const fade = take && Math.round(seconds * rateOf(take));
      return !take || take.loop.fade === fade ? s : PARTS.zone.change(s, where, (clip, withClip) => withClip({ ...clip, loop: { ...clip.loop, fade } }));
    }),
  };

  function samplerSource() {
    const edge = (side) => (s, where, key) => ({ song: WaveParts.setEdge(s, where, side, key), place: where.zone });
    const { list, add, remove } = zoneParts();
    const settings = row('',
      row('setting', tick('zone', 'loop.on', { why: () => (isWhole() ? 'Not used with Play to the end' : '') }), tick('zone', 'reverse'), make('span', 'spacer'), add, remove),
      row('setting', keyList('zone-root', 'Root', 'The key that plays the sound as it is. Until you set From or to, each key plays the sound with the nearest root', (zone) => zone.root, (s, where, root) => WaveParts.setRoot(s, where, root)),
        keyList('zone-low', 'From', 'The lowest key that plays this sound. The sound beside it follows', (zone) => zone.low, edge('low')),
        keyList('zone-high', 'to', 'The highest key that plays this sound. The sound beside it follows', (zone) => zone.high, edge('high'))),
      row('halves', sliderOf(FADE), slider('zone', 'level'), slider('zone', 'tune')));
    onShow(() => { settings.inert = !zones().length; settings.classList.toggle('off', !zones().length); });
    // (The wave is as tall as there is room for at the smallest the window is, with everything else in the card.)
    return [layerParts(), list, picker('zone'), wave('zone', 416, 51, ['loopStart', 'loopEnd', 'start', 'end']), settings, usedBy('zone'), movedNote('zone')];
  }

  Object.assign(App, { soundSource, samplerSource, soundById });
})();
