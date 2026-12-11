'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Session = require('../shared/session.js');

test('the start page opens an editor with the project in the address', () => {
  assert.equal(Session.editorUrl('cut'), '../editors/cut/index.html');
  assert.equal(Session.editorUrl('bloom', 'Ada skrattar'), '../editors/bloom/index.html?project=Ada%20skrattar');
  assert.equal(Session.editorUrl('wave', 'a&b=c?#'), '../editors/wave/index.html?project=a%26b%3Dc%3F%23');
  assert.throws(() => Session.editorUrl('photoshop', 'x'), /No editor called photoshop/);
});

test('a project.json is read from its text, and one that cannot be read is said', () => {
  assert.equal(Session.parsed(null, 'Ada'), null);
  assert.deepEqual(Session.parsed('{"a":[1]}', 'Ada'), { a: [1] });
  assert.throws(() => Session.parsed('{not json', 'Ada'), /^Error: project\.json in Ada cannot be read: /);
});

test('asksBeforeReplace: only a project that has this editor part, and not the current one', () => {
  const listed = [
    { name: 'Ada laughing', editors: ['cut', 'bloom'] },
    { name: 'Ada blinks', editors: ['bloom'] },
    { name: 'Empty', editors: [] },
  ];
  assert.equal(Session.asksBeforeReplace('cut', 'Ada laughing', null, listed), true);
  assert.equal(Session.asksBeforeReplace('cut', 'Ada laughing', 'Ada blinks', listed), true);
  assert.equal(Session.asksBeforeReplace('cut', 'Ada laughing', 'Ada laughing', listed), false, 'saving where it already goes');
  assert.equal(Session.asksBeforeReplace('cut', 'Ada blinks', null, listed), false, 'only Bloom has something there');
  assert.equal(Session.asksBeforeReplace('bloom', 'Ada blinks', null, listed), true);
  assert.equal(Session.asksBeforeReplace('wave', 'Ada laughing', null, listed), false);
  assert.equal(Session.asksBeforeReplace('cut', 'Empty', 'Ada laughing', listed), false);
  assert.equal(Session.asksBeforeReplace('cut', 'New one', null, listed), false, 'a project made in the box');
  assert.equal(Session.asksBeforeReplace('cut', null, null, listed), false);
  assert.equal(Session.asksBeforeReplace('cut', 'Ada laughing', null, undefined), false);
});

test('an editor reads the project from its address', () => {
  assert.equal(Session.projectFrom('?project=Ada%20skrattar'), 'Ada skrattar');
  assert.equal(Session.projectFrom('?project=a%26b%3Dc%3F%23'), 'a&b=c?#');
  assert.equal(Session.projectFrom('?other=1&project=%C3%85sa'), 'Åsa');
  for (const none of ['', '?', '?project=', '?project=%20%20', null, undefined, '?projekt=x']) assert.equal(Session.projectFrom(none), null, String(none));
  const name = 'Ada skrattar';
  assert.equal(Session.projectFrom('?' + Session.editorUrl('cut', name).split('?')[1]), name, 'there and back');
});

test('wayBack and projectAfter: undo and redo across Open project bring the project back, other steps leave it', () => {
  const plain = { clips: ['x'], pos: 0, crop: null };
  const opened = { clips: ['old'], pos: 3, crop: null, crosses: true, project: 'Ada blinks' }; // kept by Open project
  // An ordinary step: the project stays.
  assert.strictEqual(Session.wayBack(plain, { clips: [] }, 'Ada laughing'), plain);
  assert.strictEqual(Session.projectAfter({ clips: [] }, 'Ada laughing'), 'Ada laughing');
  // Undo to the step before Open project: its project comes back, and the way back remembers the opened one.
  const back = Session.wayBack(plain, opened, 'Ada laughing');
  assert.deepStrictEqual(back, { clips: ['x'], pos: 0, crop: null, crosses: true, project: 'Ada laughing' });
  assert.strictEqual(Session.projectAfter(opened, 'Ada laughing'), 'Ada blinks');
  // Redo: the opened project again.
  assert.strictEqual(Session.projectAfter(back, 'Ada blinks'), 'Ada laughing');
  // No project before the opening: none after the undo.
  assert.strictEqual(Session.projectAfter({ ...opened, project: null }, 'Ada laughing'), null);
  assert.deepStrictEqual(Session.wayBack(plain, opened, null).project, null);
});

test('crossing: a state Open project made goes back to the earlier project on undo, and on to the opened one on redo', () => {
  const opened = { label: 'Open project Two', crossing: Session.crossing('One', 'Two') };
  assert.deepStrictEqual(opened.crossing, { from: 'One', to: 'Two' });
  assert.equal(Session.projectUndone(opened, 'Two'), 'One');
  assert.equal(Session.projectRedone(opened, 'One'), 'Two');
  assert.equal(Session.projectUndone({ ...opened, crossing: Session.crossing(undefined, 'Two') }, 'Two'), null, 'no project before it');
  const plain = { label: 'Brush' };
  assert.equal(Session.projectUndone(plain, 'Two'), 'Two', 'any other step leaves the project');
  assert.equal(Session.projectRedone(plain, 'Two'), 'Two');
  assert.equal(Session.projectRedone(plain, undefined), null);
});

test('a file that is another editor\'s is named, with the editor to open it in', () => {
  assert.equal(Session.editorFor('tone.WAV'), 'wave');
  assert.equal(Session.editorFor('C:\\forge\\00042.png'), 'bloom');
  assert.equal(Session.editorFor('clip.webm'), 'cut');
  for (const none of ['notes.txt', 'project.json', 'noext', 'dir.png\\x', '', null]) assert.equal(Session.editorFor(none), null, String(none));
  assert.equal(Session.elsewhere('tone.wav', 'cut'), 'it is a sound: open it in Wave');
  assert.equal(Session.elsewhere('face.png', 'cut'), 'it is a picture: open it in Bloom');
  assert.equal(Session.elsewhere('face.png', 'wave'), 'it is a picture: open it in Bloom');
  assert.equal(Session.elsewhere('clip.mp4', 'bloom'), 'it is a video: open it in Cut');
  assert.equal(Session.elsewhere('tone.mp3', 'bloom'), 'it is a sound: open it in Wave');
  assert.equal(Session.elsewhere('clip.mp4', 'wave'), null, 'Wave takes the sound out of a video');
  assert.equal(Session.elsewhere('clip.mp4', 'cut'), null);
  assert.equal(Session.elsewhere('notavideo.txt', 'cut'), null, 'not known: the editor tries it and says what it found');
});

test('projectLabel: the name in the header, and the whole name in its hover text', () => {
  assert.deepEqual(Session.projectLabel('Ada laughing'), { text: 'Ada laughing', title: 'The project that Save project and Export write into: Ada laughing', none: false });
  const none = Session.projectLabel(null);
  assert.equal(none.text, 'No project');
  assert.equal(none.none, true);
  assert.match(none.title, /^No project yet: Save project asks for one, Export asks where/);
});

test('forgetProjects: with another projects folder, no undo step leads into a project, and the steps stay the same objects', () => {
  const cut = [{ clips: [1] }, { clips: [2], crosses: true, project: 'Ada' }];
  const bloom = [{ doc: 1 }, { doc: 2, crossing: Session.crossing('Ada', null) }, { doc: 3, crossing: Session.crossing(null, 'Bea') }];
  Session.forgetProjects(cut.concat(bloom));
  assert.deepEqual(cut, [{ clips: [1] }, { clips: [2], crosses: true, project: null }]);
  assert.equal(Session.projectAfter(cut[1], null), null);
  assert.deepEqual(bloom.map((s) => s.crossing), [undefined, { from: null, to: null }, { from: null, to: null }]);
});

test('saidAfter names the project an undo went back to, and only when it moved', () => {
  assert.equal(Session.saidAfter('Undo', 'Two', 'One'), 'Undo: back in One');
  assert.equal(Session.saidAfter('Undo', 'One', 'One'), 'Undo');
  assert.equal(Session.saidAfter('Undid: Open project Two', 'Two', null), 'Undid: Open project Two');
});
