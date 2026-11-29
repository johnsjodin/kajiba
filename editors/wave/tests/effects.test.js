'use strict';
// The strips and their effects: the table (effects.js) against the engine, and every change to them.
const test = require('node:test');
const assert = require('node:assert/strict');
const Effects = require('../src/effects.js');
const Song = require('../src/song.js');
const Auto = require('../src/automation.js');
const Knobs = require('../src/knobs.js');
const { scaleOf } = require('../src/engine/automation.js');
const { MOST, RANGES, soundOf } = require('../src/engine/song.js');
const { DEFAULTS } = require('../src/engine/effects.js');
const fs = require('node:fs');
const path = require('node:path');

const STRIPS = [1, 'reverb', 'delay', 'master'];
const types = (song, strip) => Effects.effectsOf(song, strip).map(({ type }) => type);

test('the table has every effect and every setting the engine has, with all of its range', () => {
  assert.deepEqual(Object.keys(Effects.EFFECTS).sort(), Object.keys(DEFAULTS).sort());
  for (const [type, { name, icon, does, controls, choices = {}, switches = {}, said, beside = {} }] of Object.entries(Effects.EFFECTS)) {
    assert.ok(name && does.length > 10 && !does.endsWith('.'), type);
    assert.ok(fs.existsSync(path.join(__dirname, '..', '..', '..', 'shared', 'icons', icon + '.svg')), icon);
    assert.deepEqual([...Object.keys(controls), ...Object.keys(choices), ...Object.keys(switches)].sort(), Object.keys(DEFAULTS[type]).sort(), type);
    const usual = Effects.usual(type);
    assert.deepEqual(usual, DEFAULTS[type], type);
    for (const [id, [called, knob, what]] of Object.entries(controls)) {
      assert.ok(called && what.length > 8 && !what.endsWith('.'), type + ' ' + id);
      assert.deepEqual(Knobs.KNOBS[knob].range, RANGES[type][id], `${type} ${id}`);
      assert.equal(Knobs.KNOBS[knob].curve, scaleOf(id), `${type} ${id}: an automation curve goes as the knob does`);
    }
    for (const [id, [, options]] of Object.entries(choices)) assert.deepEqual(Object.keys(options).sort(), [...RANGES[type][id]].sort());
    for (const id of Object.keys(switches)) assert.equal(typeof usual[id], 'boolean');
    assert.equal(new Set(Object.values(controls).map(([called]) => called)).size, Object.keys(controls).length, type + ': no two are called the same');
    for (const id of said) assert.ok(controls[id], id);
    for (const [id, [other]] of Object.entries(beside)) assert.ok(controls[id] && switches[other]);
    assert.match(Effects.saidOf(type, usual), /^[A-Z][\w- ]+ [-+\d]/);
  }
  assert.deepEqual([Effects.saidOf('chorus', Effects.usual('chorus')), Effects.saidOf('compressor', Effects.usual('compressor'))], ['Mix 40 %, Rate 0.8 Hz', 'Threshold -18 dB, Ratio 4:1']);
  assert.deepEqual([Effects.shown('delay', { sync: true }), Effects.shown('delay', { sync: false }), Effects.shown('drive', {})],
    [['beats', 'feedback', 'tone', 'mix'], ['seconds', 'feedback', 'tone', 'mix'], ['drive', 'mix']]);
});

test('the help explains every effect, and everything there is to turn in it', () => {
  const help = fs.readFileSync(path.join(__dirname, '..', 'help.html'), 'utf8').replace(/\r\n/g, '\n');
  const section = help.slice(help.indexOf('<h3 id="ref-effects">'), help.indexOf('<h3 id="ref-render">'));
  for (const { name, controls, choices = {}, switches = {} } of Object.values(Effects.EFFECTS)) {
    const at = section.indexOf('<dt>' + name + '</dt>'), part = section.slice(at, section.indexOf('<dt', at + 5));
    assert.ok(at > 0, name);
    const names = [...Object.values(controls), ...Object.values(switches)].map(([called]) => called).concat(...Object.values(choices).map(([, options]) => Object.values(options).map(([called]) => called)));
    for (const called of names) assert.ok(part.includes('<span class="ui">' + called + '</span>'), name + ': ' + called);
  }
});

test('on a return a room and echoes are all that is heard, and elsewhere they are mixed in', () => {
  const mixOf = (strip, type) => { const { song, id } = Effects.add(Song.blank(1), strip, type); return Effects.effectsOf(song, strip).find((one) => one.id === id).settings.mix; };
  for (const type of ['reverb', 'delay']) {
    for (const strip of ['reverb', 'delay']) assert.equal(mixOf(strip, type), 1, strip + ' ' + type);
    for (const strip of [1, 'master']) assert.ok(mixOf(strip, type) < 0.5, strip + ' ' + type);
    assert.ok(Effects.usual(type).mix < 0.5 && Effects.usual(type, 1).mix < 0.5 && Effects.usual(type, 'reverb').mix === 1);
  }
  assert.equal(mixOf('reverb', 'drive'), Effects.usual('drive').mix);
});

test('every strip has a place in the song, and what is not there has none', () => {
  const { song, id } = Song.addTrack(Song.blank(1), 'drums');
  assert.deepEqual(Effects.stripsOf(song).map(({ strip, name }) => [strip, name]), [[1, 'Synth'], [id, 'Drums'], ['reverb', 'Reverb'], ['delay', 'Delay'], ['master', 'Master']]);
  for (const { strip } of Effects.stripsOf(song)) assert.equal(Knobs.get(song, Effects.wayOfStrip(song, strip)), Effects.stripOf(song, strip));
  for (const strange of [99, null, undefined, 'constructor', '__proto__', 'toString']) assert.deepEqual([Effects.wayOfStrip(song, strange), Effects.stripOf(song, strange), Effects.effectsOf(song, strange)], [null, null, []], String(strange));
  const reverb = song.returns.reverb.effects[0];
  assert.equal(Knobs.get(song, Effects.wayOfEffect(song, 'reverb', reverb.id)), reverb.settings);
  assert.deepEqual([Effects.typeOf(song, 'reverb', reverb.id), Effects.typeOf(song, 'delay', reverb.id), Effects.wayOfEffect(song, 1, reverb.id)], ['reverb', null, null]);
  assert.deepEqual([Effects.wayOfEffect(song, 'master', 'limiter'), Effects.wayOfEffect(song, 1, 'limiter'), Effects.typeOf(song, 'master', 'limiter'), Effects.typeOf(song, 1, 'limiter')], [['master', 'limiter'], null, 'limiter', null]);
  assert.equal(Knobs.get(song, [...Effects.wayOfEffect(song, 'master', 'limiter'), 'ceiling']), -1);
});

test('effects are added last, moved, turned on and off, and removed, in every strip', () => {
  for (const strip of STRIPS) {
    let song = Song.blank(1);
    const before = types(song, strip), ids = [];
    for (const type of ['eq', 'drive', 'filter']) {
      const made = Effects.add(song, strip, type);
      song = made.song;
      ids.push(made.id);
    }
    assert.deepEqual(types(song, strip), [...before, 'eq', 'drive', 'filter']);
    assert.deepEqual(Song.read(JSON.parse(JSON.stringify(song))), song, 'it can be saved and opened');
    for (const other of STRIPS) if (other !== strip) assert.equal(Effects.effectsOf(song, other), Effects.effectsOf(song, other));
    const moved = Effects.move(song, strip, ids[2], 0);
    assert.deepEqual(types(moved, strip), ['filter', ...before, 'eq', 'drive']);
    assert.deepEqual(types(Effects.move(song, strip, ids[0], 99), strip), [...before, 'drive', 'filter', 'eq']);
    assert.equal(Effects.effectsOf(Effects.move(song, strip, 9999, 0), strip).length, before.length + 3);
    const off = Effects.setOn(song, strip, ids[1], false);
    assert.deepEqual(Effects.effectsOf(off, strip).map(({ on }) => on), [...before.map(() => true), true, false, true]);
    assert.deepEqual(types(Effects.remove(song, strip, ids[1]), strip), [...before, 'eq', 'filter']);
    assert.equal(new Set([...ids, ...Song.blank(1).returns.reverb.effects.map(({ id }) => id)]).size, 4, 'an id is never used again');
  }
  assert.throws(() => Effects.add(Song.blank(1), 1, 'limiter'), /no such effect/);
  assert.throws(() => Effects.add(Song.blank(1), 1, 'constructor'), /no such effect/);
  assert.equal(Effects.setOn(Song.blank(1), 'master', 'limiter', false).master.limiter.on, false);
  const song = Song.blank(1);
  assert.equal(Effects.setOn(song, 1, 'limiter', false), song);
});

test('there can be so many effects, in a strip and in all, as the engine allows', () => {
  let song = Song.blank(1);
  for (let i = 0; i < MOST.effects; i++) song = Effects.add(song, 1, 'eq').song;
  assert.throws(() => Effects.add(song, 1, 'eq'), /8 effects after each other/);
  while (Effects.countOf(song) < MOST.allEffects) {
    const free = Effects.stripsOf(song).find(({ strip }) => Effects.effectsOf(song, strip).length < MOST.effects);
    song = free ? Effects.add(song, free.strip, 'filter').song : Song.addTrack(song, 'synth').song;
  }
  song = Song.addTrack(song, 'synth').song;
  assert.throws(() => Effects.add(song, song.tracks[song.tracks.length - 1].id, 'eq'), /96 effects in all/);
  assert.ok(soundOf(song));
  assert.deepEqual(Song.read(JSON.parse(JSON.stringify(song))), song);
  // A preset's effects take the place of the track's own.
  const some = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, type: 'eq', on: true, settings: Effects.usual('eq') }));
  assert.equal(Effects.taken(song, 1, some(MOST.effects)).effects.length, MOST.effects);
  assert.throws(() => Effects.taken(song, song.tracks[song.tracks.length - 1].id, some(1)), /96/);
  assert.throws(() => Effects.taken(Song.blank(1), 1, some(MOST.effects + 1)), /8 effects/);
  const { song: next, effects } = Effects.taken(Song.blank(1), 1, some(2));
  assert.deepEqual([effects.map(({ id }) => id), next.nextId], [[5, 6], 7]);
  const none = Song.blank(1);
  assert.equal(Effects.taken(none, 1, []).song, none);
  // One of the same kind in the same place keeps its id.
  const had = Effects.add(Effects.add(Song.blank(1), 1, 'drive').song, 1, 'eq'), ids = Effects.effectsOf(had.song, 1).map(({ id }) => id);
  const mixed = Effects.taken(had.song, 1, some(3));
  assert.deepEqual([mixed.effects.map(({ id }) => id), mixed.song.nextId], [[had.song.nextId, ids[1], had.song.nextId + 1], had.song.nextId + 2]);
  assert.equal(Effects.taken(had.song, 1, Effects.effectsOf(had.song, 1)).song, had.song);
});

test('an effect\'s curves stay with it when it is moved or turned off, and go when it is removed', () => {
  const made = Effects.add(Effects.add(Song.blank(1), 1, 'eq').song, 1, 'filter'), [eq] = Effects.effectsOf(made.song, 1);
  const song = Auto.setPoints(made.song, 2, 1, 'effects.' + eq.id + '.mid', [{ tick: 0, value: 3 }]);
  for (const kept of [Effects.move(song, 1, eq.id, 1), Effects.setOn(song, 1, eq.id, false), Effects.remove(song, 1, made.id)]) assert.deepEqual(Auto.idsOf(kept, 1), ['effects.' + eq.id + '.mid']);
  assert.deepEqual(Auto.idsOf(Effects.remove(song, 1, eq.id), 1), []);
});
